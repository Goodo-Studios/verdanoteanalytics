-- Contractor invoices (migration 20261212052932). Run with the local stack: supabase test db.
-- Everything is made up. now() does not move inside a transaction, so the tests set a draft's
-- created_at back by hand when the three second minimum fill time should have passed.

BEGIN;
SELECT plan(46);

INSERT INTO auth.users (id, email) VALUES
  ('c1e00000-0000-4000-8000-000000000001', 'inv-client@example.test'),
  ('c1e00000-0000-4000-8000-000000000002', 'inv-employee@example.test'),
  ('c1e00000-0000-4000-8000-000000000003', 'inv-builder@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c1e00000-0000-4000-8000-000000000001', 'client'),
  ('c1e00000-0000-4000-8000-000000000002', 'employee'),
  ('c1e00000-0000-4000-8000-000000000003', 'builder');

-- begin and files
CREATE TEMP TABLE ids AS SELECT public.contractor_invoice_begin('inv-ip-a') AS d;
GRANT SELECT ON ids TO PUBLIC;
SELECT isnt((SELECT d FROM ids), NULL, 'begin makes an invoice draft');
SELECT is((public.contractor_invoice_reserve_file((SELECT d FROM ids), 1000, 'application/pdf')) ->> 'status', 'ok', 'a PDF invoice can be uploaded');
SELECT is((public.contractor_invoice_reserve_file((SELECT d FROM ids), 1000, 'image/jpeg')) ->> 'bucket', 'contractor-invoices', 'files go to the private invoice bucket');
SELECT is((public.contractor_invoice_reserve_file((SELECT d FROM ids), 1000, 'video/mp4')) ->> 'status', 'bad_type', 'a video is refused');
SELECT is((public.contractor_invoice_reserve_file((SELECT d FROM ids), 30000000, 'application/pdf')) ->> 'status', 'too_large', 'a file over 20 MB is refused');
SELECT is((public.contractor_invoice_reserve_file(gen_random_uuid(), 1000, 'application/pdf')) ->> 'status', 'not_found', 'an unknown draft is refused');
SELECT is((SELECT public FROM storage.buckets WHERE id = 'contractor-invoices'), false, 'the invoice bucket is private');

CREATE TEMP TABLE p AS SELECT jsonb_build_object(
  'legal_name', ' Casey Contractor ', 'role', 'Creator (UGC)', 'tax_status', 'SSN-TEST-SECRET',
  'state_or_country', 'CO', 'contract_month', 'November', 'expense_category', 'Creators',
  'amount_due', '$1,250.50', 'payment_terms', 'Net 30', 'work_date', '2026-11-03', 'client_name', 'Example Client',
  'hours', '4', 'reimbursement_needed', 'No', 'invoice_due_date', '2026-12-03', 'invoice_number', '12') AS good;
GRANT SELECT ON p TO PUBLIC;

SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good FROM p), NULL, NULL), 'too_fast', 'a submit within three seconds is dropped');
UPDATE public.contractor_invoice_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT d FROM ids);

-- validation
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good - 'legal_name' FROM p), NULL, NULL), 'invalid:legal_name', 'a legal name is required');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good - 'tax_status' FROM p), NULL, NULL), 'invalid:tax_status', 'the SSN or legal entity answer is required');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good || '{"contract_month":"Smarch"}'::jsonb FROM p), NULL, NULL), 'invalid:contract_month', 'the contract month must be a month');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good || '{"amount_due":"about 300"}'::jsonb FROM p), NULL, NULL), 'invalid:amount_due', 'the amount must be a number');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good || '{"amount_due":"0"}'::jsonb FROM p), NULL, NULL), 'invalid:amount_due', 'the amount must be above zero');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good || '{"invoice_due_date":"soon"}'::jsonb FROM p), NULL, NULL), 'invalid:invoice_due_date', 'the due date must be a date');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good - 'invoice_number' FROM p), NULL, NULL), 'invalid:invoice_number', 'an invoice number is required');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good || '{"reimbursement_needed":"Yes","reimbursement_amount":"40"}'::jsonb FROM p), NULL, NULL), 'invalid:receipt', 'a reimbursement needs a receipt');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good || '{"reimbursement_needed":"Yes"}'::jsonb FROM p), NULL, 'invoices/x/receipt.pdf'), 'invalid:reimbursement_amount', 'a reimbursement needs an amount');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good FROM p), 'invoices/someone-else/a.pdf', NULL), 'invalid:files', 'a file outside the draft folder is refused');
SELECT is((SELECT count(*)::int FROM public.contractor_invoices), 0, 'refused submits wrote nothing');

-- a good submit
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good FROM p), 'invoices/' || (SELECT d FROM ids) || '/invoice/a.pdf', NULL), 'ok', 'a good invoice is accepted');
SELECT is((SELECT legal_name || '|' || amount_due::text || '|' || status || '|' || source FROM public.contractor_invoices WHERE id = (SELECT d FROM ids)),
  'Casey Contractor|1250.50|submitted|form', 'name trimmed, amount parsed, status submitted');
SELECT is((SELECT tax_status FROM public.contractor_invoice_private WHERE invoice_id = (SELECT d FROM ids)), 'SSN-TEST-SECRET', 'the tax answer is kept in the private table');
SELECT is((SELECT count(*)::int FROM public.contractor_invoices WHERE id = (SELECT d FROM ids) AND to_jsonb(contractor_invoices)::text LIKE '%SSN-TEST-SECRET%'), 0, 'the tax answer is not on the invoice row');
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids), 'inv-ip-a', (SELECT good FROM p), NULL, NULL), 'used', 'the same draft cannot submit twice');

