begin;
select plan(9);
insert into auth.users (id, email) values
  ('dd101111-1212-4000-8000-000000000001', 'delivery-staff@example.test'),
  ('dd101111-1212-4000-8000-000000000002', 'delivery-client@example.test');
insert into public.user_roles (user_id, role) values
  ('dd101111-1212-4000-8000-000000000001', 'employee'),
  ('dd101111-1212-4000-8000-000000000002', 'client');
insert into public.clients (slug, name, status) values ('delivery-test', 'Delivery', 'active');
insert into public.os_tasks (client_slug, title, status, clickup_task_id, clickup_list_id, clickup_updated_at)
values ('delivery-test', 'Task', 'editing', 'delivery-test', 'delivery-list', now());
update public.os_tasks set status = 'assigned', clickup_updated_at = now() - interval '1 minute', last_synced_at = now()
where clickup_task_id = 'delivery-test';
select is((select status from public.os_tasks where clickup_task_id = 'delivery-test'), 'editing', 'older response cannot overwrite newer status');
select is((select last_synced_at from public.os_tasks where clickup_task_id = 'delivery-test'), now(), 'stale response still proves task exists');

select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'dd101111-1212-4000-8000-000000000001', true);
update public.os_tasks set status = 'client review' where clickup_task_id = 'delivery-test';
create temp table delivery_snapshot as select * from public.os_clickup_outbox where clickup_task_id = 'delivery-test';
update public.os_clickup_outbox set dispatching = true, next_attempt_at = now() + interval '10 minutes'
where id in (select id from delivery_snapshot);
select is((select count(*)::int from public.os_clickup_outbox o join delivery_snapshot d
  on o.id = d.id and o.next_attempt_at = d.next_attempt_at), 0, 'a second claim cannot match the original due time');
update public.os_tasks set status = 'editing' where clickup_task_id = 'delivery-test';
select is((select state from public.os_clickup_outbox where clickup_task_id = 'delivery-test'), 'queued', 'undo during delivery still needs a write');
select is((select payload from public.os_clickup_outbox where clickup_task_id = 'delivery-test'),
  '{"from":"client review","to":"editing"}'::jsonb, 'next attempt compares against the in-flight value');
select is((select count(*)::int from public.os_clickup_outbox o join delivery_snapshot d
  on o.id = d.id and o.app_changed_at = d.app_changed_at), 0, 'old delivery cannot mark a newer revision sent');
update public.os_clickup_outbox set state = 'failed' where clickup_task_id = 'delivery-test';
select is((select state from public.os_my_clickup_delivery((select task_id from delivery_snapshot))), 'failed', 'staff see their failed status');
select set_config('request.jwt.claim.sub', 'dd101111-1212-4000-8000-000000000002', true);
update public.os_clickup_outbox set changed_by = auth.uid() where clickup_task_id = 'delivery-test';
select is((select count(*)::int from public.os_my_clickup_delivery((select task_id from delivery_snapshot))), 0, 'clients cannot read delivery states');
select set_config('request.jwt.claim.sub', 'dd101111-1212-4000-8000-000000000001', true);
select is((select count(*)::int from public.os_my_clickup_delivery((select task_id from delivery_snapshot))), 0, 'staff cannot read another user’s delivery state');
select * from finish();
rollback;
