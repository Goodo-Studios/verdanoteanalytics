-- US-051: prop purchases are logged once.
--
-- Staff (builder, employee) read and write prop_purchases and the private prop-receipts bucket.
-- A client login and anon reach neither. The matched-to-Mercury date follows the flag.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(14);

INSERT INTO auth.users (id, email) VALUES
  ('b5100000-0000-4000-8000-000000000001', 'pp-builder@example.test'),
  ('b5100000-0000-4000-8000-000000000002', 'pp-employee@example.test'),
  ('b5100000-0000-4000-8000-000000000003', 'pp-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('b5100000-0000-4000-8000-000000000001', 'builder'),
  ('b5100000-0000-4000-8000-000000000002', 'employee'),
  ('b5100000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.clients (slug, name, status, origin) VALUES ('pp-alpha', 'PP Alpha', 'active', 'manual');

-- ---------------------------------------------------------------- structure
SELECT is((SELECT public FROM storage.buckets WHERE id = 'prop-receipts'), false, 'the receipts bucket is private');
SELECT has_table('public', 'prop_purchases', 'the table exists');

-- ---------------------------------------------------------------- as an employee
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b5100000-0000-4000-8000-000000000002","role":"authenticated"}';

INSERT INTO public.prop_purchases (id, item, cost, vendor, purchased_on, client_slug, receipt_path)
VALUES ('b5100000-0000-4000-8000-0000000000a1', 'Ceramic mug', 12.50, 'Target', '2026-12-10', 'pp-alpha', '2026/a1.pdf');
SELECT is((SELECT count(*) FROM public.prop_purchases), 1::bigint, 'an employee logs and reads a purchase');
SELECT is((SELECT created_by FROM public.prop_purchases), 'b5100000-0000-4000-8000-000000000002'::uuid, 'the purchase records who logged it');
SELECT is((SELECT mercury_matched FROM public.prop_purchases), false, 'a purchase starts unmatched');
SELECT is((SELECT mercury_matched_at FROM public.prop_purchases), NULL::timestamptz, 'with no matched date');

UPDATE public.prop_purchases SET mercury_matched = true WHERE id = 'b5100000-0000-4000-8000-0000000000a1';
SELECT isnt((SELECT mercury_matched_at FROM public.prop_purchases), NULL::timestamptz, 'ticking the flag records when');
UPDATE public.prop_purchases SET mercury_matched = false WHERE id = 'b5100000-0000-4000-8000-0000000000a1';
SELECT is((SELECT mercury_matched_at FROM public.prop_purchases), NULL::timestamptz, 'clearing the flag clears the date');

SELECT throws_ok($$INSERT INTO public.prop_purchases (item, cost) VALUES ('Bad', -1)$$, '23514', NULL, 'a negative cost is refused');
SELECT throws_ok($$INSERT INTO public.prop_purchases (item, cost) VALUES ('   ', 1)$$, '23514', NULL, 'a blank item is refused');

-- ---------------------------------------------------------------- as a client login
SET LOCAL request.jwt.claims = '{"sub":"b5100000-0000-4000-8000-000000000003","role":"authenticated"}';
SELECT is((SELECT count(*) FROM public.prop_purchases), 0::bigint, 'a client login reads no purchase');
SELECT throws_ok($$INSERT INTO public.prop_purchases (item, cost) VALUES ('Sneaky', 1)$$, '42501', NULL, 'a client login cannot log one');

-- ---------------------------------------------------------------- as anon
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT count(*) FROM public.prop_purchases$$, '42501', NULL, 'anon cannot read the table');
RESET ROLE;

-- ---------------------------------------------------------------- the receipts bucket
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b5100000-0000-4000-8000-000000000003","role":"authenticated"}';
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('prop-receipts', '2026/client.pdf')$$, '42501', NULL, 'a client login cannot upload a receipt');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
