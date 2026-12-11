-- Ad Studio usage counts (migration 20261219120001).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Checks: one successful generation and one export this week show as 1 and 1 for the client in
-- the week and the month; failed calls and layer/recognize calls are not counted; a client and
-- anon see nothing. All rows are made up.

BEGIN;
SELECT plan(7);

INSERT INTO auth.users (id, email) VALUES
  ('eb000000-0000-4000-8000-000000000001', 'usage-employee@example.test'),
  ('eb000000-0000-4000-8000-000000000002', 'usage-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('eb000000-0000-4000-8000-000000000001', 'employee'),
  ('eb000000-0000-4000-8000-000000000002', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_usage_test', 'Usage Test Brand');

INSERT INTO public.ad_studio_generations (account_id, user_id, kind, model, success) VALUES
  ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', 'generate', 'gemini-nano-banana-3', true),
  ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', 'generate', 'gemini-nano-banana-3', false),
  ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', 'layers', 'gemini-nano-banana-3', true),
  ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', 'recognize', 'gemini-2.5-flash', true);
INSERT INTO public.ad_studio_exports (account_id, user_id, aspect_ratio, storage_path, width, height)
VALUES ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', '4:5', 'act_usage_test/exports/a.png', 1080, 1350);

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'eb000000-0000-4000-8000-000000000001', true);
SELECT is((SELECT generations || ':' || exports FROM public.ad_studio_usage(1)
            WHERE account_id = 'act_usage_test' AND period = 'week' AND period_start = date_trunc('week', now() AT TIME ZONE 'UTC')::date),
  '1:1', 'this week: 1 generation and 1 export for the client');
SELECT is((SELECT generations || ':' || exports FROM public.ad_studio_usage(1)
            WHERE account_id = 'act_usage_test' AND period = 'month' AND period_start = date_trunc('month', now() AT TIME ZONE 'UTC')::date),
  '1:1', 'this month: 1 generation and 1 export');
SELECT is((SELECT account_name FROM public.ad_studio_usage(1) WHERE account_id = 'act_usage_test' LIMIT 1),
  'Usage Test Brand', 'rows carry the client name');
SELECT is((SELECT count(*)::int FROM public.ad_studio_usage(1) WHERE account_id = 'act_usage_test'), 2,
  'one week row and one month row');

SELECT set_config('request.jwt.claim.sub', 'eb000000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.ad_studio_usage(3)), 0, 'a client sees no usage');
RESET role;

-- Two successful 'generate' calls of one Generate click (same run_id) count as one generation.
INSERT INTO public.ad_studio_generations (account_id, user_id, kind, model, success, run_id) VALUES
  ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', 'generate', 'gemini-nano-banana-3', true, 'ec000000-0000-4000-8000-000000000001'),
  ('act_usage_test', 'eb000000-0000-4000-8000-000000000001', 'generate', 'gemini-nano-banana-3', true, 'ec000000-0000-4000-8000-000000000001');
SELECT is((SELECT generations FROM public.ad_studio_usage(1)
            WHERE account_id = 'act_usage_test' AND period = 'week' AND period_start = date_trunc('week', now() AT TIME ZONE 'UTC')::date),
  2, 'one run with two successful calls adds one generation (1 earlier + 1 run)');

SELECT ok(NOT has_function_privilege('anon', 'public.ad_studio_usage(integer)', 'EXECUTE'), 'anon cannot call the usage function');

SELECT * FROM finish();
ROLLBACK;
