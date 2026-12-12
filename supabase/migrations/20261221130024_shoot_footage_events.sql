-- US-024. One audit record per linked asset advanced by the manual shoot action.
-- The existing os_tasks trigger queues the same status write-back as a staff edit.
create table public.shoot_footage_events (
  shoot_id uuid not null references public.shoots(id) on delete cascade,
  clickup_task_id text not null,
  from_status text not null,
  to_status text not null,
  actor_id uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  source text not null default 'manual' check (source = 'manual'),
  primary key (shoot_id, clickup_task_id)
);

alter table public.shoot_footage_events enable row level security;
revoke all on public.shoot_footage_events from public, anon, authenticated;
grant select on public.shoot_footage_events to authenticated;
create policy shoot_footage_events_staff_select on public.shoot_footage_events
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
      or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

create function public.mark_shoot_footage_uploaded(
  p_shoot_id uuid, p_expected_client_slug text, p_expected_updated_at timestamptz
)
returns table (advanced integer, already_recorded integer, unavailable integer, unchanged integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client text;
  v_updated_at timestamptz;
  v_link_ids uuid[];
  v_asset record;
  v_target text;
begin
  -- Revalidate and lock the persisted role before examining a shoot or its receipts.
  perform 1 from public.user_roles
    where user_id = auth.uid() and role in ('builder', 'employee')
    for share;
  if not found or not (public.has_role(auth.uid(), 'builder'::public.app_role)
                    or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can mark shoot footage uploaded.' using errcode = '42501';
  end if;

  -- Serialize clicks for this shoot and bind the change to the client the caller opened.
  select s.client_slug, s.updated_at into v_client, v_updated_at
    from public.shoots s where s.id = p_shoot_id for no key update;
  if not found or v_client is distinct from p_expected_client_slug then
    raise exception 'This shoot is no longer available for the selected client.' using errcode = '42501';
  end if;
  if v_updated_at is distinct from p_expected_updated_at then
    raise exception 'This shoot changed. Reload the calendar and try again.' using errcode = '40001';
  end if;

  advanced := 0;
  already_recorded := 0;
  unchanged := 0;
  -- Pin the link set used by this click. A link attached later can be handled on the next click.
  v_link_ids := array(select a.id from public.shoot_assets a
    where a.shoot_id = p_shoot_id order by a.id for share);
  unavailable := cardinality(v_link_ids);

  for v_asset in
    select t.id, t.clickup_task_id, t.status, t.clickup_list_id
      from public.shoot_assets a
      join public.os_tasks t on t.clickup_task_id = a.clickup_task_id and t.client_slug = a.client_slug
     where a.id = any(v_link_ids) and a.client_slug = v_client
       and t.is_asset and not t.read_only and t.clickup_list_id is not null
     order by t.id
     for update of t
  loop
    if exists (select 1 from public.shoot_footage_events e
                where e.shoot_id = p_shoot_id and e.clickup_task_id = v_asset.clickup_task_id) then
      already_recorded := already_recorded + 1;
      unavailable := unavailable - 1;
      continue;
    end if;

    if not exists (select 1 from public.os_task_statuses s where s.status = v_asset.status and s.stage = 'Production') then
      unchanged := unchanged + 1;
      unavailable := unavailable - 1;
      continue;
    end if;

    -- Use the same stage mapping and the actual status order synced from each ClickUp list.
    select candidate.status into v_target
      from public.os_clickup_list_statuses current_status
      join public.os_clickup_list_statuses candidate on candidate.list_id = current_status.list_id
        and candidate.order_index > current_status.order_index
      join public.os_task_statuses stage on stage.status = candidate.status
     where current_status.list_id = v_asset.clickup_list_id and current_status.status = v_asset.status
       and stage.stage = 'Editing'
     order by candidate.order_index, candidate.status
     limit 1;
    if v_target is null then
      continue;
    end if;

    update public.os_tasks set status = v_target
      where id = v_asset.id and client_slug = v_client and status = v_asset.status;
    if not found then
      continue;
    end if;
    insert into public.shoot_footage_events (shoot_id, clickup_task_id, from_status, to_status, actor_id)
      values (p_shoot_id, v_asset.clickup_task_id, v_asset.status, v_target, auth.uid());
    advanced := advanced + 1;
    unavailable := unavailable - 1;
  end loop;

  return next;
end;
$$;

revoke all on function public.mark_shoot_footage_uploaded(uuid, text, timestamptz) from public, anon, authenticated;
grant execute on function public.mark_shoot_footage_uploaded(uuid, text, timestamptz) to authenticated, service_role;
