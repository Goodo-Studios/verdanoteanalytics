-- US-024: authorize the shoot action, advance eligible tasks, and use the existing outbox.
begin;
select plan(20);

insert into auth.users (id, email) values
  ('f0240000-0000-4000-8000-000000000001', 'footage-employee@example.test'),
  ('f0240000-0000-4000-8000-000000000002', 'footage-client@example.test');
insert into public.user_roles (user_id, role) values
  ('f0240000-0000-4000-8000-000000000001', 'employee'),
  ('f0240000-0000-4000-8000-000000000002', 'client');
insert into public.clients (slug, name, status) values
  ('footage-a', 'Footage A', 'active'), ('footage-b', 'Footage B', 'active');
insert into public.client_members (user_id, client_slug) values
  ('f0240000-0000-4000-8000-000000000002', 'footage-a');
insert into public.shoots (id, client_slug, shoot_date, updated_at) values
  ('f0240000-0000-4000-8000-000000000010', 'footage-a', current_date, '2026-12-12 11:00:00+00'),
  ('f0240000-0000-4000-8000-000000000020', 'footage-a', current_date + 1, '2026-12-12 11:00:00+00');
insert into public.os_clickup_list_statuses (list_id, status, name, order_index) values
  ('footage-list-a', 'shooting client', 'Shooting Client', 1),
  ('footage-list-a', 'ready to edit', 'Ready to Edit', 2),
  ('footage-list-a', 'ready for editing queue', 'Ready for Editing Queue', 3),
  ('footage-list-a', 'editing', 'Editing', 4),
  ('footage-list-a', 'complete', 'Complete', 5),
  ('footage-list-unmapped', 'shooting client', 'Shooting Client', 1);

insert into public.os_tasks (client_slug, title, clickup_task_id, clickup_list_id, status, is_asset, read_only) values
  ('footage-a', 'First linked asset', 'footage-1', 'footage-list-a', 'shooting client', true, false),
  ('footage-a', 'Second linked asset', 'footage-2', 'footage-list-a', 'ready to edit', true, false),
  ('footage-a', 'Finished asset', 'footage-3', 'footage-list-a', 'complete', true, false),
  ('footage-b', 'Another client asset', 'footage-4', 'footage-list-a', 'shooting client', true, false),
  ('footage-a', 'Another shoot asset', 'footage-5', 'footage-list-a', 'shooting client', true, false),
  ('footage-a', 'Unmapped asset', 'footage-6', 'footage-list-unmapped', 'shooting client', true, false),
  ('footage-a', 'Archived asset', 'footage-7', 'footage-list-a', 'shooting client', true, true),
  ('footage-a', 'Still preparing asset', 'footage-8', 'footage-list-a', 'assigned', true, false);
insert into public.shoot_assets (shoot_id, clickup_task_id, client_slug) values
  ('f0240000-0000-4000-8000-000000000010', 'footage-1', 'footage-a'),
  ('f0240000-0000-4000-8000-000000000010', 'footage-2', 'footage-a'),
  ('f0240000-0000-4000-8000-000000000010', 'footage-3', 'footage-a'),
  ('f0240000-0000-4000-8000-000000000010', 'footage-4', 'footage-b'),
  ('f0240000-0000-4000-8000-000000000020', 'footage-5', 'footage-a'),
  ('f0240000-0000-4000-8000-000000000010', 'footage-6', 'footage-a'),
  ('f0240000-0000-4000-8000-000000000010', 'footage-7', 'footage-a'),
  ('f0240000-0000-4000-8000-000000000010', 'footage-8', 'footage-a');

select ok(not has_function_privilege('anon', 'public.mark_shoot_footage_uploaded(uuid, text, timestamptz)', 'EXECUTE'), 'anon cannot call the command');
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'f0240000-0000-4000-8000-000000000002', true);
select throws_ok($$select public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-a', '2026-12-12 11:00:00+00')$$,
  '42501', null, 'a client member cannot record an upload even for their own client');
select set_config('request.jwt.claim.sub', 'f0240000-0000-4000-8000-000000000001', true);
select throws_ok($$select public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-b', '2026-12-12 11:00:00+00')$$,
  '42501', null, 'staff cannot apply a shoot command to a mismatching client scope');
select throws_ok($$select public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-a', '2026-12-11 11:00:00+00')$$,
  '40001', null, 'a stale shoot version is rejected');
select is((select count(*) from public.shoot_footage_events), 0::bigint, 'denied requests leave no receipts');

