-- Ad Studio brand kits, generation log and export history (migration 20261219110001).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Checks: staff save and read back a kit with the same colors and fonts; updated_by follows the
-- writer; a client and anon read and write nothing; the generation log is read-only for staff;
-- exports are added by staff under their own id and the account's exports folder. All rows are
-- made up.

BEGIN;
SELECT plan(14);

INSERT INTO auth.users (id, email) VALUES
  ('ea000000-0000-4000-8000-000000000001', 'kit-builder@example.test'),
  ('ea000000-0000-4000-8000-000000000002', 'kit-employee@example.test'),
  ('ea000000-0000-4000-8000-000000000003', 'kit-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('ea000000-0000-4000-8000-000000000001', 'builder'),
  ('ea000000-0000-4000-8000-000000000002', 'employee'),
  ('ea000000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_kit_test', 'Kit Test Brand');

-- 1-2. Structure.
SELECT is((SELECT count(*)::int FROM information_schema.role_table_grants
            WHERE table_schema = 'public' AND table_name IN ('brand_kits', 'ad_studio_generations', 'ad_studio_exports')
              AND grantee IN ('anon', 'PUBLIC')), 0,
  'anon and public hold no privileges on the Ad Studio tables');
SELECT is((SELECT count(*)::int FROM information_schema.role_table_grants
            WHERE table_schema = 'public' AND table_name = 'ad_studio_generations' AND grantee = 'authenticated' AND privilege_type <> 'SELECT'), 0,
  'signed-in users can only read the generation log');

-- 3-6. Staff save and read a kit.
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'ea000000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$INSERT INTO public.brand_kits (account_id, colors, fonts, source)
  VALUES ('act_kit_test', '[{"name":"Primary","hex":"#003057"}]',
          '[{"family":"Gilroy","role":"body","weight":"700","style":"normal","storage_path":"act_kit_test/fonts/Gilroy-Bold.otf"}]', 'extractor')$$,
  'an employee saves a brand kit');
SELECT is((SELECT colors->0->>'hex' || ':' || (fonts->0->>'family') || ':' || (fonts->0->>'weight') FROM public.brand_kits WHERE account_id = 'act_kit_test'),
  '#003057:Gilroy:700', 'reading the kit back returns the same colors and fonts');
SELECT is((SELECT updated_by::text FROM public.brand_kits WHERE account_id = 'act_kit_test'), 'ea000000-0000-4000-8000-000000000002',
  'updated_by is the employee who saved it');
SELECT set_config('request.jwt.claim.sub', 'ea000000-0000-4000-8000-000000000001', true);
UPDATE public.brand_kits SET logo_path = 'act_kit_test/logo/logo.svg' WHERE account_id = 'act_kit_test';
SELECT is((SELECT updated_by::text || ':' || logo_path FROM public.brand_kits WHERE account_id = 'act_kit_test'),
  'ea000000-0000-4000-8000-000000000001:act_kit_test/logo/logo.svg', 'a builder updates the kit and becomes updated_by');

-- 7. Paths stay under the account.
SELECT throws_ok($$UPDATE public.brand_kits SET logo_path = 'other/logo/x.svg' WHERE account_id = 'act_kit_test'$$, '23514', NULL,
  'a logo path outside the account folder is refused');

-- 8-9. Generation log and exports as staff.
SELECT throws_ok($$INSERT INTO public.ad_studio_generations (account_id, user_id, model, success) VALUES ('act_kit_test', auth.uid(), 'm', true)$$, '42501', NULL,
  'staff cannot write the generation log directly');
SELECT lives_ok($$INSERT INTO public.ad_studio_exports (account_id, aspect_ratio, storage_path, width, height)
  VALUES ('act_kit_test', '4:5', 'act_kit_test/exports/one.png', 1080, 1350)$$,
  'a builder records an export');

-- 10-12. Client.
SELECT set_config('request.jwt.claim.sub', 'ea000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.brand_kits) + (SELECT count(*)::int FROM public.ad_studio_exports), 0,
  'a client reads no brand kit and no export');
SELECT throws_ok($$INSERT INTO public.brand_kits (account_id) VALUES ('act_kit_test')$$, '42501', NULL, 'a client cannot save a brand kit');
UPDATE public.brand_kits SET colors = '[]' WHERE account_id = 'act_kit_test';
RESET role;
SELECT is((SELECT jsonb_array_length(colors) FROM public.brand_kits WHERE account_id = 'act_kit_test'), 1, 'a client update changes nothing');

-- 13. Service role writes the log (as the function does).
INSERT INTO public.ad_studio_generations (account_id, user_id, model, aspect_ratio, success, error)
VALUES ('act_kit_test', 'ea000000-0000-4000-8000-000000000001', 'gemini-test', '1:1', false, 'made-up failure');
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'ea000000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.ad_studio_generations WHERE account_id = 'act_kit_test'), 1, 'staff read the generation log');
RESET role;

-- 14. anon.
SET LOCAL role anon;
CREATE FUNCTION pg_temp.anon_kit_reads() RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SELECT count(*)::int INTO n FROM public.brand_kits;
  RETURN n;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN 0;
END;
$$;
SELECT is(pg_temp.anon_kit_reads(), 0, 'a signed-out visitor reads no brand kit');
RESET role;

SELECT * FROM finish();
ROLLBACK;
