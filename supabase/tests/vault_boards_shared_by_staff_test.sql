-- Vault boards are shared by staff (20261221170003).
--
--   - a staff login reads, renames and fills a board another staff login created;
--   - a client login and a login with no role see no boards and cannot add to one.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(7);

INSERT INTO auth.users (id, email) VALUES
  ('c1800000-0000-4000-8000-0000000000e1', 'vb-owner@example.test'),
  ('c1800000-0000-4000-8000-0000000000e2', 'vb-colleague@example.test'),
  ('c1800000-0000-4000-8000-0000000000e3', 'vb-client@example.test'),
  ('c1800000-0000-4000-8000-0000000000e4', 'vb-noroles@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c1800000-0000-4000-8000-0000000000e1', 'employee'),
  ('c1800000-0000-4000-8000-0000000000e2', 'employee'),
  ('c1800000-0000-4000-8000-0000000000e3', 'client');
INSERT INTO public.boards (id, user_id, name) VALUES
  ('c1800000-0000-4000-8000-0000000000b1', 'c1800000-0000-4000-8000-0000000000e1', 'Owner board');
INSERT INTO public.inspiration_items (id, user_id, source_url, status, file_path) VALUES
  ('c1800000-0000-4000-8000-0000000000a1', 'c1800000-0000-4000-8000-0000000000e1', 'https://example.test/a', 'ready', 'uploads/c1800000-0000-4000-8000-0000000000e1/a.mp4');

-- A colleague (staff, not the creator)
SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1800000-0000-4000-8000-0000000000e2', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1800000-0000-4000-8000-0000000000e2', true);
SET LOCAL ROLE authenticated;
SELECT is(
  (SELECT count(*)::int FROM public.boards WHERE id = 'c1800000-0000-4000-8000-0000000000b1'),
  1, 'a colleague sees a board someone else created');
SELECT lives_ok(
  $$INSERT INTO public.board_items (board_id, item_id) VALUES ('c1800000-0000-4000-8000-0000000000b1', 'c1800000-0000-4000-8000-0000000000a1')$$,
  'a colleague can add an item to it');
UPDATE public.boards SET name = 'Renamed by colleague' WHERE id = 'c1800000-0000-4000-8000-0000000000b1';
SELECT is(
  (SELECT name FROM public.boards WHERE id = 'c1800000-0000-4000-8000-0000000000b1'),
  'Renamed by colleague', 'a colleague can rename it');
RESET ROLE;

-- A client
SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1800000-0000-4000-8000-0000000000e3', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1800000-0000-4000-8000-0000000000e3', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM public.boards), 0, 'a client sees no boards');
SELECT is((SELECT count(*)::int FROM public.board_items), 0, 'a client sees no board items');
RESET ROLE;

-- A login with no role
SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1800000-0000-4000-8000-0000000000e4', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1800000-0000-4000-8000-0000000000e4', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM public.boards), 0, 'a login with no role sees no boards');
SELECT throws_ok(
  $$INSERT INTO public.board_items (board_id, item_id) VALUES ('c1800000-0000-4000-8000-0000000000b1', 'c1800000-0000-4000-8000-0000000000a1')$$,
  '42501', NULL, 'a login with no role cannot add to a board');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