-- the same contractor sends invoice number 12 again (written "#12")
CREATE TEMP TABLE ids2 AS SELECT public.contractor_invoice_begin('inv-ip-b') AS d;
GRANT SELECT ON ids2 TO PUBLIC;
UPDATE public.contractor_invoice_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT d FROM ids2);
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids2), 'inv-ip-b', (SELECT good || '{"legal_name":"casey  contractor","invoice_number":"#12"}'::jsonb FROM p), NULL, NULL), 'ok', 'a repeated invoice number is accepted, never rejected');
-- another contractor using number 12 is not a repeat
CREATE TEMP TABLE ids3 AS SELECT public.contractor_invoice_begin('inv-ip-c') AS d;
GRANT SELECT ON ids3 TO PUBLIC;
UPDATE public.contractor_invoice_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT d FROM ids3);
SELECT is(public.contractor_invoice_submit((SELECT d FROM ids3), 'inv-ip-c', (SELECT good || '{"legal_name":"Other Person"}'::jsonb FROM p), NULL, NULL), 'ok', 'another contractor submits number 12');

-- history import
CREATE TEMP TABLE hist AS SELECT jsonb_build_array(
  jsonb_build_object('source_key', 'sheet:a', 'legal_name', 'Hist One', 'status', 'paid', 'submitted_at', '2026-03-08T19:00:00Z',
    'amount_due', 175, 'tax_status', 'HIST-SECRET', 'invoice_links', jsonb_build_array('https://drive.google.com/open?id=abc'), 'invoice_number', '7'),
  jsonb_build_object('source_key', 'sheet:b', 'legal_name', 'Hist One', 'status', 'rejected', 'submitted_at', '2026-03-09T19:00:00Z',
    'amount_due', null, 'amount_due_text', 'March 26 - April 13 | $1815', 'invoice_number', '7')) AS rows;
GRANT SELECT ON hist TO PUBLIC;
SELECT is(public.import_contractor_invoices((SELECT rows FROM hist)), '{"inserted": 2, "skipped": 0}'::jsonb, 'the import writes new rows');
SELECT is(public.import_contractor_invoices((SELECT rows FROM hist)), '{"inserted": 0, "skipped": 2}'::jsonb, 'running the import again adds nothing');
SELECT is((SELECT status || '|' || submitted_at::date::text || '|' || invoice_links[1] FROM public.contractor_invoices WHERE source_key = 'sheet:a'),
  'paid|2026-03-08|https://drive.google.com/open?id=abc', 'status, original timestamp and Drive link are kept');
SELECT is((SELECT count(*)::int FROM public.contractor_invoice_status_events e JOIN public.contractor_invoices i ON i.id = e.invoice_id WHERE i.source = 'sheet'), 2, 'each imported row records its starting status');

-- the wall: anon
SET LOCAL role anon;
SELECT throws_ok($$SELECT * FROM public.contractor_invoices$$, '42501', NULL, 'anon cannot read invoices');
SELECT throws_ok($$SELECT * FROM public.contractor_invoice_list$$, '42501', NULL, 'anon cannot read the invoice list');
SELECT throws_ok($$SELECT * FROM public.contractor_invoice_private$$, '42501', NULL, 'anon cannot read tax answers');
SELECT throws_ok($$SELECT public.contractor_invoice_submit(gen_random_uuid(), 'x', '{}'::jsonb, NULL, NULL)$$, '42501', NULL, 'anon cannot submit through the database');

-- a client login
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'c1e00000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.contractor_invoice_list), 0, 'a client reads no invoices');
SELECT is((SELECT count(*)::int FROM public.contractor_invoice_private), 0, 'a client reads no tax answers');
SELECT throws_ok($$SELECT public.set_contractor_invoice_status((SELECT d FROM ids), 'paid')$$, '42501', NULL, 'a client cannot change a status');

-- staff
SELECT set_config('request.jwt.claim.sub', 'c1e00000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.contractor_invoice_list), 5, 'staff read every invoice');
SELECT is((SELECT count(*)::int FROM public.contractor_invoice_list WHERE source = 'form' AND repeated_invoice_number AND lower(legal_name) LIKE 'casey%'), 2, 'number 12 is flagged on both of that contractor''s rows');
SELECT is((SELECT repeated_invoice_number FROM public.contractor_invoice_list WHERE legal_name = 'Other Person'), false, 'another contractor''s number 12 is not flagged');
SELECT is((SELECT bool_and(repeated_invoice_number) FROM public.contractor_invoice_list WHERE source = 'sheet'), true, 'a repeat in the history is flagged too');
SELECT is((SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'contractor_invoice_list' AND column_name IN ('tax_status', 'submitter_ip_hash')), 0, 'the list has no tax answer and no address hash');
SELECT is((SELECT tax_status FROM public.contractor_invoice_private WHERE invoice_id = (SELECT d FROM ids)), 'SSN-TEST-SECRET', 'staff read the tax answer on the detail view');
SELECT is(public.set_contractor_invoice_status((SELECT d FROM ids), 'ready_to_pay', 'checked'), 'ready_to_pay', 'staff change the status');
SELECT is((SELECT from_status || '>' || to_status || '|' || changed_by::text FROM public.contractor_invoice_status_events WHERE invoice_id = (SELECT d FROM ids) AND from_status IS NOT NULL),
  'submitted>ready_to_pay|c1e00000-0000-4000-8000-000000000002', 'the change records who');
SELECT throws_ok($$UPDATE public.contractor_invoices SET status = 'paid'$$, '42501', NULL, 'a status cannot be changed without the record');

SELECT * FROM finish();
ROLLBACK;
