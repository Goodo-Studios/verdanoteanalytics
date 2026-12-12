-- US-007: brief link per asset (asset_brief_links, asset_brief_link_for_task,
-- revoke_asset_brief_link, public_asset_brief_get).
-- US-017: the Rolka upload link inside the brief link (asset_upload_links,
-- creator_productions.upload_link, creator_production_brief_link).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up):
--   employee   staff
--   client A   linked to ad account act_b07_a, which belongs to client b07-alpha

BEGIN;
SELECT plan(54);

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
  'brief,client_name,status,title,upload_link', 'nothing else of the task is returned (no people, stuck reason, dates or fields)');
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

-- ---------------------------------------------------------------- US-017 upload links
RESET role;
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0700000-0000-4000-8000-000000000003', true);
SELECT throws_ok($$INSERT INTO public.asset_upload_links (clickup_task_id, upload_link) VALUES ('b07task2', 'https://rolka.example/u/client')$$, '42501', NULL, 'a client login cannot set an upload link');
SELECT throws_ok($$SELECT * FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a1', 'clientTokenAbcdefghijklmnopqrstuvwxyz0123456789')$$, '42501', NULL, 'a client login cannot copy a row brief link');
SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.asset_upload_links$$, '42501', NULL, 'a signed-out visitor cannot read upload links');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0700000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$INSERT INTO public.asset_upload_links (clickup_task_id, upload_link) VALUES ('b07task2', 'https://rolka.example/u/asset2')$$, 'staff set an asset''s upload link');
SELECT throws_ok($$INSERT INTO public.asset_upload_links (clickup_task_id, upload_link) VALUES ('b07task3', 'javascript:alert(1)')$$, '23514', NULL, 'an upload link must be a web address');
INSERT INTO public.creator_productions (id, month, client_slug, clickup_task_id, creator_name, upload_link) VALUES
  ('b0700000-0000-4000-8000-0000000000a1', '2026-12', 'b07-alpha', 'b07task2', 'Row with own link', 'https://rolka.example/u/row1'),
  ('b0700000-0000-4000-8000-0000000000a2', '2026-12', 'b07-alpha', 'b07task2', 'Row using the asset link', NULL),
  ('b0700000-0000-4000-8000-0000000000a3', '2026-12', 'b07-alpha', 'b07task3', 'Row with no link anywhere', NULL),
  ('b0700000-0000-4000-8000-0000000000a4', '2026-12', 'b07-alpha', NULL, 'Row with no asset', 'https://rolka.example/u/row4');
SELECT throws_ok($$UPDATE public.creator_productions SET upload_link = 'rolka folder' WHERE id = 'b0700000-0000-4000-8000-0000000000a4'$$, '23514', NULL, 'a row upload link must be a web address too');

