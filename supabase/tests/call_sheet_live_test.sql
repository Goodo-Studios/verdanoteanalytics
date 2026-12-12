-- US-009 to US-014: the live call sheet (migration 20261221073001). Shots with "got it", scripts,
-- the notes and changes log, role notes, one location box at a time, and a section per talent
-- person. Rate notes and internal notes never reach the public answer.
--
-- Run with the local stack (requires Docker):  supabase test db
-- Everything is made up.

BEGIN;
SELECT plan(58);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('c9000000-0000-4000-8000-000000000002', 'c90-employee@example.test'),
  ('c9000000-0000-4000-8000-000000000003', 'c90-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c9000000-0000-4000-8000-000000000002', 'employee'),
  ('c9000000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.clients (slug, name, status, origin, does_production) VALUES ('c90-alpha', 'C90 Alpha', 'active', 'manual', true);
INSERT INTO public.shoots (id, client_slug, shoot_date) VALUES
  ('c9000000-0000-4000-8000-0000000000e1', 'c90-alpha', current_date + 3),
  ('c9000000-0000-4000-8000-0000000000e2', 'c90-alpha', current_date + 9);
INSERT INTO public.shoot_assets (id, shoot_id, clickup_task_id, client_slug, asset_name, position) VALUES
  ('c9000000-0000-4000-8000-0000000000a1', 'c9000000-0000-4000-8000-0000000000e1', 'c90task1', 'c90-alpha', 'C90 Asset One', 0),
  ('c9000000-0000-4000-8000-0000000000a2', 'c9000000-0000-4000-8000-0000000000e1', 'c90task2', 'c90-alpha', 'C90 Asset Two', 1),
  ('c9000000-0000-4000-8000-0000000000a3', 'c9000000-0000-4000-8000-0000000000e2', 'c90task3', 'c90-alpha', 'C90 Other Shoot', 0);
INSERT INTO public.asset_brief_links (clickup_task_id, client_slug, token) VALUES ('c90task1', 'c90-alpha', 'c90BriefToken0000000000000000000000000000000001');
INSERT INTO public.os_tasks (id, client_slug, title, clickup_task_id) VALUES
  ('c9000000-0000-4000-8000-0000000000d5', 'c90-alpha', 'C90 Asset One', 'c90task1'),
  ('c9000000-0000-4000-8000-0000000000d6', 'c90-alpha', 'C90 Other Shoot', 'c90task3');
INSERT INTO public.call_sheets (id, token, shoot_id) VALUES
  ('c9000000-0000-4000-8000-0000000000f1', 'c90SheetToken0000000000000000000000000000000001', 'c9000000-0000-4000-8000-0000000000e1'),
  ('c9000000-0000-4000-8000-0000000000f2', 'c90SheetToken0000000000000000000000000000000002', 'c9000000-0000-4000-8000-0000000000e2');
INSERT INTO public.actors (id, name, email, phone) VALUES
  ('c9000000-0000-4000-8000-0000000000b1', 'C90 Actor', 'c90-actor@example.test', '555-0190');
INSERT INTO public.actor_assignments (id, actor_id, client_slug, stage, shoot_id) VALUES
  ('c9000000-0000-4000-8000-0000000000c1', 'c9000000-0000-4000-8000-0000000000b1', 'c90-alpha', 'booked', 'c9000000-0000-4000-8000-0000000000e1');
INSERT INTO public.call_sheet_talent_entries (call_sheet_id, actor_assignment_id, wardrobe, talent_notes, rate_note, internal_note) VALUES
  ('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000c1', 'Blue denim', 'Bring sneakers', 'C90RATE400', 'C90INTERNALNOTE');

-- ---------------------------------------------------------------- the wall
SELECT ok(NOT has_table_privilege('anon', 'public.call_sheet_shots', 'SELECT'), 'anon cannot read call_sheet_shots');
SELECT ok(NOT has_table_privilege('anon', 'public.call_sheet_notes', 'SELECT'), 'anon cannot read call_sheet_notes');
SELECT ok(NOT has_function_privilege('anon', 'public.public_call_sheet_shot_tick(text, uuid, boolean)', 'EXECUTE'), 'anon cannot tick a shot directly');
SELECT ok(NOT has_function_privilege('authenticated', 'public.public_call_sheet_shot_tick(text, uuid, boolean)', 'EXECUTE'), 'a signed-in user cannot tick a shot directly');
SELECT ok(NOT has_table_privilege('authenticated', 'public.call_sheet_talent_assets', 'INSERT'), 'talent assets are written only through the checked function');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.call_sheet_scripts'::regclass), 'row rules are on for call_sheet_scripts');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'c9000000-0000-4000-8000-000000000003', true);
SELECT throws_ok($$INSERT INTO public.call_sheet_shots (call_sheet_id, description) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'client made')$$, '42501', NULL, 'a client cannot add a shot');
SELECT throws_ok($$INSERT INTO public.call_sheet_notes (call_sheet_id, body) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'client made')$$, '42501', NULL, 'a client cannot add a note');
SELECT throws_ok($$SELECT public.set_call_sheet_location_field('c9000000-0000-4000-8000-0000000000f1', 'wifi', 'x')$$, '42501', NULL, 'a client cannot set a location box');
SELECT throws_ok($$SELECT public.set_call_sheet_talent_section('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000c1', 1, '{}')$$, '42501', NULL, 'a client cannot set a talent section');

