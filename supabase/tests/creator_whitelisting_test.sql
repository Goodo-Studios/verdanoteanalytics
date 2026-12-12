-- US-003: whitelisted creators (creator_whitelisting). Staff only; the import key keeps a second
-- import from adding rows.
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up):
--   builder, employee   staff
--   client A            linked to ad account act_t03_a, which belongs to client t03-alpha
--   client B            member of client t03-alpha

BEGIN;
SELECT plan(16);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('7c030000-0000-4000-8000-000000000001', 't03-builder@example.test'),
  ('7c030000-0000-4000-8000-000000000002', 't03-employee@example.test'),
  ('7c030000-0000-4000-8000-000000000003', 't03-client-a@example.test'),
  ('7c030000-0000-4000-8000-000000000004', 't03-client-b@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('7c030000-0000-4000-8000-000000000001', 'builder'),
  ('7c030000-0000-4000-8000-000000000002', 'employee'),
  ('7c030000-0000-4000-8000-000000000003', 'client'),
  ('7c030000-0000-4000-8000-000000000004', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_t03_a', 'T03 Alpha');
INSERT INTO public.user_accounts (user_id, account_id) VALUES ('7c030000-0000-4000-8000-000000000003', 'act_t03_a');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('t03-alpha', 'T03 Alpha', 'active', 'manual', true, false);
INSERT INTO public.client_ad_accounts (account_id, client_slug) VALUES ('act_t03_a', 't03-alpha');
INSERT INTO public.client_members (user_id, client_slug) VALUES ('7c030000-0000-4000-8000-000000000004', 't03-alpha');
INSERT INTO public.creator_whitelisting (id, client_slug, creator_name, ad_code, whitelist_start, whitelist_end, follow_up_on, payment_terms, import_key) VALUES
  ('7c030000-0000-4000-8000-0000000000f1', 't03-alpha', 'T03 Creator', 'adcode-t03', current_date - 23, current_date + 7, current_date - 1, '$150/month', 'whitelisted-creators|t03-alpha|t03-creator@example.test|adcode-t03');

-- ---------------------------------------------------------------- client wall
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c030000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.creator_whitelisting), 0, 'client A reads no whitelisting rows, not even its own client''s');
SELECT throws_ok($$INSERT INTO public.creator_whitelisting (client_slug, creator_name) VALUES ('t03-alpha', 'Sneaky')$$, '42501', NULL, 'client A cannot add a whitelisting row');
UPDATE public.creator_whitelisting SET payment = 'Paid';
DELETE FROM public.creator_whitelisting;

SELECT set_config('request.jwt.claim.sub', '7c030000-0000-4000-8000-000000000004', true);
SELECT is((SELECT count(*)::int FROM public.creator_whitelisting), 0, 'client B (member of the client) reads no whitelisting rows');

SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.creator_whitelisting$$, '42501', NULL, 'a signed-out visitor cannot read whitelisting rows');

-- ---------------------------------------------------------------- staff
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c030000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.creator_whitelisting), 1, 'employee reads the row, and the client''s update and delete changed nothing');
SELECT is((SELECT payment FROM public.creator_whitelisting WHERE id = '7c030000-0000-4000-8000-0000000000f1'), NULL, 'the client''s update did not land');
SELECT lives_ok($$UPDATE public.creator_whitelisting SET payment = 'Approved', gusto_status = 'Sent to tottax', contract_stage = 'Contracted', renewal_notes = 'Renewal confirmed' WHERE id = '7c030000-0000-4000-8000-0000000000f1'$$, 'employee edits cells inline');
SELECT is((SELECT updated_by::text FROM public.creator_whitelisting WHERE id = '7c030000-0000-4000-8000-0000000000f1'), '7c030000-0000-4000-8000-000000000002', 'the edit records who made it');
SELECT is((SELECT payment_terms FROM public.creator_whitelisting WHERE id = '7c030000-0000-4000-8000-0000000000f1'), '$150/month', 'payment terms stay as typed');
SELECT throws_ok($$UPDATE public.creator_whitelisting SET payment = 'Sent' WHERE id = '7c030000-0000-4000-8000-0000000000f1'$$, '23514', NULL, 'a payment value outside the list is refused');
SELECT throws_ok($$UPDATE public.creator_whitelisting SET contract_stage = 'Maybe' WHERE id = '7c030000-0000-4000-8000-0000000000f1'$$, '23514', NULL, 'a contract stage outside the list is refused');

-- ---------------------------------------------------------------- import runs twice, adds nothing
SELECT lives_ok($$INSERT INTO public.creator_whitelisting (client_slug, creator_name, ad_code, import_key) VALUES ('t03-alpha', 'T03 Creator', 'adcode-t03', 'whitelisted-creators|t03-alpha|t03-creator@example.test|adcode-t03') ON CONFLICT (import_key) DO NOTHING$$, 'a second import of the same sheet row runs');
SELECT is((SELECT count(*)::int FROM public.creator_whitelisting), 1, 'and adds nothing');
SELECT is((SELECT renewal_notes FROM public.creator_whitelisting WHERE id = '7c030000-0000-4000-8000-0000000000f1'), 'Renewal confirmed', 'and keeps the edits made in Verdanote');

SELECT set_config('request.jwt.claim.sub', '7c030000-0000-4000-8000-000000000001', true);
SELECT lives_ok($$INSERT INTO public.creator_whitelisting (id, client_slug, creator_name) VALUES ('7c030000-0000-4000-8000-0000000000f2', 't03-alpha', 'Hand Added')$$, 'builder adds a row by hand (no import key)');
SELECT lives_ok($$DELETE FROM public.creator_whitelisting WHERE id = '7c030000-0000-4000-8000-0000000000f2'$$, 'builder deletes a row');

SELECT * FROM finish();
ROLLBACK;
