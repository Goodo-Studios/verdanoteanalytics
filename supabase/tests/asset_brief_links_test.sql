-- US-007: brief link per asset (asset_brief_links, asset_brief_link_for_task,
-- revoke_asset_brief_link, public_asset_brief_get).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up):
--   employee   staff
--   client A   linked to ad account act_b07_a, which belongs to client b07-alpha

BEGIN;
SELECT plan(26);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('b0700000-0000-4000-8000-000000000002', 'b07-employee@example.test'),
  ('b0700000-0000-4000-8000-000000000003', 'b07-client-a@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('b0700000-0000-4000-8000-000000000002', 'employee'),
  ('b0700000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_b07_a', 'B07 Alpha');
INSERT INTO public.user_accounts (user_id, account_id) VALUES ('b0700000-0000-4000-8000-000000000003', 'act_b07_a');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('b07-alpha', 'B07 Alpha', 'active', 'manual', true, true);
INSERT INTO public.client_ad_accounts (account_id, client_slug) VALUES ('act_b07_a', 'b07-alpha');
INSERT INTO public.os_tasks (client_slug, title, status, clickup_task_id, clickup_list_id, description_markdown, brief) VALUES
  ('b07-alpha', 'B07 December Asset 1', 'editing', 'b07task1', 'b07list', E'## Goal / Angle\nShow the morning routine.\n\n## Examples\nhttps://example.test/ref', 'app brief text'),
  ('b07-alpha', 'B07 December Asset 2', 'editing', 'b07task2', 'b07list', NULL, 'Only the app brief');
INSERT INTO public.pipeline_tasks (clickup_task_id, client_slug, task_name, stage) VALUES
  ('b07task3', 'b07-alpha', 'B07 Pipeline only', 'Brief');

-- ---------------------------------------------------------------- client and signed out
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0700000-0000-4000-8000-000000000003', true);
SELECT throws_ok($$SELECT * FROM public.asset_brief_link_for_task('b07task1', 'clientTokenAbcdefghijklmnopqrstuvwxyz0123456789')$$, '42501', NULL, 'a client login cannot make a brief link');
SELECT is((SELECT count(*)::int FROM public.asset_brief_links), 0, 'a client login reads no brief links');
SELECT throws_ok($$SELECT public.public_asset_brief_get(public.public_link_hash('x'))$$, '42501', NULL, 'a client login cannot call the public read directly');
SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.asset_brief_links$$, '42501', NULL, 'a signed-out visitor cannot read brief links');
SELECT throws_ok($$SELECT public.public_asset_brief_get(public.public_link_hash('x'))$$, '42501', NULL, 'a signed-out visitor cannot call the public read directly');

-- ---------------------------------------------------------------- staff
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0700000-0000-4000-8000-000000000002', true);
SELECT is((SELECT token FROM public.asset_brief_link_for_task('b07task1', 'tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab')), 'tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab', 'staff make a link for an asset');
SELECT is((SELECT token FROM public.asset_brief_link_for_task('b07task1', 'tokenTwoAbcdefghijklmnopqrstuvwxyz0123456789ab')), 'tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab', 'asking again reuses the same link');
SELECT is((SELECT client_slug FROM public.asset_brief_links WHERE clickup_task_id = 'b07task1'), 'b07-alpha', 'the link carries the asset''s client');
SELECT throws_ok($$SELECT * FROM public.asset_brief_link_for_task('nope', 'tokenAbcdefghijklmnopqrstuvwxyz0123456789abcd')$$, 'P0002', NULL, 'an unknown ClickUp id is refused');
SELECT throws_ok($$SELECT * FROM public.asset_brief_link_for_task('b07task2', 'short')$$, '22023', NULL, 'a weak token is refused');
SELECT lives_ok($$SELECT * FROM public.asset_brief_link_for_task('b07task3', 'tokenThreeAbcdefghijklmnopqrstuvwxyz0123456789')$$, 'an asset only in pipeline_tasks gets a link too');
SELECT lives_ok($$SELECT * FROM public.asset_brief_link_for_task('b07task2', 'tokenTwoBAbcdefghijklmnopqrstuvwxyz0123456789')$$, 'an asset with only an app brief gets a link');
SELECT throws_ok($$UPDATE public.asset_brief_links SET revoked = false$$, '42501', NULL, 'staff change links only through the functions');
SELECT is((SELECT count(*)::int FROM public.public_link_registry WHERE link_type = 'asset_brief'), 3, 'each link has a registry row');

RESET role;
SELECT is((SELECT token_hash FROM public.public_link_registry r JOIN public.asset_brief_links l ON l.id = r.link_id WHERE l.clickup_task_id = 'b07task1'),
  public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'), 'the registry holds the token''s hash');

-- ---------------------------------------------------------------- the public read (service role, as the public-link function)
SET LOCAL role service_role;
SELECT is(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'))->>'title', 'B07 December Asset 1', 'the page gets the asset title');
SELECT is(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'))->>'client_name', 'B07 Alpha', 'and the client name');
SELECT matches(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'))->>'brief', 'Goal / Angle', 'and ClickUp''s description');
SELECT is(
  (SELECT string_agg(k, ',' ORDER BY k) FROM jsonb_object_keys(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'))) k),
  'brief,client_name,status,title', 'nothing else of the task is returned (no people, stuck reason, dates or fields)');
SELECT is((SELECT open_count FROM public.public_link_registry r JOIN public.asset_brief_links l ON l.id = r.link_id WHERE l.clickup_task_id = 'b07task1'), 4, 'each load counts as an open');
SELECT is(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'), false) IS NOT NULL, true, 'a refresh can skip the count');
RESET role;
UPDATE public.os_tasks SET description_markdown = E'## Goal / Angle\nNew angle from ClickUp.' WHERE clickup_task_id = 'b07task1';
SET LOCAL role service_role;
SELECT matches(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'), false)->>'brief', 'New angle from ClickUp', 'a ClickUp edit shows on the next load with the same link');
SELECT is(public.public_asset_brief_get(public.public_link_hash('unknownToken'))->>'status', 'not_found', 'an unknown token is not found');
SELECT is(public.public_asset_brief_get(public.public_link_hash('tokenTwoBAbcdefghijklmnopqrstuvwxyz0123456789'))->>'brief', 'Only the app brief', 'with no ClickUp description the page falls back to the brief column');

RESET role;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0700000-0000-4000-8000-000000000002', true);
SELECT is(public.revoke_asset_brief_link((SELECT id FROM public.asset_brief_links WHERE clickup_task_id = 'b07task1')), true, 'staff revoke a link');
SET LOCAL role service_role;
SELECT is(public.public_asset_brief_get(public.public_link_hash('tokenOneAbcdefghijklmnopqrstuvwxyz0123456789ab'))->>'status', 'revoked', 'a revoked link stops at once');

SELECT * FROM finish();
ROLLBACK;