-- ---------------------------------------------------------------- staff writes
SELECT set_config('request.jwt.claim.sub', 'c9000000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$INSERT INTO public.call_sheet_shots (id, call_sheet_id, shoot_asset_id, position, description, est_minutes) VALUES
  ('c9000000-0000-4000-8000-0000000000d1', 'c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000a1', 0, 'Wide of kitchen', 15),
  ('c9000000-0000-4000-8000-0000000000d2', 'c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000a2', 1, 'Close-up of label', 5),
  ('c9000000-0000-4000-8000-0000000000d3', 'c9000000-0000-4000-8000-0000000000f1', NULL, 2, 'B-roll of hands', NULL)$$, 'staff add shots');
SELECT throws_ok($$INSERT INTO public.call_sheet_shots (call_sheet_id, shoot_asset_id, description) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000a3', 'wrong shoot')$$, '22023', NULL, 'a shot cannot name an asset of another shoot');
SELECT throws_ok($$INSERT INTO public.call_sheet_shots (call_sheet_id, description) VALUES ('c9000000-0000-4000-8000-0000000000f1', '   ')$$, '23514', NULL, 'a shot needs a description');
SELECT lives_ok($$UPDATE public.call_sheet_shots SET got_it = true WHERE id = 'c9000000-0000-4000-8000-0000000000d1'$$, 'staff tick a shot');
SELECT is((SELECT got_it_by FROM public.call_sheet_shots WHERE id = 'c9000000-0000-4000-8000-0000000000d1'), 'c9000000-0000-4000-8000-000000000002'::uuid, 'a staff tick records who');
SELECT ok((SELECT got_it_at IS NOT NULL FROM public.call_sheet_shots WHERE id = 'c9000000-0000-4000-8000-0000000000d1'), 'and when');
SELECT lives_ok($$UPDATE public.call_sheet_shots SET position = 5 WHERE id = 'c9000000-0000-4000-8000-0000000000d1'$$, 'staff reorder a shot');
SELECT is((SELECT got_it_by FROM public.call_sheet_shots WHERE id = 'c9000000-0000-4000-8000-0000000000d1'), 'c9000000-0000-4000-8000-000000000002'::uuid, 'reordering keeps who ticked it');
SELECT lives_ok($$UPDATE public.call_sheet_shots SET lens = '25mm', support = 'dolly', camera_motion = 'push in'
  WHERE id = 'c9000000-0000-4000-8000-0000000000d1'$$, 'staff save lens, support and motion on an authored shot');
SELECT throws_ok($$UPDATE public.call_sheet_shots SET support = 'invalid' WHERE id = 'c9000000-0000-4000-8000-0000000000d1'$$,
  '23514', NULL, 'unknown support is rejected');
SELECT throws_ok($$UPDATE public.call_sheet_shots SET camera_motion = 'invalid' WHERE id = 'c9000000-0000-4000-8000-0000000000d1'$$,
  '23514', NULL, 'unknown camera motion is rejected');
SELECT throws_ok($$UPDATE public.call_sheet_shots SET lens = repeat('x', 41) WHERE id = 'c9000000-0000-4000-8000-0000000000d1'$$,
  '23514', NULL, 'overlong lens labels are rejected');
SELECT lives_ok($$INSERT INTO public.call_sheet_scripts (call_sheet_id, shoot_asset_id, body) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000a1', 'Hi, I''m Ada.')$$, 'staff save a script');
SELECT throws_ok($$INSERT INTO public.call_sheet_scripts (call_sheet_id, shoot_asset_id, body) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000a3', 'x')$$, '22023', NULL, 'a script cannot name an asset of another shoot');
SELECT lives_ok($$INSERT INTO public.call_sheet_notes (call_sheet_id, body, kind) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'Wi-Fi is now Loft5G', 'change')$$, 'staff log a change');
SELECT throws_ok($$INSERT INTO public.call_sheet_notes (call_sheet_id, body, kind) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'x', 'gossip')$$, '23514', NULL, 'a note is a note or a change');
SELECT lives_ok($$SELECT public.add_call_sheet_note('c9000000-0000-4000-8000-0000000000f1', 'Use the tight shots', 'change',
  ARRAY['c9000000-0000-4000-8000-0000000000a1', 'c9000000-0000-4000-8000-0000000000a2']::uuid[])$$, 'staff tag two assets in the same shoot');
SELECT is((SELECT count(*) FROM public.call_sheet_note_assets tag JOIN public.call_sheet_notes n ON n.id = tag.note_id
  WHERE n.body = 'Use the tight shots'), 2::bigint, 'each selected asset gets one tag');
SELECT is((SELECT body FROM public.list_task_shoot_notes('c9000000-0000-4000-8000-0000000000d5')), 'Use the tight shots', 'the linked asset reads the tagged note and not the earlier untagged change');
SELECT is((SELECT count(*) FROM public.list_task_shoot_notes('c9000000-0000-4000-8000-0000000000d6')), 0::bigint, 'an asset on another shoot reads no notes');
SELECT throws_ok($$SELECT public.add_call_sheet_note('c9000000-0000-4000-8000-0000000000f1', 'Wrong shoot', 'note',
  ARRAY['c9000000-0000-4000-8000-0000000000a3']::uuid[])$$, '22023', NULL, 'the database refuses an asset linked to another shoot');
SELECT is((SELECT count(*) FROM public.call_sheet_notes WHERE body = 'Wrong shoot'), 0::bigint, 'an invalid tag rolls back the note');
SELECT set_config('request.jwt.claim.sub', 'c9000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*) FROM public.list_task_shoot_notes('c9000000-0000-4000-8000-0000000000d5')), 0::bigint, 'client sessions cannot read staff shoot notes');
SELECT set_config('request.jwt.claim.sub', 'c9000000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$INSERT INTO public.call_sheet_role_notes (call_sheet_id, role, notes) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'director', 'Slow push-ins')$$, 'staff write director notes');
SELECT throws_ok($$INSERT INTO public.call_sheet_role_notes (call_sheet_id, role, notes) VALUES ('c9000000-0000-4000-8000-0000000000f1', 'caterer', 'x')$$, '23514', NULL, 'only the three role sections');
SELECT lives_ok($$SELECT public.set_call_sheet_location_field('c9000000-0000-4000-8000-0000000000f1', 'location_address', '12 Elm St')$$, 'staff save the address alone');
SELECT lives_ok($$SELECT public.set_call_sheet_location_field('c9000000-0000-4000-8000-0000000000f1', 'wifi', 'Loft5G / sunny')$$, 'then the Wi-Fi alone');
SELECT is((SELECT location_address FROM public.call_sheets WHERE id = 'c9000000-0000-4000-8000-0000000000f1'), '12 Elm St', 'saving the Wi-Fi left the address alone');
SELECT throws_ok($$SELECT public.set_call_sheet_location_field('c9000000-0000-4000-8000-0000000000f1', 'token', 'x')$$, '22023', NULL, 'only the seven location boxes');
SELECT lives_ok($$SELECT public.set_call_sheet_talent_section('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000c1', 1, ARRAY['c9000000-0000-4000-8000-0000000000a1']::uuid[])$$, 'staff set person 1 on asset one');
SELECT is((SELECT rate_note FROM public.call_sheet_talent_entries WHERE actor_assignment_id = 'c9000000-0000-4000-8000-0000000000c1'), 'C90RATE400', 'the talent section keeps the rate note');
SELECT throws_ok($$SELECT public.set_call_sheet_talent_section('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000c1', 1, ARRAY['c9000000-0000-4000-8000-0000000000a3']::uuid[])$$, '22023', NULL, 'a talent cannot cover an asset of another shoot');
SELECT throws_ok($$SELECT public.set_call_sheet_talent_section('c9000000-0000-4000-8000-0000000000f1', 'c9000000-0000-4000-8000-0000000000c1', 100, '{}')$$, '22023', NULL, 'a person number is 1 to 99');

-- ---------------------------------------------------------------- the public answer
RESET role;
CREATE TEMP TABLE j AS SELECT public.public_call_sheet_get(public.public_link_hash('c90SheetToken0000000000000000000000000000000001'), false) AS v;
SELECT is((SELECT v ->> 'status' FROM j), 'ok', 'the sheet opens');
SELECT is((SELECT v::text ~ 'C90RATE400|C90INTERNALNOTE|rate_note|internal_note' FROM j), false, 'no rate note or internal note anywhere in the public answer');
SELECT is((SELECT array_agg(k ORDER BY k) FROM j, jsonb_object_keys(v #> '{talent,0}') k),
  ARRAY['asset_ids', 'call_time', 'email', 'name', 'person_number', 'phone', 'talent_notes', 'wardrobe'], 'a talent section has exactly these keys');
SELECT is((SELECT v #>> '{talent,0,wardrobe}' FROM j) || ' ' || (SELECT v #>> '{talent,0,person_number}' FROM j) || ' ' || (SELECT v #>> '{talent,0,email}' FROM j),
  'Blue denim 1 c90-actor@example.test', 'it shows wardrobe, person number and email');
SELECT is((SELECT jsonb_agg(x ->> 'description') FROM j, jsonb_array_elements(v -> 'shots') x), '["Close-up of label", "B-roll of hands", "Wide of kitchen"]'::jsonb, 'shots come in running order');
SELECT is((SELECT v #> '{shots,2}' ? 'got_it_by' FROM j), false, 'who ticked a shot stays staff only');
SELECT is((SELECT (v #>> '{shots,2,lens}') || ' / ' || (v #>> '{shots,2,support}') || ' / ' || (v #>> '{shots,2,camera_motion}') FROM j),
  '25mm / dolly / push in', 'the public token read includes the authored camera fields');
SELECT is((SELECT v #> '{shots,0}' ?| ARRAY['lens', 'support', 'camera_motion'] FROM j), false,
  'the public token read preserves the shape of earlier shots');
SELECT is((SELECT v #>> '{assets,0,brief_token}' FROM j), 'c90BriefToken0000000000000000000000000000000001', 'an asset carries its live brief link');
SELECT is((SELECT v #>> '{roles,director}' FROM j) || ' / ' || (SELECT v #>> '{notes,0,kind}' FROM j) || ' / ' || (SELECT v #>> '{location,wifi}' FROM j),
  'Slow push-ins / change / Loft5G / sunny', 'role notes, the change log and the typed Wi-Fi are on the sheet');
SELECT is(public.public_call_sheet_get(public.public_link_hash('c90SheetToken0000000000000000000000000000000002'), false) -> 'location', 'null'::jsonb, 'an empty sheet has no location, so the page says details coming');

-- ---------------------------------------------------------------- ticks from the link
-- The public-link function calls as the service role with no signed-in user.
SELECT set_config('request.jwt.claim.sub', '', true);
SELECT is(public.public_call_sheet_shot_tick(public.public_link_hash('c90SheetToken0000000000000000000000000000000001'), 'c9000000-0000-4000-8000-0000000000d2', true), 'ok', 'a tick from the link is recorded');
SELECT is((SELECT got_it::text || ' ' || (got_it_by IS NULL)::text FROM public.call_sheet_shots WHERE id = 'c9000000-0000-4000-8000-0000000000d2'), 'true true', 'a link tick has no staff name');
SELECT is(public.public_call_sheet_shot_tick(public.public_link_hash('c90SheetToken0000000000000000000000000000000002'), 'c9000000-0000-4000-8000-0000000000d2', false), 'invalid', 'another sheet''s link cannot tick this shot');
UPDATE public.call_sheets SET revoked = true WHERE id = 'c9000000-0000-4000-8000-0000000000f1';
SELECT is(public.public_call_sheet_shot_tick(public.public_link_hash('c90SheetToken0000000000000000000000000000000001'), 'c9000000-0000-4000-8000-0000000000d2', false), 'revoked', 'a revoked link cannot tick');

SELECT * FROM finish();
ROLLBACK;
