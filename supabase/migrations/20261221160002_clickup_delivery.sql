-- The worker atomically moves next_attempt_at forward when claiming a revision.
-- dispatching distinguishes an interrupted delivery from an ordinary retry.
alter table public.os_clickup_outbox add column dispatching boolean not null default false;

create or replace function public.os_clickup_queue_field(
  p_task public.os_tasks, p_kind text, p_field text, p_from text, p_to text
)
returns void language plpgsql security definer set search_path = public
as $$
declare
  pending public.os_clickup_outbox;
begin
  select * into pending from public.os_clickup_outbox
   where task_id = p_task.id and field = p_field and state = 'queued'
   for update;
  if not found then
    insert into public.os_clickup_outbox (task_id, clickup_task_id, clickup_list_id, kind, field, payload, changed_by)
    values (p_task.id, p_task.clickup_task_id, p_task.clickup_list_id, p_kind, p_field,
            jsonb_build_object('from', p_from, 'to', p_to), auth.uid());
  elsif not pending.dispatching and (pending.payload ->> 'from') is not distinct from p_to then
    update public.os_clickup_outbox
       set state = 'skipped', last_error = 'changed back before it was sent',
           payload = pending.payload || jsonb_build_object('to', p_to)
     where id = pending.id;
  else
    -- Even an undo needs delivery once a PUT may have left the worker.
    -- Wait out the previous lease and compare against its intended result.
    update public.os_clickup_outbox
       set payload = pending.payload || jsonb_build_object('to', p_to)
             || case when pending.dispatching then jsonb_build_object('from', pending.payload -> 'to')
                     else '{}'::jsonb end,
           app_changed_at = clock_timestamp(), changed_by = auth.uid(),
           clickup_list_id = p_task.clickup_list_id, attempts = 0, last_error = null,
           dispatching = false,
           next_attempt_at = case when pending.dispatching then pending.next_attempt_at else now() end
     where id = pending.id;
  end if;
end;
$$;

-- Different webhook and nightly requests can complete in reverse order. Keep
-- the latest task version while acknowledging that the current scan saw it.
create function public.os_preserve_newer_clickup_task()
returns trigger language plpgsql set search_path = public
as $$
begin
  if old.clickup_updated_at is not null and
     (new.clickup_updated_at is null or new.clickup_updated_at < old.clickup_updated_at) then
    old.last_synced_at := greatest(new.last_synced_at, old.last_synced_at);
    return old;
  end if;
  return new;
end;
$$;

create trigger os_preserve_newer_clickup_task
before update of clickup_updated_at on public.os_tasks
for each row execute function public.os_preserve_newer_clickup_task();

-- Staff see only their own recent delivery problems, never queue payloads,
-- errors, or another user's comment metadata. The builder view keeps history.
create function public.os_my_clickup_delivery(p_task_id uuid)
returns table(kind text, state text)
language sql stable security definer set search_path = public
as $$
  select recent.kind, recent.state
  from (
    select distinct on (o.field, case when o.kind = 'comment' then o.id end)
      o.kind, o.state, o.changed_by
    from public.os_clickup_outbox o
    where o.task_id = p_task_id and o.kind in ('status', 'comment')
      and o.app_changed_at >= now() - interval '24 hours'
      and (public.has_role(auth.uid(), 'builder') or public.has_role(auth.uid(), 'employee'))
    order by o.field, case when o.kind = 'comment' then o.id end, o.id desc
  ) recent
  where recent.changed_by = auth.uid() and recent.state in ('failed', 'held', 'queued', 'clash')
  group by recent.kind, recent.state;
$$;

revoke all on function public.os_my_clickup_delivery(uuid) from public, anon;
grant execute on function public.os_my_clickup_delivery(uuid) to authenticated;
