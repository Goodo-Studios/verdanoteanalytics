-- Ad Studio reference library (migration 20261219140001).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Checks: a builder and an employee add, read, edit and delete reference rows; created_by is the
-- writer; a storage path outside the account's references folder is refused; the same store
-- image cannot be saved twice for one account; staff upload into <account>/references/ in
-- brand-assets; a client and anon read, write and upload nothing. All rows are made up.

BEGIN;
SELECT plan(17);

INSERT INTO auth.users (id, email) VALUES
  ('eb000000-0000-4000-8000-000000000001', 'refs-builder@example.test'),
  ('eb000000-0000-4000-8000-000000000002', 'refs-employee@example.test'),
  ('eb000000-0000-4000-8000-000000000003', 'refs-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('eb000000-0000-4000-8000-000000000001', 'builder'),
  ('eb000000-0000-4000-8000-000000000002', 'employee'),
  ('eb000000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_refs_test', 'Refs Test Brand');

-- 1. Structure.
SELECT is((SELECT count(*)::int FROM information_schema.role_table_grants
            WHERE table_schema = 'public' AND table_name = 'ad_studio_references' AND grantee IN ('anon', 'PUBLIC')), 0,
  'anon and public hold no privileges on ad_studio_references');

-- 2-7. Employee adds, reads and edits.
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'eb000000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$INSERT INTO public.ad_studio_references (id, account_id, storage_path, label, kind, tags)
  VALUES ('eb100000-0000-4000-8000-000000000001', 'act_refs_test', 'act_refs_test/references/one.png', 'Cloud blanket', 'product', '{blanket,knit}')$$,
  'an employee adds a reference');
SELECT is((SELECT label || ':' || kind || ':' || array_to_string(tags, ',') || ':' || created_by::text FROM public.ad_studio_references WHERE id = 'eb100000-0000-4000-8000-000000000001'),
  'Cloud blanket:product:blanket,knit:eb000000-0000-4000-8000-000000000002', 'the employee reads it back, created_by is the employee');
SELECT lives_ok($$UPDATE public.ad_studio_references SET label = 'Cloud blanket, sage', kind = 'lifestyle', tags = '{sage}' WHERE id = 'eb100000-0000-4000-8000-000000000001'$$,
  'the employee edits label, kind and tags');
SELECT is((SELECT label || ':' || kind FROM public.ad_studio_references WHERE id = 'eb100000-0000-4000-8000-000000000001'),
  'Cloud blanket, sage:lifestyle', 'the edit is saved');
SELECT throws_ok($$INSERT INTO public.ad_studio_references (account_id, storage_path) VALUES ('act_refs_test', 'act_refs_test/fonts/x.png')$$, '23514', NULL,
  'a storage path outside the references folder is refused');
SELECT throws_ok($$INSERT INTO public.ad_studio_references (account_id, storage_path, kind) VALUES ('act_refs_test', 'act_refs_test/references/k.png', 'video')$$, '23514', NULL,
  'an unknown kind is refused');

-- 8. One row per store image and account.
INSERT INTO public.ad_studio_references (account_id, storage_path, source_url)
VALUES ('act_refs_test', 'act_refs_test/references/shop-1.jpg', 'https://cdn.shopify.com/s/files/1/blanket.jpg');
SELECT throws_ok($$INSERT INTO public.ad_studio_references (account_id, storage_path, source_url)
  VALUES ('act_refs_test', 'act_refs_test/references/shop-2.jpg', 'https://cdn.shopify.com/s/files/1/blanket.jpg')$$, '23505', NULL,
  'the same store image is not saved twice for one account');

-- 9. Staff upload into references in brand-assets.
SELECT lives_ok($$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('brand-assets', 'act_refs_test/references/one.png', auth.uid())$$,
  'an employee uploads into the references folder');

-- 10-11. Builder reads and deletes.
SELECT set_config('request.jwt.claim.sub', 'eb000000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.ad_studio_references WHERE account_id = 'act_refs_test'), 2, 'a builder reads every reference');
DELETE FROM public.ad_studio_references WHERE storage_path = 'act_refs_test/references/shop-1.jpg';
SELECT is((SELECT count(*)::int FROM public.ad_studio_references WHERE account_id = 'act_refs_test'), 1, 'a builder deletes a reference');

-- 12-15. Client.
SELECT set_config('request.jwt.claim.sub', 'eb000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.ad_studio_references), 0, 'a client reads no reference');
SELECT throws_ok($$INSERT INTO public.ad_studio_references (account_id, storage_path) VALUES ('act_refs_test', 'act_refs_test/references/c.png')$$, '42501', NULL,
  'a client cannot add a reference');
UPDATE public.ad_studio_references SET label = 'changed by client' WHERE account_id = 'act_refs_test';
DELETE FROM public.ad_studio_references WHERE account_id = 'act_refs_test';
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name, owner) VALUES ('brand-assets', 'act_refs_test/references/c.png', auth.uid())$$, '42501', NULL,
  'a client cannot upload a reference image');
RESET role;
SELECT is((SELECT label FROM public.ad_studio_references WHERE id = 'eb100000-0000-4000-8000-000000000001'), 'Cloud blanket, sage',
  'a client update or delete changes nothing');

-- 16-17. Signed out.
SET LOCAL role anon;
CREATE FUNCTION pg_temp.anon_reference_reads() RETURNS int LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
  SELECT count(*)::int INTO n FROM public.ad_studio_references;
  RETURN n;
EXCEPTION WHEN insufficient_privilege THEN
  RETURN 0;
END;
$$;
SELECT is(pg_temp.anon_reference_reads(), 0, 'a signed-out visitor reads no reference');
SELECT throws_ok($$INSERT INTO storage.objects (bucket_id, name) VALUES ('brand-assets', 'act_refs_test/references/a.png')$$, '42501', NULL,
  'a signed-out visitor cannot upload a reference image');
RESET role;

SELECT * FROM finish();
ROLLBACK;
