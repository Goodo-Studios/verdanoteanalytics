-- US-055: the talent-only page (migration 20261222100002). A link per talent person on a call sheet
-- shows only that person's details. Rate notes, internal notes, phone and email, and every other
-- person, stay out of the answer. Links never expire.
--
-- Run with the local stack (requires Docker):  supabase test db
-- Everything is made up.

BEGIN;
SELECT plan(20);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('d5000000-0000-4000-8000-000000000002', 'd50-employee@example.test'),
  ('d5000000-0000-4000-8000-000000000003', 'd50-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('d5000000-0000-4000-8000-000000000002', 'employee'),
  ('d5000000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.clients (slug, name, status, origin, does_production) VALUES ('d50-alpha', 'D50 Alpha', 'active', 'manual', true);
INSERT INTO public.shoots (id, client_slug, shoot_date) VALUES
  ('d5000000-0000-4000-8000-0000000000e1', 'd50-alpha', current_date + 3),
  ('d5000000-0000-4000-8000-0000000000e2', 'd50-alpha', current_date + 9);
INSERT INTO public.shoot_assets (id, shoot_id, clickup_task_id, client_slug, asset_name, position) VALUES
  ('d5000000-0000-4000-8000-0000000000a1', 'd5000000-0000-4000-8000-0000000000e1', 'd50task1', 'd50-alpha', 'D50 Asset One', 0),
  ('d5000000-0000-4000-8000-0000000000a2', 'd5000000-0000-4000-8000-0000000000e1', 'd50task2', 'd50-alpha', 'D50 Asset Two', 1);
INSERT INTO public.call_sheets (id, token, shoot_id, call_time, location_name, parking_instructions) VALUES
  ('d5000000-0000-4000-8000-0000000000f1', 'd50SheetToken0000000000000000000000000000000001', 'd5000000-0000-4000-8000-0000000000e1', '08:00', 'D50 Loft', 'D50 street parking');
INSERT INTO public.actors (id, name, email, phone) VALUES
  ('d5000000-0000-4000-8000-0000000000b1', 'D50First Actor', 'd50-first@example.test', '555-0501'),
  ('d5000000-0000-4000-8000-0000000000b2', 'D50Other Person', 'd50-other@example.test', '555-0502'),
  ('d5000000-0000-4000-8000-0000000000b3', 'D50Elsewhere Booked', 'd50-else@example.test', '555-0503');
INSERT INTO public.actor_assignments (id, actor_id, client_slug, stage, shoot_id) VALUES
  ('d5000000-0000-4000-8000-0000000000c1', 'd5000000-0000-4000-8000-0000000000b1', 'd50-alpha', 'booked', 'd5000000-0000-4000-8000-0000000000e1'),
  ('d5000000-0000-4000-8000-0000000000c2', 'd5000000-0000-4000-8000-0000000000b2', 'd50-alpha', 'booked', 'd5000000-0000-4000-8000-0000000000e1'),
  ('d5000000-0000-4000-8000-0000000000c3', 'd5000000-0000-4000-8000-0000000000b3', 'd50-alpha', 'booked', 'd5000000-0000-4000-8000-0000000000e2');
INSERT INTO public.call_sheet_talent_entries (call_sheet_id, actor_assignment_id, call_time, wardrobe, talent_notes, rate_note, internal_note, person_number) VALUES
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c1', '09:30', 'D50 blue denim', 'D50 bring sneakers', 'D50RATE400', 'D50INTERNALNOTE', 1),
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c2', '10:30', 'D50 red coat', 'D50 other notes', 'D50RATE999', 'D50OTHERINTERNAL', 2);
INSERT INTO public.call_sheet_talent_assets (call_sheet_id, actor_assignment_id, shoot_asset_id) VALUES
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c1', 'd5000000-0000-4000-8000-0000000000a1'),
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c2', 'd5000000-0000-4000-8000-0000000000a2');
INSERT INTO public.call_sheet_scripts (call_sheet_id, shoot_asset_id, body) VALUES
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000a1', 'D50 script for the first person'),
  ('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000a2', 'D50 script for the other person');
INSERT INTO public.shoot_schedule_blocks (id, shoot_id, label, start_time, end_time) VALUES
  ('d5000000-0000-4000-8000-0000000000d1', 'd5000000-0000-4000-8000-0000000000e1', 'D50 hair', '08:00', '09:00'),
  ('d5000000-0000-4000-8000-0000000000d2', 'd5000000-0000-4000-8000-0000000000e1', 'D50 other only', '09:00', '10:00');
INSERT INTO public.shoot_schedule_block_talent (block_id, actor_assignment_id) VALUES
  ('d5000000-0000-4000-8000-0000000000d1', 'd5000000-0000-4000-8000-0000000000c1'),
  ('d5000000-0000-4000-8000-0000000000d1', 'd5000000-0000-4000-8000-0000000000c2'),
  ('d5000000-0000-4000-8000-0000000000d2', 'd5000000-0000-4000-8000-0000000000c2');

-- ---------------------------------------------------------------- the wall
SELECT ok(NOT has_table_privilege('anon', 'public.call_sheet_talent_links', 'SELECT'), 'anon cannot read talent links');
SELECT ok(NOT has_table_privilege('authenticated', 'public.call_sheet_talent_links', 'INSERT'), 'links are made only through the checked function');
SELECT ok(NOT has_function_privilege('anon', 'public.public_talent_page_get(text, boolean)', 'EXECUTE'), 'anon cannot read the talent page directly');
SELECT ok(NOT has_function_privilege('authenticated', 'public.public_talent_page_get(text, boolean)', 'EXECUTE'), 'a signed-in user cannot read the talent page directly');
SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.call_sheet_talent_links'::regclass), 'row rules are on for call_sheet_talent_links');
SELECT ok(NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'call_sheet_talent_links' AND column_name = 'expires_at'), 'a talent link has no expiry column');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'd5000000-0000-4000-8000-000000000003', true);
SELECT throws_ok($$SELECT public.ensure_call_sheet_talent_link('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c1')$$, '42501', NULL, 'a client cannot make a talent link');

