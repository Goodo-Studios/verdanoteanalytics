-- vault_clickup_sends: staff read every row, a client reads none, and no login can write a row
-- (only push-brief-to-clickup does, with the service role). Run with the local stack:  supabase test db

BEGIN;
SELECT plan(4);

INSERT INTO auth.users (id, email) VALUES
  ('c1800000-0000-4000-8000-0000000000f1', 'vcs-staff@example.test'),
  ('c1800000-0000-4000-8000-0000000000f2', 'vcs-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c1800000-0000-4000-8000-0000000000f1', 'employee'),
  ('c1800000-0000-4000-8000-0000000000f2', 'client');

INSERT INTO public.inspiration_items (id, user_id, title, status) VALUES
  ('c1800000-0000-4000-8000-0000000000a1', 'c1800000-0000-4000-8000-0000000000f1', 'Hook ref', 'ready');
INSERT INTO public.vault_clickup_sends (item_id, client_slug, list_id, task_id, mode, sent_by) VALUES
  ('c1800000-0000-4000-8000-0000000000a1', 'bearaby', '901418527654', '86bcnew01', 'task', 'c1800000-0000-4000-8000-0000000000f1');

SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1800000-0000-4000-8000-0000000000f1', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1800000-0000-4000-8000-0000000000f1', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM public.vault_clickup_sends), 1, 'staff read where an item was sent');
SELECT throws_ok(
  $$INSERT INTO public.vault_clickup_sends (item_id, client_slug, list_id, task_id, mode)
    VALUES ('c1800000-0000-4000-8000-0000000000a1', 'bearaby', '1', '86bcx', 'link')$$,
  '42501', NULL, 'staff cannot write a send row from the browser');
RESET ROLE;

SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1800000-0000-4000-8000-0000000000f2', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1800000-0000-4000-8000-0000000000f2', true);
SET LOCAL ROLE authenticated;
SELECT is((SELECT count(*)::int FROM public.vault_clickup_sends), 0, 'a client reads no send row');
RESET ROLE;

SELECT throws_ok(
  $$INSERT INTO public.vault_clickup_sends (item_id, client_slug, list_id, task_id, mode)
    VALUES ('c1800000-0000-4000-8000-0000000000a1', 'bearaby', '1', '86bcx', 'other')$$,
  '23514', NULL, 'mode is task or link');

SELECT * FROM finish();
ROLLBACK;
