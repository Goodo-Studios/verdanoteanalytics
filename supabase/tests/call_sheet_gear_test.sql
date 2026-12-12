-- US-016: the gear checklist (migration 20261221095001). Staff (Ricky and every builder or employee)
-- read, add, edit, pack and remove gear and mark the list reviewed; a drafted item arrives
-- unpacked; a person's change to a drafted item marks it edited; the review records who; the shared
-- sheet reads the list and the reviewer's first name through public_call_sheet_gear only; the
-- daily job is scheduled.
--
-- Run with the local stack (requires Docker):  supabase test db
-- Everything is made up.

BEGIN;
SELECT plan(18);

INSERT INTO auth.users (id, email) VALUES
  ('c9200000-0000-4000-8000-000000000002', 'c92-ricky@example.test'),
  ('c9200000-0000-4000-8000-000000000003', 'c92-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c9200000-0000-4000-8000-000000000002', 'employee'),
  ('c9200000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.app_users (auth_user_id, name, email) VALUES ('c9200000-0000-4000-8000-000000000002', 'C92Ricky Camera', 'c92-ricky@example.test');
INSERT INTO public.clients (slug, name, status, origin, does_production) VALUES ('c92-alpha', 'C92 Alpha', 'active', 'manual', true);
INSERT INTO public.shoots (id, client_slug, shoot_date) VALUES ('c9200000-0000-4000-8000-0000000000e1', 'c92-alpha', current_date + 2);
INSERT INTO public.call_sheets (id, token, shoot_id) VALUES
  ('c9200000-0000-4000-8000-0000000000f1', 'c92SheetToken0000000000000000000000000000000001', 'c9200000-0000-4000-8000-0000000000e1');
INSERT INTO public.call_sheet_gear (id, call_sheet_id, item, quantity, category, origin, position) VALUES
  ('c9200000-0000-4000-8000-0000000000d1', 'c9200000-0000-4000-8000-0000000000f1', 'Slider', 1, 'support', 'ai', 0),
  ('c9200000-0000-4000-8000-0000000000d2', 'c9200000-0000-4000-8000-0000000000f1', 'Camera batteries (charged)', 7, 'power', 'ai', 1);

SELECT throws_ok($$INSERT INTO public.call_sheet_gear (call_sheet_id, item, origin, packed) VALUES ('c9200000-0000-4000-8000-0000000000f1', 'x', 'ai', true)$$, '22023', NULL, 'a drafted gear item cannot arrive packed');
SELECT ok(NOT has_table_privilege('anon', 'public.call_sheet_gear', 'SELECT'), 'anon cannot read gear');
SELECT ok(NOT has_function_privilege('authenticated', 'public.public_call_sheet_gear(text)', 'EXECUTE'), 'a signed-in user cannot call the public gear read');
SELECT is((SELECT count(*)::int FROM cron.job WHERE jobname = 'generate-gear-lists-daily' AND schedule = '0 14 * * *'), 1, 'the daily draft job is scheduled');
SELECT ok((SELECT command FROM cron.job WHERE jobname = 'generate-gear-lists-daily') LIKE '%"auto":true%', 'the job only asks for the automatic run');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'c9200000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.call_sheet_gear), 0, 'a client reads no gear');
SELECT throws_ok($$INSERT INTO public.call_sheet_gear_reviews (call_sheet_id) VALUES ('c9200000-0000-4000-8000-0000000000f1')$$, '42501', NULL, 'a client cannot mark the list reviewed');

SELECT set_config('request.jwt.claim.sub', 'c9200000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$UPDATE public.call_sheet_gear SET packed = true WHERE id = 'c9200000-0000-4000-8000-0000000000d1'$$, 'Ricky packs an item');
SELECT is((SELECT edited FROM public.call_sheet_gear WHERE id = 'c9200000-0000-4000-8000-0000000000d1'), false, 'packing alone does not mark a drafted item edited');
SELECT lives_ok($$UPDATE public.call_sheet_gear SET quantity = 8 WHERE id = 'c9200000-0000-4000-8000-0000000000d2'$$, 'Ricky changes the battery count');
SELECT is((SELECT edited FROM public.call_sheet_gear WHERE id = 'c9200000-0000-4000-8000-0000000000d2'), true, 'a changed drafted item is edited');
SELECT lives_ok($$INSERT INTO public.call_sheet_gear (call_sheet_id, item, position) VALUES ('c9200000-0000-4000-8000-0000000000f1', '85mm lens', 2)$$, 'Ricky adds an item');
SELECT lives_ok($$DELETE FROM public.call_sheet_gear WHERE item = '85mm lens'$$, 'Ricky removes an item');
SELECT lives_ok($$INSERT INTO public.call_sheet_gear_reviews (call_sheet_id, reviewed_by) VALUES ('c9200000-0000-4000-8000-0000000000f1', 'c9200000-0000-4000-8000-000000000003')$$, 'Ricky marks the list reviewed');
SELECT is((SELECT reviewed_by FROM public.call_sheet_gear_reviews WHERE call_sheet_id = 'c9200000-0000-4000-8000-0000000000f1'), 'c9200000-0000-4000-8000-000000000002'::uuid, 'the review records the signed-in person, whatever was sent');

RESET role;
SELECT is(public.public_call_sheet_gear(public.public_link_hash('c92SheetToken0000000000000000000000000000000001')) ->> 'reviewed_by', 'C92Ricky', 'the shared sheet says who reviewed it (first name)');
SELECT is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(public.public_call_sheet_gear(public.public_link_hash('c92SheetToken0000000000000000000000000000000001')) #> '{gear,0}') k),
  ARRAY['category', 'id', 'item', 'packed', 'quantity'], 'gear items carry only these keys');
UPDATE public.call_sheets SET revoked = true WHERE id = 'c9200000-0000-4000-8000-0000000000f1';
SELECT is(public.public_call_sheet_gear(public.public_link_hash('c92SheetToken0000000000000000000000000000000001')) ->> 'status', 'revoked', 'a revoked sheet reads nothing');

SELECT * FROM finish();
ROLLBACK;
