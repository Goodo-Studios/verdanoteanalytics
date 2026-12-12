-- Ad Studio US-011: find reference images by typing a sentence.
--
--   ad_studio_references.embedding   512-number text embedding of the row's label, kind,
--                                    description and tags (OpenRouter openai/text-embedding-3-small
--                                    with dimensions 512, the same model and size as the Vault's
--                                    item_embeddings). Written by ad-studio-reference-describe with
--                                    the service role right after it saves a description, or by its
--                                    embed-only mode for rows that were described before this
--                                    column existed. Null until then; such rows are not searchable.
--   match_ad_studio_references()     the rows of one account closest to a query embedding, most
--                                    similar first. SECURITY INVOKER, so the table's staff-only row
--                                    rules apply: a client or anon caller gets no rows. Called by the
--                                    ad-studio-reference-search function with the caller's own JWT.
--
-- Tests: supabase/tests/ad_studio_reference_search_test.sql.

ALTER TABLE public.ad_studio_references ADD COLUMN embedding vector(512);

COMMENT ON COLUMN public.ad_studio_references.embedding IS
  'openai/text-embedding-3-small (512 dims) of label, kind, description and tags. Set by ad-studio-reference-describe; null means not searchable yet.';

CREATE INDEX ad_studio_references_embedding_hnsw_idx
  ON public.ad_studio_references
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE OR REPLACE FUNCTION public.match_ad_studio_references(
  p_account_id text,
  p_query vector(512),
  p_limit int DEFAULT 12
)
RETURNS TABLE (
  id uuid,
  label text,
  kind text,
  tags text[],
  description text,
  storage_path text,
  similarity float
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  SELECT r.id, r.label, r.kind, r.tags, r.description, r.storage_path,
         (1 - (r.embedding <=> p_query))::float AS similarity
  FROM public.ad_studio_references r
  WHERE r.account_id = p_account_id
    AND r.embedding IS NOT NULL
  ORDER BY r.embedding <=> p_query
  LIMIT least(greatest(coalesce(p_limit, 12), 1), 50);
$$;

COMMENT ON FUNCTION public.match_ad_studio_references(text, vector, int) IS
  'Ad Studio US-011: one account''s reference rows nearest a query embedding (cosine). Security invoker: staff-only row rules apply.';

REVOKE ALL ON FUNCTION public.match_ad_studio_references(text, vector, int) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.match_ad_studio_references(text, vector, int) TO authenticated;
