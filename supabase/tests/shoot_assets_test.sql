-- US-008: shoots linked to assets (shoot_assets, set_shoot_assets).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up):
--   client A   linked to ad account act_s08_a, which belongs to client s08-alpha
--   client B   member of client s08-alpha
--   employee   staff
-- A shoot names where people will be and when, so no client login reads its asset links,
-- not even the links to its own client's assets.

BEGIN;
SELECT plan(20);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('5c080000-0000-4000-8000-000000000002', 's08-employee@example.test'),
  ('5c080000-0000-4000-8000-000000000003', 's08-client-a@example.test'),
  ('5c080000-0000-4000-8000-000000000004', 's08-client-b@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('5c080000-0000-4000-8000-000000000002', 'employee'),
  ('5c080000-0000-4000-8000-000000000003', 'client'),
  ('5c080000-0000-4000-8000-000000000004', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_s08_a', 'S08 Alpha');
INSERT INTO public.user_accounts (user_id, account_id) VALUES ('5c080000-0000-4000-8000-000000000003', 'act_s08_a');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('s08-alpha', 'S08 Alpha', 'active', 'manual', false, true),
  ('s08-beta', 'S08 Beta', 'active', 'manual', false, true);
INSERT INTO public.client_ad_accounts (account_id, client_slug) VALUES ('act_s08_a', 's08-alpha');
INSERT INTO public.client_members (user_id, client_slug) VALUES ('5c080000-0000-4000-8000-000000000004', 's08-alpha');
INSERT INTO public.shoots (id, client_slug, shoot_date, location) VALUES
  ('5c080000-0000-4000-8000-0000000000e1', 's08-alpha', current_date + 7, 'Studio');
INSERT INTO public.shoot_assets (shoot_id, clickup_task_id, client_slug, asset_name, position) VALUES
  ('5c080000-0000-4000-8000-0000000000e1', 's08task1', 's08-alpha', 'Alpha video 1', 0);

-- ---------------------------------------------------------------- client wall
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '5c080000-0000-4000-8000-000000000003', true);

SELECT is((SELECT count(*)::int FROM public.shoot_assets), 0, 'client A reads no shoot assets, not even its own client''s');
SELECT throws_ok($$INSERT INTO public.shoot_assets (shoot_id, clickup_task_id, client_slug) VALUES ('5c080000-0000-4000-8000-0000000000e1', 'x', 's08-alpha')$$, '42501', NULL, 'client A cannot add a shoot asset');
SELECT throws_ok($$SELECT public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1', '[]'::jsonb)$$, '42501', NULL, 'client A is refused set_shoot_assets');
UPDATE public.shoot_assets SET asset_name = 'hacked';
DELETE FROM public.shoot_assets;

SELECT set_config('request.jwt.claim.sub', '5c080000-0000-4000-8000-000000000004', true);
SELECT is((SELECT count(*)::int FROM public.shoot_assets), 0, 'client B (member of the client) reads no shoot assets');
SELECT throws_ok($$SELECT public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1', '[]'::jsonb)$$, '42501', NULL, 'client B is refused set_shoot_assets');

-- ---------------------------------------------------------------- signed out
SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.shoot_assets$$, '42501', NULL, 'a signed-out visitor cannot read shoot assets');

-- ---------------------------------------------------------------- employee
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '5c080000-0000-4000-8000-000000000002', true);

SELECT is((SELECT asset_name FROM public.shoot_assets WHERE clickup_task_id = 's08task1'), 'Alpha video 1', 'the client''s update and delete changed nothing');
SELECT is((SELECT count(*)::int FROM public.shoot_assets), 1, 'employee reads the shoot assets');
SELECT is(
  public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1',
    '[{"clickup_task_id":"s08task1","client_slug":"s08-alpha","asset_name":"Alpha video 1"},
      {"clickup_task_id":"s08task2","client_slug":"s08-alpha","asset_name":"Alpha video 2"},
      {"clickup_task_id":"s08task3","client_slug":"s08-beta","asset_name":"Beta video 1"}]'::jsonb),
  3, 'employee links three assets, two clients, to one shoot');
SELECT is((SELECT client_slug FROM public.shoot_assets WHERE clickup_task_id = 's08task3'), 's08-beta', 'an asset of a second client keeps its own client');
SELECT is((SELECT array_agg(clickup_task_id ORDER BY position) FROM public.shoot_assets WHERE shoot_id = '5c080000-0000-4000-8000-0000000000e1'), ARRAY['s08task1','s08task2','s08task3'], 'positions follow the picked order');
SELECT is(
  public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1',
    '[{"clickup_task_id":"s08task3","client_slug":"s08-beta"},{"clickup_task_id":"s08task1","client_slug":"s08-alpha"}]'::jsonb),
  2, 'removing an asset from the list removes only its link');
SELECT is((SELECT asset_name FROM public.shoot_assets WHERE clickup_task_id = 's08task3'), 'Beta video 1', 'a cached name is kept when the new list leaves it out');
SELECT is((SELECT array_agg(clickup_task_id ORDER BY position) FROM public.shoot_assets WHERE shoot_id = '5c080000-0000-4000-8000-0000000000e1'), ARRAY['s08task3','s08task1'], 'reordering moves positions');
SELECT throws_ok($$SELECT public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1', '[{"clickup_task_id":"","client_slug":"s08-alpha"}]'::jsonb)$$, '22023', NULL, 'an asset with no task id is refused');
SELECT throws_ok($$SELECT public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1', '{}'::jsonb)$$, '22023', NULL, 'a list that is not an array is refused');
SELECT throws_ok($$SELECT public.set_shoot_assets('5c080000-0000-4000-8000-0000000000ff', '[]'::jsonb)$$, 'P0002', NULL, 'a shoot that does not exist is refused');
SELECT throws_ok($$SELECT public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1', '[{"clickup_task_id":"t9","client_slug":"s08-gone"}]'::jsonb)$$, '23503', NULL, 'a client that does not exist is refused');
SELECT is(public.set_shoot_assets('5c080000-0000-4000-8000-0000000000e1', '[]'::jsonb), 0, 'an empty list clears the shoot''s assets');

RESET role;
DELETE FROM public.shoots WHERE id = '5c080000-0000-4000-8000-0000000000e1';
SELECT is((SELECT count(*)::int FROM public.shoot_assets WHERE shoot_id = '5c080000-0000-4000-8000-0000000000e1'), 0, 'deleting a shoot removes its asset links');

SELECT * FROM finish();
ROLLBACK;
