-- Brand assets bucket for Ad Studio (migration 20261219100001).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Checks: the brand-assets bucket is private with a 20 MB limit; a builder and an employee read a
-- stored font; a client and anon read nothing and cannot upload; staff upload only into the
-- fonts, logo or exports folder of an account. All rows are made up.

BEGIN;
SELECT plan(9);

INSERT INTO auth.users (id, email) VALUES
  ('e9000000-0000-4000-8000-000000000001', 'brand-builder@example.test'),
  ('e9000000-0000-4000-8000-000000000002', 'brand-employee@example.test'),
  ('e9000000-0000-4000-8000-000000000003', 'brand-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('e9000000-0000-4000-8000-000000000001', 'builder'),
  ('e9000000-0000-4000-8000-000000000002', 'employee'),
  ('e9000000-0000-4000-8000-000000000003', 'client');

INSERT INTO storage.objects (bucket_id, name, owner)
VALUES ('brand-assets', 'act_test_brand/fonts/Test-Bold.otf', 'e9000000-0000-4000-8000-000000000001');

-- 1. Structure.
SELECT is((SELECT public::text || ':' || file_size_limit::text FROM storage.buckets WHERE id = 'brand-assets'), 'false:20971520',
  'the brand-assets bucket is private with a 20 MB limit');

-- 2-3. Staff read.
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'e9000000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'brand-assets'), 1, 'a builder reads the stored font');
SELECT set_config('request.jwt.claim.sub', 'e9000000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'brand-assets'), 1, 'an employee reads the stored font');

-- 4-5. Staff upload rules.
SELECT lives_ok($$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('brand-assets', 'act_test_brand/fonts/Test-Light.woff2', auth.uid())$$,
  'an employee uploads a font into the fonts folder');
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('brand-assets', 'act_test_brand/other/x.otf', auth.uid())$$, '42501', NULL,
  'an upload outside fonts, logo or exports is refused');

-- 6-7. Client.
SELECT set_config('request.jwt.claim.sub', 'e9000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM storage.objects WHERE bucket_id = 'brand-assets'), 0, 'a client reads no brand asset');
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('brand-assets', 'act_test_brand/fonts/x.otf', auth.uid())$$, '42501', NULL,
  'a client cannot upload a brand asset');
RESET role;

-- 8-9. Signed out.
SET LOCAL role anon;
CREATE FUNCTION pg_temp.anon_brand_reads() RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SELECT count(*)::int INTO n FROM storage.objects WHERE bucket_id = 'brand-assets';
  RETURN n;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN 0;
END;
$$;
SELECT is(pg_temp.anon_brand_reads(), 0, 'a signed-out visitor reads no brand asset');
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('brand-assets', 'act_test_brand/fonts/y.otf')$$, '42501', NULL,
  'a signed-out visitor cannot upload a brand asset');
RESET role;

SELECT * FROM finish();
ROLLBACK;
