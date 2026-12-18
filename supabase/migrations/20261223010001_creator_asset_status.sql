-- US-045: ClickUp shows one asset status; creator sub-stages live only in Verdanote.
--
-- Contract, brief, product, footage and payment progress is tracked only on Creators > Tracking.
-- When a tracking row's Status (or its Footage received date) changes, ONE ClickUp asset status is
-- derived from it through the single mapping in creator_asset_status_map and set on the linked
-- asset (os_tasks.status). The existing US-023 write-back then sends it to ClickUp: the os_tasks
-- trigger queues a status change whenever a signed-in app user changed it. Nothing else about a
-- creator is ever written to ClickUp.
--
-- Rules the trigger keeps:
--   * Only the mapped statuses are ever written, and a CHECK keeps the old creator sub-stage
--     statuses (contract sent, product shipped, brief sent, payment logged, ...) out of the mapping.
--   * Forward only, and only early in the flow: the asset moves only to a later position than it is
--     at now, and never once it is past "ready for editing queue". Editing, review and launch
--     belong to ClickUp, so a tracking edit can never pull an asset back.
--   * An asset with no tracking row, no linked ClickUp task, a read-only task, or a status that is
--     not in the map is untouched.
--   * It never blocks a tracking edit: any failure here is logged as a warning and the tracking
--     row still saves. A failed ClickUp write stays visible in the outbox (state failed).
--   * Imports and other service-role writes change os_tasks without queueing a ClickUp write (the
--     write-back queues only signed-in app changes), so loading history never writes to ClickUp.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.creator_asset_status_map (
  tracking_state text primary key,
  asset_status   text not null references public.os_task_statuses(status),
  note           text,
  constraint creator_asset_status_map_no_substages check (asset_status not in (
    'details collected', 'contract sent', 'contract signed', 'product shipped', 'brief sent', 'product delivered',
    'filming', 'footage uploaded', 'invoice received', 'payment logged', 'approved by client'))
);
comment on table public.creator_asset_status_map is
  'US-045: the one mapping from a Tracking row (its Status, or "footage received") to the single ClickUp asset status. Staff read; builders edit.';

-- Status values are Ellie's (creator_productions.status). "footage received" is the Footage received date.
insert into public.creator_asset_status_map (tracking_state, asset_status, note) values
  ('footage due',       'ready for creator',       'Creator has the brief and the footage is due'),
  ('Shooting',          'shooting client',         'Creator is filming'),
  ('footage received',  'ready to edit',           'A Footage received date is set'),
  ('needs review',      'ready to edit',           'Footage is in and needs a look'),
  ('sent to queue',     'ready for editing queue', 'Footage is in the editing queue'),
  ('footage approved',  'ready for editing queue', 'Footage approved, ready for editing')
on conflict (tracking_state) do nothing;

alter table public.creator_asset_status_map enable row level security;
revoke all on table public.creator_asset_status_map from public, anon, authenticated;
grant all on table public.creator_asset_status_map to service_role;
grant select on table public.creator_asset_status_map to authenticated;
grant insert, update, delete on table public.creator_asset_status_map to authenticated;
drop policy if exists creator_asset_status_map_staff_select on public.creator_asset_status_map;
create policy creator_asset_status_map_staff_select on public.creator_asset_status_map for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
drop policy if exists creator_asset_status_map_builder_write on public.creator_asset_status_map;
create policy creator_asset_status_map_builder_write on public.creator_asset_status_map for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)));

-- The status a tracking row maps to, or null (leave the asset alone). Status wins over the date.
create or replace function public.creator_asset_status_for(p_status text, p_footage_received date)
returns text
language sql
stable
set search_path = public
as $$
  select m.asset_status from public.creator_asset_status_map m
   where m.tracking_state = coalesce(nullif(btrim(p_status), ''), case when p_footage_received is not null then 'footage received' end)
$$;
revoke all on function public.creator_asset_status_for(text, date) from public, anon, authenticated;

create or replace function public.creator_apply_asset_status()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_target text;
  v_task public.os_tasks;
  v_now int;
  v_to int;
begin
  begin
    if new.clickup_task_id is null then
      return null;
    end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status and new.footage_received is not distinct from old.footage_received then
      return null;
    end if;
    v_target := public.creator_asset_status_for(new.status, new.footage_received);
    if v_target is null then
      return null;
    end if;
    select * into v_task from public.os_tasks where clickup_task_id = new.clickup_task_id limit 1;
    if v_task.id is null or v_task.read_only or v_task.status is not distinct from v_target then
      return null;
    end if;
    select position into v_now from public.os_task_statuses where status = v_task.status;
    select position into v_to from public.os_task_statuses where status = v_target;
    -- Forward only, and only up to the editing queue: later stages belong to ClickUp.
    if v_to is null or v_now is null or v_now >= v_to or v_now > (select position from public.os_task_statuses where status = 'ready for editing queue') then
      return null;
    end if;
    update public.os_tasks set status = v_target where id = v_task.id;
  exception when others then
    -- Never block a tracking edit because the asset status could not be set.
    raise warning 'creator_apply_asset_status: %', sqlerrm;
  end;
  return null;
end;
$$;
revoke all on function public.creator_apply_asset_status() from public, anon, authenticated;

drop trigger if exists creator_apply_asset_status on public.creator_productions;
create trigger creator_apply_asset_status after insert or update of status, footage_received on public.creator_productions
  for each row execute function public.creator_apply_asset_status();
