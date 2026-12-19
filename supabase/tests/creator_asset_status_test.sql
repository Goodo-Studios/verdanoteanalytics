-- US-045: one ClickUp asset status derived from a Tracking row.
--
-- The single mapping, forward-only moves, assets with no tracking row left alone, a read-only task
-- left alone, the write-back queue filled only by a signed-in app user, and a tracking edit never
-- blocked. Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(20);

INSERT INTO auth.users (id, email) VALUES
  ('b4500000-0000-4000-8000-000000000001', 'as-employee@example.test'),
  ('b4500000-0000-4000-8000-000000000002', 'as-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('b4500000-0000-4000-8000-000000000001', 'employee'),
  ('b4500000-0000-4000-8000-000000000002', 'client');
INSERT INTO public.clients (slug, name, status, origin) VALUES ('as-alpha', 'AS Alpha', 'active', 'manual');

INSERT INTO public.os_tasks (id, title, status, clickup_task_id, clickup_list_id, read_only) VALUES
  ('b4500000-0000-4000-8000-0000000000a1', 'Asset one', 'ready for creator', 'as-task-1', 'as-list', false),
  ('b4500000-0000-4000-8000-0000000000a2', 'Asset two', 'client review', 'as-task-2', 'as-list', false),
  ('b4500000-0000-4000-8000-0000000000a3', 'Asset three', 'ready for creator', 'as-task-3', 'as-list', true);
INSERT INTO public.creator_productions (id, month, client_slug, asset_name, clickup_task_id) VALUES
  ('b4500000-0000-4000-8000-0000000000b1', '2027-01', 'as-alpha', 'Asset one', 'as-task-1'),
  ('b4500000-0000-4000-8000-0000000000b2', '2027-01', 'as-alpha', 'Asset two', 'as-task-2'),
  ('b4500000-0000-4000-8000-0000000000b3', '2027-01', 'as-alpha', 'Asset three', 'as-task-3'),
  ('b4500000-0000-4000-8000-0000000000b4', '2027-01', 'as-alpha', 'Not linked', NULL),
  ('b4500000-0000-4000-8000-0000000000b5', '2027-01', 'as-alpha', 'Task not synced', 'as-task-gone');

-- ---------------------------------------------------------------- the mapping
-- Six creator Tracking states (US-045) plus 'shoot footage uploaded' for the shoot button (US-024).
SELECT is((SELECT count(*) FROM public.creator_asset_status_map), 5::bigint, 'the mapping has its four creator rows and the shoot footage row');
SELECT is((SELECT count(*) FROM public.creator_asset_status_map WHERE asset_status IN ('contract sent', 'product shipped', 'brief sent', 'payment logged', 'invoice received', 'filming', 'footage uploaded')), 0::bigint, 'and none of them is a creator sub-stage');
SELECT throws_ok($$INSERT INTO public.creator_asset_status_map (tracking_state, asset_status) VALUES ('x', 'contract sent')$$, '23514', NULL, 'a sub-stage cannot be added to the mapping');
SELECT is(public.creator_asset_status_for('Shooting', NULL), 'shooting client', 'Shooting maps to shooting client');
SELECT is(public.creator_asset_status_for(NULL, '2027-01-05'), NULL, 'a footage received date leaves the asset where it is');
SELECT is(public.creator_asset_status_for('needs review', NULL), NULL, 'needs review leaves it too: only an approved review reaches the editing queue');
SELECT is((SELECT count(*) FROM public.creator_asset_status_map WHERE asset_status = 'ready to edit'), 0::bigint, 'and nothing maps to ready to edit');
SELECT is(public.creator_asset_status_for('Stuck/reshoot', NULL), NULL, 'Stuck/reshoot leaves the asset alone');
SELECT is(public.creator_asset_status_for(NULL, NULL), NULL, 'nothing set leaves it alone');

-- ---------------------------------------------------------------- a staff edit moves the asset
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b4500000-0000-4000-8000-000000000001","role":"authenticated"}';
UPDATE public.creator_productions SET status = 'Shooting' WHERE id = 'b4500000-0000-4000-8000-0000000000b1';
RESET ROLE;
SELECT is((SELECT status FROM public.os_tasks WHERE id = 'b4500000-0000-4000-8000-0000000000a1'), 'shooting client', 'Shooting moves the linked asset to shooting client');
SELECT is((SELECT count(*) FROM public.os_clickup_outbox WHERE task_id = 'b4500000-0000-4000-8000-0000000000a1' AND kind = 'status' AND state IN ('queued', 'held')), 1::bigint, 'the write-back queue gets that one status change');
SELECT is((SELECT count(*) FROM public.os_clickup_outbox WHERE task_id = 'b4500000-0000-4000-8000-0000000000a1' AND kind <> 'status'), 0::bigint, 'and nothing else about the asset');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b4500000-0000-4000-8000-000000000001","role":"authenticated"}';
UPDATE public.creator_productions SET status = 'footage due' WHERE id = 'b4500000-0000-4000-8000-0000000000b1';
RESET ROLE;
SELECT is((SELECT status FROM public.os_tasks WHERE id = 'b4500000-0000-4000-8000-0000000000a1'), 'shooting client', 'an earlier stage never pulls the asset back');

-- ---------------------------------------------------------------- limits
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b4500000-0000-4000-8000-000000000001","role":"authenticated"}';
UPDATE public.creator_productions SET status = 'sent to queue' WHERE id = 'b4500000-0000-4000-8000-0000000000b2';
UPDATE public.creator_productions SET status = 'Shooting' WHERE id = 'b4500000-0000-4000-8000-0000000000b3';
UPDATE public.creator_productions SET status = 'Shooting' WHERE id = 'b4500000-0000-4000-8000-0000000000b4';
UPDATE public.creator_productions SET status = 'Shooting' WHERE id = 'b4500000-0000-4000-8000-0000000000b5';
RESET ROLE;
SELECT is((SELECT status FROM public.os_tasks WHERE id = 'b4500000-0000-4000-8000-0000000000a2'), 'client review', 'an asset already past the editing queue is never pulled back');
SELECT is((SELECT status FROM public.os_tasks WHERE id = 'b4500000-0000-4000-8000-0000000000a3'), 'ready for creator', 'a read-only task is untouched');
SELECT is((SELECT status FROM public.creator_productions WHERE id = 'b4500000-0000-4000-8000-0000000000b4'), 'Shooting', 'a row with no linked asset still saves');
SELECT is((SELECT status FROM public.creator_productions WHERE id = 'b4500000-0000-4000-8000-0000000000b5'), 'Shooting', 'and so does a row whose ClickUp task is not synced');

-- ---------------------------------------------------------------- a service-role load never queues a ClickUp write
SET LOCAL request.jwt.claims = '{"role":"service_role"}';
UPDATE public.creator_productions SET status = 'footage approved' WHERE id = 'b4500000-0000-4000-8000-0000000000b1';
SELECT is((SELECT status FROM public.os_tasks WHERE id = 'b4500000-0000-4000-8000-0000000000a1'), 'ready for editing queue', 'a service-role change still moves the asset');
SELECT is((SELECT count(*) FROM public.os_clickup_outbox WHERE task_id = 'b4500000-0000-4000-8000-0000000000a1' AND payload ->> 'to' = 'ready for editing queue'), 0::bigint, 'but queues nothing for ClickUp');

-- ---------------------------------------------------------------- who reads the mapping
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b4500000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*) FROM public.creator_asset_status_map), 0::bigint, 'a client login reads no mapping');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
