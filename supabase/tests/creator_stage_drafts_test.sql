-- US-052: creator stage drafts. Which stages a tracking row has reached, the merge data, the
-- Gusto flag at Contracted, the starting templates, and who can see what.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(22);

INSERT INTO auth.users (id, email) VALUES
  ('b5200000-0000-4000-8000-000000000001', 'sd-employee@example.test'),
  ('b5200000-0000-4000-8000-000000000002', 'sd-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('b5200000-0000-4000-8000-000000000001', 'employee'),
  ('b5200000-0000-4000-8000-000000000002', 'client');
INSERT INTO public.clients (slug, name, status, origin) VALUES ('sd-alpha', 'SD Alpha', 'active', 'manual');
INSERT INTO public.creator_client_contacts (client_slug, contact_name, contact_email) VALUES ('sd-alpha', 'Pat', 'pat@example.test');

INSERT INTO public.creator_productions (id, month, client_slug, asset_name, creator_name, creator_email, product, product_tracking, footage_due, contract_link)
VALUES
  ('b5200000-0000-4000-8000-0000000000a1', '2027-01', 'sd-alpha', 'Asset A', 'Ann Lee', 'ann@example.test', NULL, NULL, NULL, 'https://signwell.example.test/a'),
  ('b5200000-0000-4000-8000-0000000000a2', '2027-01', 'sd-alpha', 'Asset B', 'Bo Kim', 'bo@example.test', 'Serum', '1Z999', '2027-01-20', NULL),
  ('b5200000-0000-4000-8000-0000000000a3', '2027-01', 'sd-alpha', 'Asset C', 'Cy Ng', NULL, NULL, NULL, NULL, NULL);

CREATE TEMP TABLE sd_stages AS SELECT * FROM public.creator_stages_reached('2027-01-17');
SELECT is((SELECT count(*) FROM sd_stages WHERE production_id = 'b5200000-0000-4000-8000-0000000000a1' AND stage_key = 'approved'), 1::bigint, 'a row with an email has reached approved');
SELECT is((SELECT count(*) FROM sd_stages WHERE production_id = 'b5200000-0000-4000-8000-0000000000a3'), 0::bigint, 'a row with no creator email makes no creator drafts');
SELECT is((SELECT count(*) FROM sd_stages WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key = 'tracking'), 1::bigint, 'a tracking number reaches tracking');
SELECT is((SELECT count(*) FROM sd_stages WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key = 'footage_3d'), 1::bigint, 'footage due in 3 days reaches the 3 day reminder');
SELECT is((SELECT count(*) FROM sd_stages WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key IN ('footage_1d', 'footage_today')), 0::bigint, 'and not the later ones yet');
SELECT is((SELECT count(*) FROM sd_stages WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key = 'product_request'), 0::bigint, 'no product request before Contracted');

UPDATE public.creator_productions SET contract_stage = 'Contracted' WHERE id = 'b5200000-0000-4000-8000-0000000000a2';
SELECT is((SELECT gusto_status FROM public.creator_productions WHERE id = 'b5200000-0000-4000-8000-0000000000a2'), 'Need to send to Gusto', 'Contracted flags a new creator for Gusto');
SELECT is((SELECT count(*) FROM public.creator_stages_reached('2027-01-17') WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key = 'product_request'), 1::bigint, 'Contracted with a product reaches the product request');
UPDATE public.creator_productions SET contract_stage = 'Contracted' WHERE id = 'b5200000-0000-4000-8000-0000000000a1';
SELECT is((SELECT gusto_status FROM public.creator_productions WHERE id = 'b5200000-0000-4000-8000-0000000000a1'), 'Need to send to Gusto', 'a second new creator is flagged too');
SELECT is((SELECT count(*) FROM public.creator_stages_reached('2027-01-17') WHERE production_id = 'b5200000-0000-4000-8000-0000000000a1' AND stage_key = 'product_request'), 0::bigint, 'no product, no product request');

INSERT INTO public.creator_productions (id, month, client_slug, creator_name, creator_email, creator_id)
SELECT 'b5200000-0000-4000-8000-0000000000a4', '2027-02', 'sd-alpha', 'Ann Lee', 'ann@example.test', NULL;
UPDATE public.creator_productions SET contract_stage = 'Contracted' WHERE id = 'b5200000-0000-4000-8000-0000000000a4';
SELECT is((SELECT gusto_status FROM public.creator_productions WHERE id = 'b5200000-0000-4000-8000-0000000000a4'), NULL, 'a creator already flagged on another row is not flagged again');

UPDATE public.creator_productions SET gusto_status = 'In Gusto' WHERE id = 'b5200000-0000-4000-8000-0000000000a1';
INSERT INTO public.creator_productions (id, month, client_slug, creator_name, creator_email) VALUES ('b5200000-0000-4000-8000-0000000000a5', '2027-03', 'sd-alpha', 'Ann Lee', 'ANN@example.test');
UPDATE public.creator_productions SET contract_stage = 'Contracted' WHERE id = 'b5200000-0000-4000-8000-0000000000a5';
SELECT is((SELECT gusto_status FROM public.creator_productions WHERE id = 'b5200000-0000-4000-8000-0000000000a5'), NULL, 'a returning creator already in Gusto is not flagged');

SELECT is((SELECT count(*) FROM public.creator_stages_reached('2027-01-20') WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key IN ('footage_3d', 'footage_1d', 'footage_today')), 3::bigint, 'on the due date all three reminders are reached');
UPDATE public.creator_productions SET reminder_3d = true, footage_received = NULL WHERE id = 'b5200000-0000-4000-8000-0000000000a2';
SELECT is((SELECT count(*) FROM public.creator_stages_reached('2027-01-20') WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key = 'footage_3d'), 0::bigint, 'a reminder Ellie already ticked makes no draft');
UPDATE public.creator_productions SET footage_received = '2027-01-19' WHERE id = 'b5200000-0000-4000-8000-0000000000a2';
SELECT is((SELECT count(*) FROM public.creator_stages_reached('2027-01-20') WHERE production_id = 'b5200000-0000-4000-8000-0000000000a2' AND stage_key LIKE 'footage%'), 0::bigint, 'received footage stops the reminders');

SELECT is((SELECT contact_email FROM public.creator_draft_context(ARRAY['b5200000-0000-4000-8000-0000000000a2']::uuid[])), 'pat@example.test', 'the context carries the client contact');
SELECT is((SELECT client_name FROM public.creator_draft_context(ARRAY['b5200000-0000-4000-8000-0000000000a2']::uuid[])), 'SD Alpha', 'and the client name');
SELECT is((SELECT count(*) FROM public.email_templates WHERE stage_key IS NOT NULL), 7::bigint, 'the seven creator templates are there');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok($$SELECT * FROM public.creator_stages_reached('2027-01-17')$$, '42501', NULL, 'staff cannot call the stage function directly');
SELECT lives_ok($$SELECT count(*) FROM public.creator_draft_events$$, 'staff can read the draft log');
SET LOCAL request.jwt.claims = '{"sub":"b5200000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT is((SELECT count(*) FROM public.creator_client_contacts), 0::bigint, 'a client login reads no client contacts');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT * FROM public.creator_draft_context(ARRAY[]::uuid[])$$, '42501', NULL, 'anon cannot call the context function');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
