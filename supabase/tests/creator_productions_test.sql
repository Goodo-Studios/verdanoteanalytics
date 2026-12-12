-- US-001: the creator tracking table (creator_productions) and the row that starts itself when a
-- creator assignment reaches client_approved.
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up):
--   builder, employee   staff
--   client A            linked to ad account act_t01_a, which belongs to client t01-alpha
--   client B            member of client t01-alpha

BEGIN;
SELECT plan(22);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('7c010000-0000-4000-8000-000000000001', 't01-builder@example.test'),
  ('7c010000-0000-4000-8000-000000000002', 't01-employee@example.test'),
  ('7c010000-0000-4000-8000-000000000003', 't01-client-a@example.test'),
  ('7c010000-0000-4000-8000-000000000004', 't01-client-b@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('7c010000-0000-4000-8000-000000000001', 'builder'),
  ('7c010000-0000-4000-8000-000000000002', 'employee'),
  ('7c010000-0000-4000-8000-000000000003', 'client'),
  ('7c010000-0000-4000-8000-000000000004', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_t01_a', 'T01 Alpha');
INSERT INTO public.user_accounts (user_id, account_id) VALUES ('7c010000-0000-4000-8000-000000000003', 'act_t01_a');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('t01-alpha', 'T01 Alpha', 'active', 'manual', true, false);
INSERT INTO public.client_ad_accounts (account_id, client_slug) VALUES ('act_t01_a', 't01-alpha');
INSERT INTO public.client_members (user_id, client_slug) VALUES ('7c010000-0000-4000-8000-000000000004', 't01-alpha');
INSERT INTO public.dashboard_creators (id, name, email, shipping_address) VALUES
  ('7c010000-0000-4000-8000-0000000000c1', 'T01 Creator One', 't01-creator@example.test', '1 Test Way'),
  ('7c010000-0000-4000-8000-0000000000c2', 'T01 Creator Two', NULL, NULL);
INSERT INTO public.creator_assignments (id, creator_id, client_slug, stage, month, brief_name) VALUES
  ('7c010000-0000-4000-8000-0000000000a1', '7c010000-0000-4000-8000-0000000000c1', 't01-alpha', 'shortlisted', '2026-12', 'December Asset 1'),
  ('7c010000-0000-4000-8000-0000000000a2', '7c010000-0000-4000-8000-0000000000c2', 't01-alpha', 'sourced', NULL, NULL);
INSERT INTO public.creator_productions (id, month, client_slug, asset_name, creator_name, contract_link, footage_due, status) VALUES
  ('7c010000-0000-4000-8000-0000000000f1', '2026-11', 't01-alpha', 'November Asset 1', 'Typed Creator', 'https://contracts.example.test/abc', current_date - 1, 'footage due');

-- ---------------------------------------------------------------- automatic row on client approval
SELECT is((SELECT count(*)::int FROM public.creator_productions WHERE creator_assignment_id IS NOT NULL), 0, 'no tracking row before client approval');
UPDATE public.creator_assignments SET stage = 'client_approved' WHERE id = '7c010000-0000-4000-8000-0000000000a1';
SELECT is((SELECT count(*)::int FROM public.creator_productions WHERE creator_assignment_id = '7c010000-0000-4000-8000-0000000000a1'), 1, 'moving to client_approved starts one tracking row');
SELECT is(
  (SELECT row(month, client_slug, asset_name, creator_id::text, creator_name, creator_email, shipping_address)::text FROM public.creator_productions WHERE creator_assignment_id = '7c010000-0000-4000-8000-0000000000a1'),
  row('2026-12', 't01-alpha', 'December Asset 1', '7c010000-0000-4000-8000-0000000000c1', 'T01 Creator One', 't01-creator@example.test', '1 Test Way')::text,
  'the row is pre-filled with month, client, asset, creator, email and address');
UPDATE public.creator_assignments SET stage = 'contract_sent' WHERE id = '7c010000-0000-4000-8000-0000000000a1';
UPDATE public.creator_assignments SET stage = 'client_approved' WHERE id = '7c010000-0000-4000-8000-0000000000a1';
SELECT is((SELECT count(*)::int FROM public.creator_productions WHERE creator_assignment_id = '7c010000-0000-4000-8000-0000000000a1'), 1, 'approving again does not add a second row');
UPDATE public.creator_assignments SET stage = 'client_approved' WHERE id = '7c010000-0000-4000-8000-0000000000a2';
SELECT is((SELECT month FROM public.creator_productions WHERE creator_assignment_id = '7c010000-0000-4000-8000-0000000000a2'), to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM'), 'an assignment with no month lands in the current month');

-- ---------------------------------------------------------------- client wall
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c010000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.creator_productions), 0, 'client A reads no tracking rows, not even its own client''s');
SELECT throws_ok($$INSERT INTO public.creator_productions (month, client_slug) VALUES ('2026-12', 't01-alpha')$$, '42501', NULL, 'client A cannot add a tracking row');
UPDATE public.creator_productions SET status = 'footage approved';
DELETE FROM public.creator_productions;

SELECT set_config('request.jwt.claim.sub', '7c010000-0000-4000-8000-000000000004', true);
SELECT is((SELECT count(*)::int FROM public.creator_productions), 0, 'client B (member of the client) reads no tracking rows');

SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.creator_productions$$, '42501', NULL, 'a signed-out visitor cannot read tracking rows');