select results_eq(
  $$select * from public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-a', '2026-12-12 11:00:00+00')$$,
  $$values (2, 0, 3, 2)$$, 'both eligible linked assets advance and skipped assets are counted');
select results_eq(
  $$select clickup_task_id, status from public.os_tasks where clickup_task_id like 'footage-%' order by clickup_task_id$$,
  $$values ('footage-1', 'ready for editing queue'), ('footage-2', 'ready for editing queue'), ('footage-3', 'complete'),
    ('footage-4', 'shooting client'), ('footage-5', 'shooting client'), ('footage-6', 'shooting client'), ('footage-7', 'shooting client'), ('footage-8', 'assigned')$$,
  'finished, still-preparing, other-client, other-shoot, unmapped and read-only assets stay put');
select is((select asset_status from public.creator_asset_status_map where tracking_state = 'shoot footage uploaded'),
  'ready for editing queue', 'the target status comes from the single mapping config, not ready to edit or editing');
select results_eq(
  $$select * from (select clickup_task_id, from_status, to_status, source, sync_state from public.shoot_footage_log('f0240000-0000-4000-8000-000000000010')) x order by 1$$,
  $$values ('footage-1', 'shooting client', 'ready for editing queue', 'manual', 'queued'),
           ('footage-2', 'ready to edit', 'ready for editing queue', 'manual', 'queued')$$,
  'the shoot log shows each move with its source and the queued ClickUp write');
select is((select count(*) from public.shoot_footage_events
    where actor_id = auth.uid() and recorded_at is not null and source = 'manual'), 2::bigint,
  'both moves record manual source, actor and time');
select results_eq(
  $$select * from public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-a', '2026-12-12 11:00:00+00')$$,
  $$values (0, 2, 3, 2)$$, 'a retry neither replays the command nor creates extra receipts');

reset role;
select is((select count(*) from public.os_clickup_outbox
    where clickup_task_id like 'footage-%' and field = 'status' and state = 'queued'
      and changed_by = 'f0240000-0000-4000-8000-000000000001' and payload->>'to' = 'ready for editing queue'),
  2::bigint, 'both updates enqueue the existing ClickUp write-back with the real actor');

-- A ClickUp failure shows on the shoot and the Verdanote change stays.
update public.os_clickup_outbox set state = 'failed', last_error = 'ClickUp refused the status'
  where clickup_task_id = 'footage-1' and field = 'status';
set local role authenticated;
select results_eq(
  $$select sync_state, sync_error from public.shoot_footage_log('f0240000-0000-4000-8000-000000000010') where clickup_task_id = 'footage-1'$$,
  $$values ('failed', 'ClickUp refused the status')$$, 'a failed ClickUp write is visible on the shoot log');
select is((select status from public.os_tasks where clickup_task_id = 'footage-1'), 'ready for editing queue', 'the Verdanote status stays after a ClickUp failure');
reset role;

-- ClickUp can win a later clash and put a task back in Production. The upload receipt
-- must still stop a retry from re-advancing or re-queuing that task.
select set_config('app.sync_source', 'clickup', true);
update public.os_tasks set status = 'shooting client' where clickup_task_id = 'footage-1';
select set_config('app.sync_source', '', true);
set local role authenticated;
select results_eq(
  $$select * from public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-a', '2026-12-12 11:00:00+00')$$,
  $$values (0, 2, 3, 2)$$, 'retry respects a status restored by ClickUp after the recorded upload');
select is((select status from public.os_tasks where clickup_task_id = 'footage-1'), 'shooting client',
  'the consumed upload does not overwrite the later authoritative update');
reset role;

delete from public.user_roles where user_id = 'f0240000-0000-4000-8000-000000000001' and role = 'employee';
set local role authenticated;
select throws_ok($$select public.mark_shoot_footage_uploaded('f0240000-0000-4000-8000-000000000010', 'footage-a', '2026-12-12 11:00:00+00')$$,
  '42501', null, 'the same session loses command and receipt access after persisted role revocation');
select is((select count(*) from public.shoot_footage_events), 0::bigint, 'the revoked actor also loses audit read access');
select throws_ok($$select * from public.shoot_footage_log('f0240000-0000-4000-8000-000000000010')$$, '42501', null, 'the revoked actor cannot read the shoot log');
reset role;
select is((select count(*) from public.shoot_footage_events), 2::bigint, 'revocation leaves both legitimate receipts intact');

select * from finish();
rollback;
