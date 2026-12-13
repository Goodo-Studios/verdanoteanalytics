-- Database audit fixes, December 2026 (20261221170001_storage_listing_and_log_hardening.sql).
--
--   - nobody signed in or anonymous can list the public ad-thumbnails and ad-videos buckets;
--   - signed-in users cannot read media_refresh_logs.api_errors, but staff still read the other
--     columns, and clients see no rows;
--   - the dead refresh-thumbnails-rotation cron job and its function are gone;
--   - clients cannot insert creative_comments, and the dead company-docs client policy is gone.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(12);

INSERT INTO auth.users (id, email) VALUES
  ('c1700000-0000-4000-8000-0000000000e1', 'hl-staff@example.test'),
  ('c1700000-0000-4000-8000-0000000000e2', 'hl-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c1700000-0000-4000-8000-0000000000e1', 'employee'),
  ('c1700000-0000-4000-8000-0000000000e2', 'client');
INSERT INTO storage.buckets (id, name, public) VALUES
  ('ad-videos', 'ad-videos', true), ('ad-thumbnails', 'ad-thumbnails', true)
  ON CONFLICT (id) DO NOTHING;
INSERT INTO storage.objects (bucket_id, name) VALUES
  ('ad-videos', 'act_hl/ad_hl.mp4'),
  ('ad-thumbnails', 'act_hl/ad_hl.jpg');
INSERT INTO public.media_refresh_logs (account_id, status, api_errors)
  VALUES ('act_hl', 'failed', 'GET https://graph.facebook.com/x?access_token=EAAsecret123&fields=y');

SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
     AND policyname IN ('Public can view ad thumbnails', 'Public can view ad videos', 'Client can read linked company docs')),
  0, 'the bucket listing policies and the dead company-docs policy are gone');
SELECT is(
  (SELECT count(*)::int FROM pg_policies WHERE schemaname = 'public'
     AND policyname IN ('Client can view linked media_refresh_logs', 'Client can insert comments')),
  0, 'the client media_refresh_logs and creative_comments insert policies are gone');
SELECT hasnt_function('public', 'trigger_media_refresh', 'trigger_media_refresh is dropped');
SELECT is(
  (SELECT count(*)::int FROM cron.job WHERE jobname = 'refresh-thumbnails-rotation'),
  0, 'the refresh-thumbnails-rotation cron job is unscheduled');
SELECT is(
  (SELECT api_errors FROM public.media_refresh_logs WHERE account_id = 'act_hl'),
  'GET https://graph.facebook.com/x?access_token=EAAsecret123&fields=y',
  'rows written after the migration are untouched by its one-off scrub (sync redacts new errors itself)');

-- Anonymous
SET LOCAL ROLE anon;
SELECT is(
  (SELECT count(*)::int FROM storage.objects WHERE bucket_id IN ('ad-videos', 'ad-thumbnails')),
  0, 'anon cannot list ad media');
RESET ROLE;

-- Staff
SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1700000-0000-4000-8000-0000000000e1', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1700000-0000-4000-8000-0000000000e1', true);
SET LOCAL ROLE authenticated;
SELECT is(
  (SELECT count(*)::int FROM storage.objects WHERE bucket_id IN ('ad-videos', 'ad-thumbnails')),
  0, 'a signed-in user cannot list ad media');
SELECT is(
  (SELECT status FROM public.media_refresh_logs WHERE account_id = 'act_hl'),
  'failed', 'staff still read the refresh status columns');
SELECT throws_ok(
  $$SELECT api_errors FROM public.media_refresh_logs$$,
  '42501', NULL, 'staff cannot read api_errors from the browser');
SELECT throws_ok(
  $$SELECT * FROM public.media_refresh_logs$$,
  '42501', NULL, 'select * is refused, so the app must name its columns');
RESET ROLE;

-- Client
SELECT set_config('request.jwt.claims', json_build_object('sub', 'c1700000-0000-4000-8000-0000000000e2', 'role', 'authenticated')::text, true);
SELECT set_config('request.jwt.claim.sub', 'c1700000-0000-4000-8000-0000000000e2', true);
SET LOCAL ROLE authenticated;
SELECT is(
  (SELECT count(*)::int FROM public.media_refresh_logs),
  0, 'a client sees no media refresh logs');
SELECT throws_ok(
  $$INSERT INTO public.creative_comments (ad_id, account_id, user_id, body)
    VALUES ('ad_other', 'act_hl', 'c1700000-0000-4000-8000-0000000000e2', 'hi')$$,
  '42501', NULL, 'a client cannot insert creative comments');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
