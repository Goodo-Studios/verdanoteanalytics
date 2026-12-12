-- The client approves a task. Staff verify which cut was approved before
-- associating an ad. A creator vote or a task status is never a cut approval.
alter table public.os_task_client_decisions
  add column approved_version_id uuid references public.os_task_versions(id),
  add constraint approved_version_requires_approval check (approved_version_id is null or decision = 'approved');
create index os_task_client_decisions_version_idx on public.os_task_client_decisions(approved_version_id)
  where approved_version_id is not null;

create table public.os_version_ads (
  ad_id text primary key references public.creatives(ad_id) on delete cascade,
  version_id uuid not null references public.os_task_versions(id) on delete cascade,
  decision_id uuid not null references public.os_task_client_decisions(id) on delete cascade,
  confirmed_by uuid not null,
  confirmed_at timestamptz not null default now()
);
create index os_version_ads_version_idx on public.os_version_ads(version_id);
create index os_version_ads_decision_idx on public.os_version_ads(decision_id);
alter table public.os_version_ads enable row level security;
revoke all on public.os_version_ads from public, anon, authenticated;
grant all on public.os_version_ads to service_role;

-- The same client/account join is used for search and validation. The staff
-- function returns only exact IDs or codes, never fuzzy title matches.
create function public.os_version_ad_review(p_version_id uuid, p_search text default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_client text;
  v_decision uuid;
  v_date timestamptz;
begin
  if (public.has_role(auth.uid(), 'builder') or public.has_role(auth.uid(), 'employee')) is not true then
    raise insufficient_privilege;
  end if;
  select t.client_slug, d.id, d.decided_at into v_client, v_decision, v_date
  from public.os_task_versions v
  join public.os_tasks t on t.id = v.task_id
  left join public.os_task_client_decisions d on d.task_id = t.id and d.client_slug = t.client_slug
    and d.decision = 'approved' and d.superseded_at is null and d.decided_at >= v.created_at
    and (d.approved_version_id is null or d.approved_version_id = v.id)
    and not exists (select 1 from public.os_version_ads a where a.decision_id = d.id and a.version_id <> v.id)
  where v.id = p_version_id;
  if v_client is null then raise exception 'No client for this cut'; end if;

  return jsonb_build_object(
    'decision', v_decision, 'approvedAt', v_date,
    'links', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.ad_id, 'name', c.ad_name,
        'current', a.decision_id is not distinct from v_decision) order by c.ad_id)
      from public.os_version_ads a
      join public.creatives c on c.ad_id = a.ad_id
      join public.client_ad_accounts ca on ca.account_id = c.account_id and ca.client_slug = v_client
      join public.os_task_client_decisions d on d.id = a.decision_id and d.client_slug = v_client
      where a.version_id = p_version_id
    ), '[]'::jsonb),
    'matches', coalesce((
      select jsonb_agg(result order by result.id) from (
        select c.ad_id as id, c.ad_name as name, c.account_id as account
        from public.creatives c
        join public.client_ad_accounts ca on ca.account_id = c.account_id and ca.client_slug = v_client
        where v_decision is not null and nullif(btrim(p_search), '') is not null
          and (c.ad_id = btrim(p_search) or c.unique_code = btrim(p_search))
        order by (c.ad_id = btrim(p_search)) desc, c.ad_id limit 21
      ) result
    ), '[]'::jsonb)
  );
end;
$$;

create function public.os_confirm_version_ad(p_version_id uuid, p_decision_id uuid, p_ad_id text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if (public.has_role(auth.uid(), 'builder') or public.has_role(auth.uid(), 'employee')) is not true then
    raise insufficient_privilege;
  end if;
  -- Serialize confirmations on this decision so two cuts cannot claim it.
  perform 1 from public.os_task_versions v
    join public.os_tasks t on t.id = v.task_id
    join public.os_task_client_decisions d on d.task_id = t.id and d.client_slug = t.client_slug
    join public.client_ad_accounts ca on ca.client_slug = t.client_slug
    join public.creatives c on c.account_id = ca.account_id
    where v.id = p_version_id and d.id = p_decision_id and c.ad_id = p_ad_id
      and d.decision = 'approved' and d.superseded_at is null and d.decided_at >= v.created_at
      and (d.approved_version_id is null or d.approved_version_id = v.id)
    for update of d for share of v, t, ca, c;
  if not found then raise exception 'Check the client, approval and ad again' using errcode = '22023'; end if;
  if exists (select 1 from public.os_version_ads where decision_id = p_decision_id and version_id <> p_version_id) then
    raise exception 'Approval already attributed to another cut' using errcode = '23505';
  end if;
  insert into public.os_version_ads(ad_id, version_id, decision_id, confirmed_by)
    values (p_ad_id, p_version_id, p_decision_id, auth.uid()) on conflict (ad_id) do nothing;
  if not found and not exists (select 1 from public.os_version_ads where ad_id = p_ad_id
      and version_id = p_version_id and decision_id = p_decision_id) then
    raise exception 'Ad already linked to another approval' using errcode = '23505';
  end if;
end;
$$;

revoke all on function public.os_version_ad_review(uuid,text), public.os_confirm_version_ad(uuid,uuid,text)
  from public, anon, authenticated;
grant execute on function public.os_version_ad_review(uuid,text), public.os_confirm_version_ad(uuid,uuid,text)
  to authenticated, service_role;

-- Recheck current account ownership before returning private task or cut URLs.
create function public.os_ad_version(p_account_id text, p_ad_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if (public.has_role(auth.uid(), 'builder') or public.has_role(auth.uid(), 'employee')) is not true then
    raise insufficient_privilege;
  end if;
  return (
    select jsonb_build_object(
      'task', t.title, 'clickupId', t.clickup_task_id, 'version', v.version_no,
      'url', v.video_url, 'previous', d.superseded_at is not null,
      'staffVerified', d.approved_version_id is null
    )
    from public.os_version_ads a
    join public.creatives c on c.ad_id = a.ad_id
    join public.client_ad_accounts ca on ca.account_id = c.account_id
    join public.os_task_versions v on v.id = a.version_id
    join public.os_tasks t on t.id = v.task_id and t.client_slug = ca.client_slug
    join public.os_task_client_decisions d on d.id = a.decision_id and d.task_id = t.id
      and d.client_slug = t.client_slug and d.decision = 'approved'
      and (d.approved_version_id is null or d.approved_version_id = v.id)
    where a.ad_id = p_ad_id and c.account_id = p_account_id
  );
end;
$$;
revoke all on function public.os_ad_version(text,text) from public, anon, authenticated;
grant execute on function public.os_ad_version(text,text) to authenticated, service_role;
