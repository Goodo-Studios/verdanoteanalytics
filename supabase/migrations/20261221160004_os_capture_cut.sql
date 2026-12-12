-- A decision stays append-only even when the next review supersedes it.
create or replace function public.guard_os_task_client_decisions()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.superseded_at is null and new.superseded_at is not null
     and (to_jsonb(old) - 'superseded_at') = (to_jsonb(new) - 'superseded_at') then
    return new;
  end if;
  if tg_op = 'DELETE' and not exists (select 1 from public.os_tasks where id = old.task_id) then
    return old;
  end if;
  raise exception 'client decision history is append-only' using errcode = '23514';
end;
$$;

create or replace function public.os_client_task_cards()
returns setof jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object('id', t.id)
         || coalesce((
              select jsonb_object_agg(f.field, (to_jsonb(t) || jsonb_build_object('stage', s.stage)) -> f.field)
                from public.os_client_visible_fields f
               where f.field <> 'id'
            ), '{}'::jsonb)
         || jsonb_build_object('decision', (
              select jsonb_build_object('decision', d.decision, 'note', d.note,
                                        'decided_by_label', d.decided_by_label, 'decided_at', d.decided_at,
                                        'approved_version_no', (select v.version_no from public.os_task_versions v
                                          where v.id = d.approved_version_id and v.task_id = t.id))
                from public.os_task_client_decisions d
               where d.task_id = t.id and d.superseded_at is null
            ))
    from public.os_tasks t
    join public.os_task_statuses s on s.status = t.status
   where public.has_role(auth.uid(), 'client'::public.app_role)
     and t.client_slug is not null
     and t.client_slug in (select public.get_user_client_slugs())
     and (t.clickup_list_id is null or t.is_asset)
   order by t.due_date nulls last, t.title, t.id;
$$;

revoke all on function public.os_client_task_cards() from public, anon;
grant execute on function public.os_client_task_cards() to authenticated, service_role;



-- ------------------------------------------------------------------ client decision

-- Errors: 42501 not a client, P0002 not found (also another client's task), P0409 not in Client
-- Review, P0429 too many, 22023 bad input. Returns {status, id, decision, task_status}; status is
-- 'recorded' or 'unchanged'.
create or replace function public.os_client_decide_version(p_task_id uuid, p_decision text, p_note text, p_version_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_task public.os_tasks%rowtype;
  v_stage text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_label text;
  v_to text;
  v_cur public.os_task_client_decisions%rowtype;
  v_new public.os_task_client_decisions%rowtype;
  v_recent integer;
begin
  if v_uid is null or not public.has_role(v_uid, 'client'::public.app_role) then
    raise exception 'only a client can approve or ask for changes' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approved', 'changes_requested') then
    raise exception 'decision must be approved or changes_requested' using errcode = '22023';
  end if;
  if p_decision = 'changes_requested' and (v_note is null or length(v_note) > 1000) then
    raise exception 'a change request needs a note of 1 to 1000 characters' using errcode = '22023';
  end if;
  if p_decision = 'approved' then
    v_note := null;
  end if;

  perform pg_advisory_xact_lock(hashtext('os_client_decide:' || coalesce(p_task_id::text, '')));

  select * into v_task from public.os_tasks where id = p_task_id for update;
  if not found
     or v_task.client_slug is null
     or v_task.client_slug not in (select public.get_user_client_slugs())
     or not (v_task.clickup_list_id is null or v_task.is_asset) then
    raise exception 'task not found' using errcode = 'P0002';
  end if;

  if p_version_id is not null and (p_decision <> 'approved' or not exists (
      select 1 from public.os_task_versions where task_id = p_task_id and id = p_version_id
  )) then
    raise exception 'invalid version for this approval' using errcode = '22023';
  end if;

  select * into v_cur from public.os_task_client_decisions where task_id = p_task_id and superseded_at is null;
  if v_cur.id is not null and v_cur.decision = p_decision and v_cur.note is not distinct from v_note
     and (p_version_id is null or p_version_id = v_cur.approved_version_id) then
    return jsonb_build_object('status', 'unchanged', 'id', v_cur.id, 'decision', v_cur.decision, 'task_status', v_task.status);
  end if;

  select stage into v_stage from public.os_task_statuses where status = v_task.status;
  if v_task.read_only or v_stage is distinct from 'Client Review' then
    raise exception 'this task is not waiting for your review' using errcode = 'P0409';
  end if;

  if p_version_id is not null and not public.os_client_can_see_cuts(p_task_id) then
    raise exception 'cut unavailable' using errcode = 'P0002';
  end if;
  select count(*) into v_recent from public.os_task_client_decisions
   where decided_by = v_uid and task_id = p_task_id and decided_at > now() - interval '10 minutes';
  if v_recent >= 5 then
    raise exception 'too many decisions on this task, try again in a few minutes' using errcode = 'P0429';
  end if;

  -- A plain label for the person: their profile name, else the part of the email before the @.
  select coalesce(nullif(btrim(p.display_name), ''), split_part(u.email, '@', 1), 'Client')
    into v_label
    from auth.users u left join public.profiles p on p.user_id = u.id
   where u.id = v_uid;
  v_label := left(coalesce(nullif(btrim(v_label), ''), 'Client'), 120);

  if v_cur.id is not null then
    update public.os_task_client_decisions set superseded_at = clock_timestamp() where id = v_cur.id;
  end if;

  insert into public.os_task_client_decisions (task_id, client_slug, decision, note, decided_by, decided_by_label, approved_version_id)
  values (p_task_id, v_task.client_slug, p_decision, v_note, v_uid, v_label, p_version_id)
  returning * into v_new;

  v_to := case when p_decision = 'approved' then 'ready to transfer' else 'client revisions' end;
  update public.os_tasks set status = v_to where id = p_task_id;

  insert into public.notifications (user_id, title, body, type, task_id)
  select r.uid,
         case when p_decision = 'approved' then v_label || ' approved ' || v_task.title
              else v_label || ' asked for changes on ' || v_task.title end,
         case when p_decision = 'approved' then 'Moved to ready to transfer.' else left(v_note, 280) end,
         'client_decision',
         p_task_id
    from (
      select v_task.strategist_id as uid where v_task.strategist_id is not null
      union
      select ur.user_id from public.user_roles ur
       where v_task.strategist_id is null and ur.role = 'builder'::public.app_role
    ) r;

  return jsonb_build_object('status', 'recorded', 'id', v_new.id, 'decision', v_new.decision, 'task_status', v_to);
end;
$$;

revoke all on function public.os_client_decide_version(uuid, text, text, uuid) from public, anon;
grant execute on function public.os_client_decide_version(uuid, text, text, uuid) to authenticated, service_role;

-- Keep the old PostgREST signature for existing clients and unversioned work.
create or replace function public.os_client_decide(p_task_id uuid, p_decision text, p_note text default null)
returns jsonb language sql volatile security invoker set search_path = ''
as $$
  select public.os_client_decide_version(p_task_id, p_decision, p_note, null);
$$;
