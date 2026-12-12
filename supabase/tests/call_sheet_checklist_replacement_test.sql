-- A model response is committed atomically and only against the revision it started from.
BEGIN;
SELECT plan(17);

INSERT INTO auth.users (id, email) VALUES ('c9300000-0000-4000-8000-000000000003', 'checklist-authority@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES ('c9300000-0000-4000-8000-000000000003', 'employee');
INSERT INTO public.clients (slug, name, status, origin, does_production)
VALUES ('atomic-checklist-test', 'Atomic Checklist Test', 'active', 'manual', true);
INSERT INTO public.shoots (id, client_slug, shoot_date)
VALUES ('c9300000-0000-4000-8000-000000000001', 'atomic-checklist-test', current_date + 2);
INSERT INTO public.call_sheets (id, token, shoot_id)
VALUES ('c9300000-0000-4000-8000-000000000002', 'c93SheetToken0000000000000000000000000000000001', 'c9300000-0000-4000-8000-000000000001');
INSERT INTO public.call_sheet_props (call_sheet_id, item, have_it)
VALUES ('c9300000-0000-4000-8000-000000000002', 'Notepad', true);
INSERT INTO public.call_sheet_gear (call_sheet_id, item, packed)
VALUES ('c9300000-0000-4000-8000-000000000002', 'Tripod', true);
INSERT INTO public.call_sheet_gear_reviews (call_sheet_id)
VALUES ('c9300000-0000-4000-8000-000000000002');

SELECT ok(NOT has_function_privilege('authenticated', 'public.replace_call_sheet_checklist(uuid,uuid,text,text,jsonb,uuid,boolean)', 'EXECUTE'),
  'only the service role can use the replacement RPC');
SELECT ok(NOT has_function_privilege('anon', 'public.call_sheet_checklist_state(uuid,text)', 'EXECUTE'),
  'public callers cannot inspect a checklist revision');

SELECT throws_ok($$
  SELECT public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'props',
    public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'props')->>'revision',
    '[{"item":"Valid","quantity":1},{"item":"Invalid","quantity":0}]', 'c9300000-0000-4000-8000-000000000003', false)
$$, '23514', NULL, 'a prop insert failure rolls back the whole replacement');
SELECT is((SELECT item FROM public.call_sheet_props WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002' AND have_it),
  'Notepad', 'the checked prop survives the failed draft');

SELECT throws_ok($$
  SELECT public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'gear',
    public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'gear')->>'revision',
    '[{"item":"Valid","quantity":1},{"item":"Invalid","quantity":0}]', 'c9300000-0000-4000-8000-000000000003', false)
$$, '23514', NULL, 'a gear insert failure rolls back the whole replacement');
SELECT is((SELECT item FROM public.call_sheet_gear WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002' AND packed),
  'Tripod', 'the packed gear survives the failed draft');
SELECT ok(EXISTS(SELECT 1 FROM public.call_sheet_gear_reviews WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002'),
  'the review survives the failed draft');

SELECT set_config('test.checklist_prop_revision',
  public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'props')->>'revision', true);
UPDATE public.call_sheet_props SET item = 'Staff-edited Notepad' WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002';
SELECT is(public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'props',
  current_setting('test.checklist_prop_revision'), '[{"item":"Stale draft","quantity":1}]', 'c9300000-0000-4000-8000-000000000003', false), 'stale',
  'a draft cannot replace a prop edited since its snapshot');
SELECT is((SELECT item FROM public.call_sheet_props WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002'),
  'Staff-edited Notepad', 'the newer staff change remains');

SELECT set_config('test.checklist_gear_revision',
  public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'gear')->>'revision', true);
DELETE FROM public.call_sheet_gear_reviews WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002';
SELECT is(public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'gear',
  current_setting('test.checklist_gear_revision'), '[{"item":"Stale draft","quantity":1}]', 'c9300000-0000-4000-8000-000000000003', false), 'stale',
  'a draft cannot replace gear after its review changes');

SELECT is(public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000003', 'gear',
  public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'gear')->>'revision',
  '[{"item":"Wrong shoot","quantity":1}]', 'c9300000-0000-4000-8000-000000000003', false), 'stale',
  'the current shoot must match the authenticated draft scope');
SELECT is(public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'props',
  public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'props')->>'revision',
  '[{"item":"Automatic props","quantity":1}]', NULL, true), 'forbidden',
  'the service automation mode cannot draft props');
DELETE FROM public.user_roles WHERE user_id = 'c9300000-0000-4000-8000-000000000003' AND role = 'employee';
INSERT INTO public.user_roles (user_id, role) VALUES ('c9300000-0000-4000-8000-000000000003', 'client');
SELECT is(public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'gear',
  public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'gear')->>'revision',
  '[{"item":"Demoted draft","quantity":1}]', 'c9300000-0000-4000-8000-000000000003', false), 'forbidden',
  'manual replacement rejects a caller demoted before saving');
SELECT is((SELECT item FROM public.call_sheet_gear WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002' AND packed),
  'Tripod', 'transaction-entry denial preserves the packed gear');

INSERT INTO public.call_sheet_gear_reviews (call_sheet_id)
VALUES ('c9300000-0000-4000-8000-000000000002');
SET LOCAL ROLE service_role;
SELECT is(public.replace_call_sheet_checklist('c9300000-0000-4000-8000-000000000002', 'c9300000-0000-4000-8000-000000000001', 'gear',
  public.call_sheet_checklist_state('c9300000-0000-4000-8000-000000000002', 'gear')->>'revision',
  '[{"item":"Batteries","quantity":4,"category":"power"}]', NULL, true), 'saved',
  'the service role can replace gear against its current revision');
RESET ROLE;
SELECT is((SELECT item FROM public.call_sheet_gear WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002' AND origin = 'ai' AND NOT packed),
  'Batteries', 'a current draft writes new unchecked gear');

SELECT ok(NOT EXISTS(SELECT 1 FROM public.call_sheet_gear_reviews WHERE call_sheet_id = 'c9300000-0000-4000-8000-000000000002'),
  'a successful replacement clears the previous review');

SELECT * FROM finish();
ROLLBACK;
