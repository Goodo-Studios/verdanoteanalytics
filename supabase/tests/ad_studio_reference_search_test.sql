-- Ad Studio reference search (migration 20261219150001).
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Checks: the embedding column and its index exist; match_ad_studio_references is security
-- invoker, executable by authenticated and not by anon; a staff caller gets one account's rows
-- with an embedding, most similar first, and never another account's rows; the limit is kept; a
-- client and anon get no rows. Vectors are hand-made 512-number vectors; all rows are made up.

BEGIN;
SELECT plan(14);

INSERT INTO auth.users (id, email) VALUES
  ('ec000000-0000-4000-8000-000000000001', 'refsearch-builder@example.test'),
  ('ec000000-0000-4000-8000-000000000002', 'refsearch-employee@example.test'),
  ('ec000000-0000-4000-8000-000000000003', 'refsearch-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('ec000000-0000-4000-8000-000000000001', 'builder'),
  ('ec000000-0000-4000-8000-000000000002', 'employee'),
  ('ec000000-0000-4000-8000-000000000003', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES
  ('act_refsearch_a', 'Ref Search A'),
  ('act_refsearch_b', 'Ref Search B');

-- Query vector: [1, 0, 0, ...]. Similarity is cosine: a1 = 1, a2 = 0.8, a3 = 0.
INSERT INTO public.ad_studio_references (id, account_id, storage_path, label, kind, description, embedding) VALUES
  ('ec100000-0000-4000-8000-0000000000a1', 'act_refsearch_a', 'act_refsearch_a/references/a1.png', 'Napper on a bed', 'lifestyle',
    'A sage knit blanket on a bed.', ('[1' || repeat(',0', 511) || ']')::vector),
  ('ec100000-0000-4000-8000-0000000000a2', 'act_refsearch_a', 'act_refsearch_a/references/a2.png', 'Napper on a sofa', 'lifestyle',
    'A knit blanket on a sofa.', ('[0.8,0.6' || repeat(',0', 510) || ']')::vector),
  ('ec100000-0000-4000-8000-0000000000a3', 'act_refsearch_a', 'act_refsearch_a/references/a3.png', 'Gift box', 'packaging',
    'A gift box.', ('[0,1' || repeat(',0', 510) || ']')::vector),
  ('ec100000-0000-4000-8000-0000000000a4', 'act_refsearch_a', 'act_refsearch_a/references/a4.png', 'Not indexed', 'other',
    NULL, NULL),
  ('ec100000-0000-4000-8000-0000000000b1', 'act_refsearch_b', 'act_refsearch_b/references/b1.png', 'Other brand blanket', 'product',
    'Another brand.', ('[1' || repeat(',0', 511) || ']')::vector);

-- 1-5. Structure and grants.
SELECT is((SELECT format_type(atttypid, atttypmod) FROM pg_attribute
            WHERE attrelid = 'public.ad_studio_references'::regclass AND attname = 'embedding'),
  'vector(512)', 'ad_studio_references.embedding is vector(512)');
SELECT has_index('public', 'ad_studio_references', 'ad_studio_references_embedding_hnsw_idx', 'the embedding has an HNSW index');
SELECT is((SELECT prosecdef FROM pg_proc WHERE oid = 'public.match_ad_studio_references(text, vector, int)'::regprocedure),
  false, 'match_ad_studio_references is security invoker, so row rules apply');
SELECT ok(has_function_privilege('authenticated', 'public.match_ad_studio_references(text, vector, int)', 'EXECUTE'),
  'authenticated may call match_ad_studio_references');
SELECT ok(NOT has_function_privilege('anon', 'public.match_ad_studio_references(text, vector, int)', 'EXECUTE'),
  'anon may not call match_ad_studio_references');

-- 6-10. Employee: account A only, ordered by similarity, rows without an embedding left out.
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'ec000000-0000-4000-8000-000000000002', true);
SELECT is(
  (SELECT array_agg(m.id::text ORDER BY m.ord)
     FROM public.match_ad_studio_references('act_refsearch_a', ('[1' || repeat(',0', 511) || ']')::vector, 12)
       WITH ORDINALITY AS m(id, label, kind, tags, description, storage_path, similarity, ord)),
  ARRAY['ec100000-0000-4000-8000-0000000000a1', 'ec100000-0000-4000-8000-0000000000a2', 'ec100000-0000-4000-8000-0000000000a3'],
  'an employee gets account A rows with an embedding, most similar first');
SELECT is(
  (SELECT array_agg(round(similarity::numeric, 3) ORDER BY similarity DESC)
     FROM public.match_ad_studio_references('act_refsearch_a', ('[1' || repeat(',0', 511) || ']')::vector, 12)),
  ARRAY[1.000, 0.800, 0.000]::numeric[],
  'similarity is the cosine similarity');
SELECT is(
  (SELECT label || ':' || kind || ':' || description || ':' || storage_path
     FROM public.match_ad_studio_references('act_refsearch_a', ('[1' || repeat(',0', 511) || ']')::vector, 1)),
  'Napper on a bed:lifestyle:A sage knit blanket on a bed.:act_refsearch_a/references/a1.png',
  'the row fields come back and the limit is kept');
SELECT is(
  (SELECT count(*)::int FROM public.match_ad_studio_references('act_refsearch_a', ('[1' || repeat(',0', 511) || ']')::vector, 12)
    WHERE id = 'ec100000-0000-4000-8000-0000000000b1'),
  0, 'another account''s row never comes back, even when it matches best');
SELECT is(
  (SELECT array_agg(id::text) FROM public.match_ad_studio_references('act_refsearch_b', ('[1' || repeat(',0', 511) || ']')::vector, 12)),
  ARRAY['ec100000-0000-4000-8000-0000000000b1'], 'account B gets only its own row');

-- 11. Builder.
SELECT set_config('request.jwt.claim.sub', 'ec000000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.match_ad_studio_references('act_refsearch_a', ('[0,1' || repeat(',0', 510) || ']')::vector, 12)),
  3, 'a builder searches too');

-- 12-13. Client.
SELECT set_config('request.jwt.claim.sub', 'ec000000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.match_ad_studio_references('act_refsearch_a', ('[1' || repeat(',0', 511) || ']')::vector, 12)),
  0, 'a client gets no rows for account A');
SELECT is((SELECT count(*)::int FROM public.match_ad_studio_references('act_refsearch_b', ('[1' || repeat(',0', 511) || ']')::vector, 12)),
  0, 'a client gets no rows for account B');
RESET role;

-- 14. Signed out.
SET LOCAL role anon;
SELECT throws_ok($$SELECT * FROM public.match_ad_studio_references('act_refsearch_a', ('[1' || repeat(',0', 511) || ']')::vector, 12)$$,
  '42501', NULL, 'a signed-out visitor cannot call match_ad_studio_references');
RESET role;

SELECT * FROM finish();
ROLLBACK;