SELECT is((SELECT token FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a1', 'rowOneTokenAbcdefghijklmnopqrstuvwxyz012345')), 'rowOneTokenAbcdefghijklmnopqrstuvwxyz012345', 'a row gets a brief link of its own');
SELECT is((SELECT upload_link FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a1', 'rowOneOtherAbcdefghijklmnopqrstuvwxyz01234')), 'https://rolka.example/u/row1', 'copying again reuses it and returns the row''s own upload link');
SELECT is((SELECT count(*)::int FROM public.asset_brief_links WHERE creator_production_id = 'b0700000-0000-4000-8000-0000000000a1' AND NOT revoked), 1, 'still one live link for the row');
SELECT ok((SELECT upload_link_sent AND upload_link_sent_at IS NOT NULL FROM public.creator_productions WHERE id = 'b0700000-0000-4000-8000-0000000000a1'), 'copying a row with an upload link ticks Upload link sent with the date');
UPDATE public.creator_productions SET upload_link_sent_at = '2026-12-01T00:00:00Z' WHERE id = 'b0700000-0000-4000-8000-0000000000a1';
SELECT is((SELECT upload_link_sent_at FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a1', NULL)), '2026-12-01T00:00:00Z'::timestamptz, 'the first sent date is kept');
SELECT is((SELECT upload_link FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a2', 'rowTwoTokenAbcdefghijklmnopqrstuvwxyz012345')), 'https://rolka.example/u/asset2', 'a row with no link of its own uses the asset''s');
SELECT ok((SELECT upload_link_sent FROM public.creator_productions WHERE id = 'b0700000-0000-4000-8000-0000000000a2'), 'and that ticks Upload link sent too');
SELECT is((SELECT upload_link FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a3', 'rowThreeTokenAbcdefghijklmnopqrstuvwxyz0123')), NULL, 'with no upload link anywhere the copy still works');
SELECT ok((SELECT NOT upload_link_sent AND upload_link_sent_at IS NULL FROM public.creator_productions WHERE id = 'b0700000-0000-4000-8000-0000000000a3'), 'and Upload link sent stays unticked');
SELECT throws_ok($$SELECT * FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a4', 'rowFourTokenAbcdefghijklmnopqrstuvwxyz01234')$$, '22023', NULL, 'a row with no asset has no brief link');
SELECT is((SELECT token FROM public.asset_brief_link_for_task('b07task2', 'tokenUnusedAbcdefghijklmnopqrstuvwxyz0123456')), 'tokenTwoBAbcdefghijklmnopqrstuvwxyz0123456789', 'the asset''s own link is unchanged by row links');

SET LOCAL role service_role;
SELECT is(public.public_asset_brief_get(public.public_link_hash('rowOneTokenAbcdefghijklmnopqrstuvwxyz012345'))->>'upload_link', 'https://rolka.example/u/row1', 'the row''s brief link shows the row''s upload link');
SELECT is(public.public_asset_brief_get(public.public_link_hash('rowOneTokenAbcdefghijklmnopqrstuvwxyz012345'), false)->>'title', 'B07 December Asset 2', 'with the asset''s brief');
SELECT is(public.public_asset_brief_get(public.public_link_hash('rowTwoTokenAbcdefghijklmnopqrstuvwxyz012345'), false)->>'upload_link', 'https://rolka.example/u/asset2', 'a row link falls back to the asset''s upload link');
SELECT is(public.public_asset_brief_get(public.public_link_hash('tokenTwoBAbcdefghijklmnopqrstuvwxyz0123456789'), false)->>'upload_link', 'https://rolka.example/u/asset2', 'the asset''s own link shows the asset''s upload link');
SELECT ok((public.public_asset_brief_get(public.public_link_hash('rowThreeTokenAbcdefghijklmnopqrstuvwxyz0123'), false) -> 'upload_link') = 'null'::jsonb, 'a brief link with no upload link returns none');
RESET role;
SELECT ok((SELECT brief_opened_at IS NOT NULL FROM public.creator_productions WHERE id = 'b0700000-0000-4000-8000-0000000000a1'), 'opening a row''s brief link records the first open on the row');
SELECT ok((SELECT brief_opened_at IS NULL FROM public.creator_productions WHERE id = 'b0700000-0000-4000-8000-0000000000a2'), 'a refresh does not record an open');
UPDATE public.creator_productions SET brief_opened_at = '2026-12-02T00:00:00Z' WHERE id = 'b0700000-0000-4000-8000-0000000000a1';
SET LOCAL role service_role;
SELECT lives_ok($$SELECT public.public_asset_brief_get(public.public_link_hash('rowOneTokenAbcdefghijklmnopqrstuvwxyz012345'))$$, 'a later open');
RESET role;
SELECT is((SELECT brief_opened_at FROM public.creator_productions WHERE id = 'b0700000-0000-4000-8000-0000000000a1'), '2026-12-02T00:00:00Z'::timestamptz, 'keeps the first open time');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'b0700000-0000-4000-8000-000000000002', true);
UPDATE public.creator_productions SET clickup_task_id = 'b07task3' WHERE id = 'b0700000-0000-4000-8000-0000000000a1';
SELECT isnt((SELECT token FROM public.creator_production_brief_link('b0700000-0000-4000-8000-0000000000a1', 'rowOneMovedAbcdefghijklmnopqrstuvwxyz01234')), 'rowOneTokenAbcdefghijklmnopqrstuvwxyz012345', 'a row moved to another asset gets a new link');
SET LOCAL role service_role;
SELECT is(public.public_asset_brief_get(public.public_link_hash('rowOneTokenAbcdefghijklmnopqrstuvwxyz012345'))->>'status', 'revoked', 'and its old link stops');

SELECT * FROM finish();
ROLLBACK;
