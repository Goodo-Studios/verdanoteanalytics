ALTER TABLE public.briefs
  ADD COLUMN vault_item_id uuid REFERENCES public.inspiration_items(id) ON DELETE SET NULL,
  ADD COLUMN ad_studio_reference_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(ad_studio_reference_ids) <= 5);

CREATE INDEX briefs_vault_item_idx ON public.briefs(vault_item_id) WHERE vault_item_id IS NOT NULL;

ALTER TABLE public.ad_studio_generations
  ADD COLUMN brief_id uuid REFERENCES public.briefs(id) ON DELETE SET NULL;

CREATE INDEX ad_studio_generations_brief_idx ON public.ad_studio_generations(brief_id) WHERE brief_id IS NOT NULL;

-- Keep the share RPC's existing row type while withholding staff-only source IDs.
CREATE OR REPLACE FUNCTION public.get_shared_brief(p_token text)
RETURNS SETOF public.briefs
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_populate_record(NULL::public.briefs, to_jsonb(b) - ARRAY['vault_item_id', 'ad_studio_reference_ids'])
  FROM public.briefs b
  WHERE p_token IS NOT NULL AND length(p_token) >= 16
    AND b.share_token = p_token AND b.is_shared IS TRUE
  LIMIT 1;
$$;
