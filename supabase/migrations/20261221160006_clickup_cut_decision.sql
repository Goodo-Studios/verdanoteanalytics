-- The older ClickUp decision trigger is attached to client_task_decisions.
-- The current review screen uses os_task_client_decisions and already queues
-- the task status separately. Queue one staff comment, with no client text.
create function public.os_queue_review_delivery()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.superseded_at is null and new.superseded_at is not null then
      update public.os_clickup_outbox
         set state = 'skipped', last_error = 'superseded by a newer review'
       where kind = 'decision' and source_id = 'review:' || new.id::text
         and state in ('queued', 'held');
    end if;
    return null;
  end if;

  insert into public.os_clickup_outbox
    (task_id, clickup_task_id, clickup_list_id, kind, field, payload, source_id, changed_by, app_changed_at)
  select t.id, t.clickup_task_id, t.clickup_list_id, 'decision', 'decision',
         jsonb_build_object('review', true, 'decision', new.decision, 'version', v.version_no),
         'review:' || new.id::text, new.decided_by, new.decided_at
    from public.os_tasks t
    left join public.os_task_versions v on v.id = new.approved_version_id and v.task_id = t.id
   where t.id = new.task_id and t.client_slug = new.client_slug
     and t.is_asset and not t.read_only and t.clickup_task_id is not null
     and t.clickup_list_id is not null and new.superseded_at is null;
  return null;
end;
$$;

revoke all on function public.os_queue_review_delivery() from public, anon, authenticated;
create trigger os_queue_review_delivery
after insert or update of superseded_at on public.os_task_client_decisions
for each row execute function public.os_queue_review_delivery();
