-- US-058: the on-set shot check (migration 20261222140001). A check starts from the public call sheet
-- link, is saved once, and its answer lands on the check and in the call sheet notes linked to the
-- shot's asset. Only the service-only functions write it; staff can read it; clients cannot.
--
-- Run with the local stack (requires Docker):  supabase test db
-- Everything is made up.

BEGIN;
SELECT plan(25);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('d5800000-0000-4000-8000-000000000002', 'd58-employee@example.test'),
  ('d5800000-0000-4000-8000-000000000003', 'd58-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('d5800000-0000-4000-8000-000000000002', 'employee'),
  ('d5800000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.clients (slug, name, status, origin, does_production) VALUES ('d58-alpha', 'D58 Alpha', 'active', 'manual', true);
INSERT INTO public.shoots (id, client_slug, shoot_date) VALUES
  ('d5800000-0000-4000-8000-0000000000e1', 'd58-alpha', current_date + 3),
  ('d5800000-0000-4000-8000-0000000000e2', 'd58-alpha', current_date + 9);
INSERT INTO public.shoot_assets (id, shoot_id, clickup_task_id, client_slug, asset_name, position) VALUES
  ('d5800000-0000-4000-8000-0000000000a1', 'd5800000-0000-4000-8000-0000000000e1', 'd58task1', 'd58-alpha', 'D58 Asset One', 0);
INSERT INTO public.call_sheets (id, token, shoot_id, call_time) VALUES
  ('d5800000-0000-4000-8000-0000000000f1', 'd58SheetToken0000000000000000000000000000000001', 'd5800000-0000-4000-8000-0000000000e1', '08:00'),
  ('d5800000-0000-4000-8000-0000000000f2', 'd58SheetToken0000000000000000000000000000000002', 'd5800000-0000-4000-8000-0000000000e2', '09:00');
INSERT INTO public.call_sheet_shots (id, call_sheet_id, shoot_asset_id, position, description) VALUES
  ('d5800000-0000-4000-8000-0000000000b1', 'd5800000-0000-4000-8000-0000000000f1', 'd5800000-0000-4000-8000-0000000000a1', 0, 'D58 wide of the kitchen'),
  ('d5800000-0000-4000-8000-0000000000b2', 'd5800000-0000-4000-8000-0000000000f2', NULL, 0, 'D58 shot on the other sheet');

-- ---------------------------------------------------------------- the wall
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.shot_checks'::regclass), 'row rules are on for shot_checks');
SELECT ok(NOT has_table_privilege('anon', 'public.shot_checks', 'SELECT'), 'anon cannot read shot checks');
SELECT ok(NOT has_table_privilege('authenticated', 'public.shot_checks', 'INSERT'), 'nobody signed in writes shot checks directly');
SELECT ok(NOT has_table_privilege('authenticated', 'public.shot_checks', 'UPDATE'), 'nobody signed in edits shot checks directly');
SELECT ok(NOT has_function_privilege('anon', 'public.public_shot_check_begin(text, uuid, uuid, text)', 'EXECUTE'), 'anon cannot start a check directly');
SELECT ok(NOT has_function_privilege('authenticated', 'public.public_shot_check_begin(text, uuid, uuid, text)', 'EXECUTE'), 'a signed-in user cannot start a check directly');
SELECT ok(NOT has_function_privilege('authenticated', 'public.shot_check_record_reply(uuid, text)', 'EXECUTE'), 'a signed-in user cannot record a reply directly');
SELECT ok(NOT has_function_privilege('anon', 'public.public_shot_check_list(text)', 'EXECUTE'), 'anon cannot list checks directly');
SELECT is((SELECT public FROM storage.buckets WHERE id = 'shot-checks'), false, 'the photo bucket is private');

-- ---------------------------------------------------------------- starting a check
SELECT is(public.public_shot_check_begin(public.public_link_hash('nope-not-a-token-nope-not-a-token-nope-not'), 'd5800000-0000-4000-8000-0000000000b1', 'd5800000-0000-4000-8000-0000000000c1', 'Is this lens ok?') ->> 'status', 'not_found', 'an unknown token finds nothing');

CREATE TEMP TABLE r AS SELECT public.public_shot_check_begin(public.public_link_hash('d58SheetToken0000000000000000000000000000000001'), 'd5800000-0000-4000-8000-0000000000b1', 'd5800000-0000-4000-8000-0000000000c1', '  Is this lens ok?  ') AS v;
SELECT is((SELECT v ->> 'status' FROM r), 'ok', 'a live link starts a check');
SELECT is((SELECT v ->> 'asset_name' FROM r), 'D58 Asset One', 'the answer carries the asset name for the Slack message');
SELECT is((SELECT question FROM public.shot_checks WHERE id = 'd5800000-0000-4000-8000-0000000000c1'), 'Is this lens ok?', 'the question is saved trimmed');
SELECT is(public.public_shot_check_begin(public.public_link_hash('d58SheetToken0000000000000000000000000000000001'), 'd5800000-0000-4000-8000-0000000000b1', 'd5800000-0000-4000-8000-0000000000c1', 'Is this lens ok?') ->> 'status', 'exists', 'the same check id again is a repeat, not a second check');
SELECT is((SELECT count(*)::int FROM public.shot_checks), 1, 'a retry made no second row');
SELECT is(public.public_shot_check_begin(public.public_link_hash('d58SheetToken0000000000000000000000000000000001'), 'd5800000-0000-4000-8000-0000000000b2', 'd5800000-0000-4000-8000-0000000000c2', 'Wrong sheet') ->> 'status', 'invalid', 'a shot from another sheet is refused');
SELECT is(public.public_shot_check_begin(public.public_link_hash('d58SheetToken0000000000000000000000000000000001'), 'd5800000-0000-4000-8000-0000000000b1', 'd5800000-0000-4000-8000-0000000000c3', '   ') ->> 'status', 'invalid', 'an empty question is refused');

-- ---------------------------------------------------------------- Slack, then the answer
SELECT lives_ok($$SELECT public.shot_check_set_slack('d5800000-0000-4000-8000-0000000000c1', 'posted', 'C0123456789', '1700000000.000100', NULL)$$, 'the Slack thread is recorded');
SELECT is((SELECT public.public_shot_check_list(public.public_link_hash('d58SheetToken0000000000000000000000000000000001')) -> 'checks' -> 0 ->> 'status'), 'open', 'the list shows the check as open until someone answers');

SELECT is(public.shot_check_record_reply('d5800000-0000-4000-8000-0000000000c1', ' Go with the 35. '), 'ok', 'a reply is recorded');
SELECT is((SELECT reply FROM public.shot_checks WHERE id = 'd5800000-0000-4000-8000-0000000000c1'), 'Go with the 35.', 'the reply is saved trimmed on the check');
SELECT ok(EXISTS (
  SELECT 1 FROM public.call_sheet_notes n
  JOIN public.call_sheet_note_assets a ON a.note_id = n.id
  WHERE n.call_sheet_id = 'd5800000-0000-4000-8000-0000000000f1' AND n.body LIKE 'Shot check: Is this lens ok?%Go with the 35.'
    AND a.shoot_asset_id = 'd5800000-0000-4000-8000-0000000000a1'), 'the answer is a call sheet note linked to the shot''s asset');
SELECT is(public.shot_check_record_reply('d5800000-0000-4000-8000-0000000000c1', 'A second answer'), 'already', 'a second poll does not write a second answer');

-- ---------------------------------------------------------------- who can read
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'd5800000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.shot_checks), 0, 'a client login reads no shot checks');
SELECT set_config('request.jwt.claim.sub', 'd5800000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.shot_checks), 1, 'staff read shot checks');

SELECT * FROM finish();
ROLLBACK;