-- ---------------------------------------------------------------- staff
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c010000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.creator_productions), 3, 'employee reads every row, and the client''s update and delete changed nothing');
SELECT is((SELECT status FROM public.creator_productions WHERE id = '7c010000-0000-4000-8000-0000000000f1'), 'footage due', 'the client''s update did not land');
SELECT lives_ok($$UPDATE public.creator_productions SET gusto_status = 'Need to send to Gusto', payment = 'Approved', brief_sent = true, reminder_1d = false WHERE id = '7c010000-0000-4000-8000-0000000000f1'$$, 'employee edits cells inline');
SELECT is((SELECT updated_by::text FROM public.creator_productions WHERE id = '7c010000-0000-4000-8000-0000000000f1'), '7c010000-0000-4000-8000-000000000002', 'the edit records who made it');
SELECT throws_ok($$UPDATE public.creator_productions SET gusto_status = 'Maybe' WHERE id = '7c010000-0000-4000-8000-0000000000f1'$$, '23514', NULL, 'a Gusto status outside the list is refused');
SELECT throws_ok($$UPDATE public.creator_productions SET status = 'done' WHERE id = '7c010000-0000-4000-8000-0000000000f1'$$, '23514', NULL, 'a status outside Ellie''s list is refused');
SELECT throws_ok($$UPDATE public.creator_productions SET payment = 'Sent' WHERE id = '7c010000-0000-4000-8000-0000000000f1'$$, '23514', NULL, 'a payment value outside the list is refused');
SELECT throws_ok($$INSERT INTO public.creator_productions (month, client_slug) VALUES ('2026-13', 't01-alpha')$$, '23514', NULL, 'a month that does not exist is refused');
SELECT is((SELECT contract_link FROM public.creator_productions WHERE id = '7c010000-0000-4000-8000-0000000000f1'), 'https://contracts.example.test/abc', 'the contract link stays as typed');

SELECT set_config('request.jwt.claim.sub', '7c010000-0000-4000-8000-000000000001', true);
SELECT lives_ok($$INSERT INTO public.creator_productions (id, month, client_slug, creator_name, product_stage, contract_stage) VALUES ('7c010000-0000-4000-8000-0000000000f2', '2026-12', 't01-alpha', 'Hand Added', 'DELAY', 'Onboarding')$$, 'builder adds a row by hand');
SELECT lives_ok($$DELETE FROM public.creator_productions WHERE id = '7c010000-0000-4000-8000-0000000000f2'$$, 'builder deletes a row');
SELECT is((SELECT count(*)::int FROM public.creator_productions WHERE id = '7c010000-0000-4000-8000-0000000000f2'), 0, 'the row is gone');

RESET role;
DELETE FROM public.creator_assignments WHERE id = '7c010000-0000-4000-8000-0000000000a2';
SELECT is((SELECT count(*)::int FROM public.creator_productions WHERE creator_name = 'T01 Creator Two'), 1, 'taking a creator off the brand keeps the tracking row');

SELECT * FROM finish();
ROLLBACK;
