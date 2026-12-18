-- US-024: the 'Footage uploaded' button reads its target status from the single asset status
-- mapping (creator_asset_status_map, US-045) and the shoot shows its own log with the ClickUp state.
--
-- Why: 20261221130024 picked "the next status after the current one with stage Editing" from the
-- order synced from each ClickUp list. In the real Goodo lists that is "editing" (ready to edit is
-- stage Production and is skipped), which puts an asset into an editor's hands before anyone has
-- looked at the footage. Goodo's rule is that footage in goes to "ready for editing queue". Status
-- strings were checked against the ClickUp API (list 1800620000001410, 2026-12-18): "shooting client",
-- "ready to edit" and "ready for editing queue" all exist as written.
--
-- Rules the command keeps:
--   * Only an asset in stage Production (ready to shoot .. ready to edit) moves, and only forward to the
--     mapped status. Anything earlier (still preparing), later, or equal is counted as unchanged and
--     never moved back.
--   * The mapped status must exist on the asset's own ClickUp list (os_clickup_list_statuses),
--     otherwise the asset is counted as unavailable and left alone.
--   * Each move writes the os_tasks status as the signed-in user, so the existing outbox trigger
--     queues the ClickUp write (US-023). A ClickUp failure leaves the Verdanote change in place.
--   * shoot_footage_log() returns the receipts of one shoot with the state of the matching outbox row,
--     so a ClickUp failure shows on the shoot.
--
-- No explicit transaction: the Verdanote migration runner handles that.

insert into public.creator_asset_status_map (tracking_state, asset_status, note) values
  ('shoot footage uploaded', 'ready for editing queue', 'The Footage uploaded button on a shoot moves its production assets here')
on conflict (tracking_state) do nothing;

create or replace function public.mark_shoot_footage_uploaded(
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
  v_target_pos integer;
  v_now_pos integer;
  v_now_stage text;
begin
  -- Revalidate and lock the persisted role before examining a shoot or its receipts.
  perform 1 from public.user_roles
    where user_id = auth.uid() and role in ('builder', 'employee')
    for share;
  if not found or not (public.has_role(auth.uid(), 'builder'::public.app_role)
                    or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can mark shoot footage uploaded.' using errcode = '42501';
  end if;

  select s.client_slug, s.updated_at into v_client, v_updated_at
    from public.shoots s where s.id = p_shoot_id for no key update;
  if not found or v_client is distinct from p_expected_client_slug then
    raise exception 'This shoot is no longer available for the selected client.' using errcode = '42501';
  end if;
  if v_updated_at is distinct from p_expected_updated_at then
    raise exception 'This shoot changed. Reload the calendar and try again.' using errcode = '40001';
  end if;

  -- The one mapping config. Missing or unknown status stops the command before anything moves.
  select m.asset_status into v_target from public.creator_asset_status_map m
    where m.tracking_state = 'shoot footage uploaded';
  select s.position into v_target_pos from public.os_task_statuses s where s.status = v_target;
  if v_target is null or v_target_pos is null then
    raise exception 'The shoot footage status is not set up in the asset status mapping.' using errcode = 'P0001';
  end if;

  advanced := 0;
  already_recorded := 0;
  unchanged := 0;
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

    select s.position, s.stage into v_now_pos, v_now_stage from public.os_task_statuses s where s.status = v_asset.status;
    if v_now_stage is distinct from 'Production' or v_now_pos is null or v_now_pos >= v_target_pos then
      unchanged := unchanged + 1;
      unavailable := unavailable - 1;
      continue;
    end if;

    -- The status must exist on this asset's own ClickUp list, or the write-back could not send it.
    if not exists (select 1 from public.os_clickup_list_statuses l
                    where l.list_id = v_asset.clickup_list_id and l.status = v_target) then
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

-- The shoot's footage log: each move with its time, source and who, plus where the ClickUp write stands.
-- sync_state is the state of the status outbox row queued by that move: queued, sent, failed, held,
-- clash or skipped. null means nothing was queued (the task is read-only or not in ClickUp).
create or replace function public.shoot_footage_log(p_shoot_id uuid)
returns table (
  clickup_task_id text,
  asset_name text,
  from_status text,
  to_status text,
  recorded_at timestamptz,
  source text,
  actor_id uuid,
  sync_state text,
  sync_error text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role)
       or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can read the shoot footage log.' using errcode = '42501';
  end if;
  return query
    select e.clickup_task_id, coalesce(sa.asset_name, t.title), e.from_status, e.to_status,
           e.recorded_at, e.source, e.actor_id, o.state, o.last_error
      from public.shoot_footage_events e
      left join public.shoot_assets sa on sa.shoot_id = e.shoot_id and sa.clickup_task_id = e.clickup_task_id
      left join public.os_tasks t on t.clickup_task_id = e.clickup_task_id
      left join lateral (
        select x.state, x.last_error from public.os_clickup_outbox x
         where x.clickup_task_id = e.clickup_task_id and x.field = 'status'
           and x.payload ->> 'to' = e.to_status
           and x.created_at >= e.recorded_at - interval '1 minute'
         order by x.id desc limit 1
      ) o on true
     where e.shoot_id = p_shoot_id
     order by e.recorded_at desc, e.clickup_task_id;
end;
$$;

revoke all on function public.shoot_footage_log(uuid) from public, anon, authenticated;
grant execute on function public.shoot_footage_log(uuid) to authenticated, service_role;