SELECT set_config('request.jwt.claim.sub', 'd5000000-0000-4000-8000-000000000002', true);
SELECT is(length(public.ensure_call_sheet_talent_link('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c1')), 64, 'staff get a 64 character token');
SELECT is(
  public.ensure_call_sheet_talent_link('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c1'),
  public.ensure_call_sheet_talent_link('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c1'),
  'asking again returns the same token');
SELECT lives_ok($$SELECT public.ensure_call_sheet_talent_link('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c2')$$, 'the other person gets their own link');
SELECT throws_ok($$SELECT public.ensure_call_sheet_talent_link('d5000000-0000-4000-8000-0000000000f1', 'd5000000-0000-4000-8000-0000000000c3')$$, '22023', NULL, 'a person booked on another shoot cannot get a link to this sheet');
RESET role;

-- ---------------------------------------------------------------- the page
CREATE TEMP TABLE d50_page AS
  SELECT public.public_talent_page_get(public.public_link_hash(l.token)) AS j
    FROM public.call_sheet_talent_links l
   WHERE l.actor_assignment_id = 'd5000000-0000-4000-8000-0000000000c1';

SELECT is((SELECT j->>'status' FROM d50_page), 'ok', 'the first person page opens');
SELECT is((SELECT j->>'first_name' FROM d50_page), 'D50First', 'it greets by first name only');
SELECT is((SELECT j->>'wardrobe' FROM d50_page), 'D50 blue denim', 'it shows their own wardrobe');
SELECT is((SELECT j->>'call_time' FROM d50_page), '09:30:00', 'their own call time wins over the general call');
SELECT ok(
  (SELECT j::text NOT LIKE '%D50RATE%' AND j::text NOT LIKE '%D50INTERNAL%' AND j::text NOT LIKE '%D50OTHERINTERNAL%'
      AND j::text NOT LIKE '%555-050%' AND j::text NOT LIKE '%d50-%@example.test%' FROM d50_page),
  'no rate note, internal note, phone or email anywhere in the answer');
SELECT ok(
  (SELECT j::text NOT LIKE '%D50Other%' AND j::text NOT LIKE '%D50Elsewhere%' AND j::text NOT LIKE '%other person%' AND j::text NOT LIKE '%D50 red coat%' FROM d50_page),
  'nothing about any other talent person');
SELECT is((SELECT jsonb_array_length(j->'schedule') FROM d50_page), 1, 'only the time block this person is on');

-- ---------------------------------------------------------------- off switches
SELECT is(public.public_talent_page_get('0000000000000000000000000000000000000000000000000000000000000000')->>'status', 'not_found', 'an unknown token is not found');
UPDATE public.call_sheets SET revoked = true WHERE id = 'd5000000-0000-4000-8000-0000000000f1';
SELECT is((SELECT public.public_talent_page_get(public.public_link_hash(l.token))->>'status' FROM public.call_sheet_talent_links l WHERE l.actor_assignment_id = 'd5000000-0000-4000-8000-0000000000c1'), 'revoked', 'a revoked call sheet turns its talent pages off');

SELECT * FROM finish();
ROLLBACK;
