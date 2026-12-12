-- US-015: the prop checklist (migration 20261221093001). Staff (Chloe, Mariah and every builder or
-- employee) read, add, edit, check and delete props; a drafted prop arrives with no sourcing and
-- unchecked; a person's change to a drafted prop marks it edited; the shared sheet reads the list
-- through public_call_sheet_props only.
--
-- Run with the local stack (requires Docker):  supabase test db
-- Everything is made up.

BEGIN;
SELECT plan(20);

INSERT INTO auth.users (id, email) VALUES
  ('c9100000-0000-4000-8000-000000000002', 'c91-employee@example.test'),
  ('c9100000-0000-4000-8000-000000000003', 'c91-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c9100000-0000-4000-8000-000000000002', 'employee'),
  ('c9100000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.clients (slug, name, status, origin, does_production) VALUES ('c91-alpha', 'C91 Alpha', 'active', 'manual', true);
INSERT INTO public.shoots (id, client_slug, shoot_date) VALUES ('c9100000-0000-4000-8000-0000000000e1', 'c91-alpha', current_date + 2);
INSERT INTO public.shoot_assets (id, shoot_id, clickup_task_id, client_slug, asset_name) VALUES
  ('c9100000-0000-4000-8000-0000000000a1', 'c9100000-0000-4000-8000-0000000000e1', 'c91task1', 'c91-alpha', 'C91 Asset');
INSERT INTO public.call_sheets (id, token, shoot_id) VALUES
  ('c9100000-0000-4000-8000-0000000000f1', 'c91SheetToken0000000000000000000000000000000001', 'c9100000-0000-4000-8000-0000000000e1');
INSERT INTO public.props (id, name) VALUES ('c9100000-0000-4000-8000-0000000000b1', 'C91 Studio notepad');

-- Drafted by the edge function (service role).
INSERT INTO public.call_sheet_props (id, call_sheet_id, shoot_asset_id, item, quantity, origin, position) VALUES
  ('c9100000-0000-4000-8000-0000000000d1', 'c9100000-0000-4000-8000-0000000000f1', 'c9100000-0000-4000-8000-0000000000a1', 'Notepad', 1, 'ai', 0),
  ('c9100000-0000-4000-8000-0000000000d2', 'c9100000-0000-4000-8000-0000000000f1', NULL, 'Glass of water', 1, 'ai', 1);

SELECT throws_ok($$INSERT INTO public.call_sheet_props (call_sheet_id, item, origin, sourcing) VALUES ('c9100000-0000-4000-8000-0000000000f1', 'x', 'ai', 'buy_in_person')$$, '22023', NULL, 'a drafted prop cannot arrive sourced');
SELECT throws_ok($$INSERT INTO public.call_sheet_props (call_sheet_id, item, origin, have_it) VALUES ('c9100000-0000-4000-8000-0000000000f1', 'x', 'ai', true)$$, '22023', NULL, 'a drafted prop cannot arrive checked');
SELECT throws_ok($$INSERT INTO public.call_sheet_props (call_sheet_id, item, sourcing) VALUES ('c9100000-0000-4000-8000-0000000000f1', 'x', 'teleport')$$, '23514', NULL, 'sourcing is shipped to studio or buy in person');
SELECT ok(NOT has_table_privilege('anon', 'public.call_sheet_props', 'SELECT'), 'anon cannot read props');
SELECT ok(NOT has_function_privilege('authenticated', 'public.public_call_sheet_props(text)', 'EXECUTE'), 'a signed-in user cannot call the public prop read');

-- A client login sees and changes nothing.
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'c9100000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.call_sheet_props), 0, 'a client reads no props');
SELECT throws_ok($$INSERT INTO public.call_sheet_props (call_sheet_id, item) VALUES ('c9100000-0000-4000-8000-0000000000f1', 'client made')$$, '42501', NULL, 'a client cannot add a prop');

-- Staff own the list.
SELECT set_config('request.jwt.claim.sub', 'c9100000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.call_sheet_props), 2, 'staff read the drafted props');
SELECT lives_ok($$UPDATE public.call_sheet_props SET sourcing = 'buy_in_person', have_it = true, prop_id = 'c9100000-0000-4000-8000-0000000000b1' WHERE id = 'c9100000-0000-4000-8000-0000000000d1'$$, 'staff set sourcing, check it and link the Props row');
SELECT is((SELECT edited FROM public.call_sheet_props WHERE id = 'c9100000-0000-4000-8000-0000000000d1'), true, 'a person''s change marks a drafted prop edited');
SELECT is((SELECT updated_by FROM public.call_sheet_props WHERE id = 'c9100000-0000-4000-8000-0000000000d1'), 'c9100000-0000-4000-8000-000000000002'::uuid, 'and records who');
SELECT is((SELECT edited FROM public.call_sheet_props WHERE id = 'c9100000-0000-4000-8000-0000000000d2'), false, 'the untouched drafted prop is not edited');
SELECT throws_ok($$UPDATE public.call_sheet_props SET origin = 'staff' WHERE id = 'c9100000-0000-4000-8000-0000000000d2'$$, '22023', NULL, 'a prop''s origin cannot change');
SELECT lives_ok($$INSERT INTO public.call_sheet_props (call_sheet_id, item, quantity, position) VALUES ('c9100000-0000-4000-8000-0000000000f1', 'Pen', 2, 2)$$, 'staff add a prop');
SELECT is((SELECT origin FROM public.call_sheet_props WHERE item = 'Pen'), 'staff', 'a prop staff add is theirs');
SELECT lives_ok($$DELETE FROM public.call_sheet_props WHERE item = 'Pen'$$, 'staff delete a prop');

-- The shared sheet's read-only list.
RESET role;
SELECT is(public.public_call_sheet_props(public.public_link_hash('c91SheetToken0000000000000000000000000000000001')) #>> '{props,0,sourcing}', 'buy_in_person', 'the shared sheet shows the sourcing a person set');
SELECT is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(public.public_call_sheet_props(public.public_link_hash('c91SheetToken0000000000000000000000000000000001')) #> '{props,0}') k),
  ARRAY['asset_id', 'have_it', 'id', 'item', 'quantity', 'sourcing'], 'and only these keys (no Props link or who changed it)');
SELECT is(public.public_call_sheet_props(public.public_link_hash('not a token')) ->> 'status', 'not_found', 'a wrong token reads nothing');
UPDATE public.call_sheets SET revoked = true WHERE id = 'c9100000-0000-4000-8000-0000000000f1';
SELECT is(public.public_call_sheet_props(public.public_link_hash('c91SheetToken0000000000000000000000000000000001')) ->> 'status', 'revoked', 'a revoked sheet reads nothing');

SELECT * FROM finish();
ROLLBACK;
