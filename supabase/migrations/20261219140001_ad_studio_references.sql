-- Ad Studio US-010: a saved library of reference images per client (products, lifestyle shots,
-- packaging, logos), so staff stop hunting for photos.
--
--   ad_studio_references   one row per image. The file lives in the private brand-assets bucket
--                          (20261219100001) under <account id>/references/<uuid>.<ext>. Staff
--                          (builder or employee) read, add, edit and delete every row; clients and
--                          signed-out users get nothing. Same rules as brand_kits.
--                          description and tags are written by the ad-studio-reference-describe
--                          function (Gemini vision) with the service role; staff can edit tags.
--                          source_url is set when the image came from the client's store feed
--                          (ad-studio-reference-import); the partial unique index makes a second
--                          import of the same store skip what it already saved.
--
-- Storage: brand-assets already lets staff read and delete any path in the bucket, but uploads
-- were limited to the fonts, logo and exports folders. One more INSERT rule below lets staff
-- upload into references. Clients and anon still match no rule.
-- Tests: supabase/tests/ad_studio_references_test.sql.

CREATE TABLE public.ad_studio_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL REFERENCES public.ad_accounts (id) ON DELETE CASCADE,
  storage_path text NOT NULL UNIQUE CHECK (storage_path LIKE account_id || '/references/%'),
  label text NOT NULL DEFAULT '' CHECK (length(label) <= 200),
  kind text NOT NULL DEFAULT 'other' CHECK (kind IN ('product', 'lifestyle', 'packaging', 'logo', 'other')),
  tags text[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 20),
  description text CHECK (description IS NULL OR length(description) <= 1000),
  source_url text CHECK (source_url IS NULL OR (source_url LIKE 'https://%' AND length(source_url) <= 2000)),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ad_studio_references_account_time_idx ON public.ad_studio_references (account_id, created_at DESC);
CREATE UNIQUE INDEX ad_studio_references_account_source_key ON public.ad_studio_references (account_id, source_url)
  WHERE source_url IS NOT NULL;

COMMENT ON TABLE public.ad_studio_references IS 'Ad Studio reference images per ad account; files in brand-assets under <account>/references/. Staff only.';

ALTER TABLE public.ad_studio_references ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ad_studio_references FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ad_studio_references TO authenticated;
GRANT ALL ON TABLE public.ad_studio_references TO service_role;

CREATE POLICY ad_studio_references_staff_select ON public.ad_studio_references
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY ad_studio_references_staff_insert ON public.ad_studio_references
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY ad_studio_references_staff_update ON public.ad_studio_references
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY ad_studio_references_staff_delete ON public.ad_studio_references
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

-- created_by is the signed-in user who added the row (the import function, which writes with the
-- service role, sets it to its caller).
CREATE OR REPLACE FUNCTION public.ad_studio_references_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.created_by := coalesce(auth.uid(), NEW.created_by);
  NEW.created_at := now();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ad_studio_references_stamp() FROM public, anon, authenticated;

CREATE TRIGGER ad_studio_references_stamp
  BEFORE INSERT ON public.ad_studio_references
  FOR EACH ROW EXECUTE FUNCTION public.ad_studio_references_stamp();

-- Staff may upload into <account>/references/ in brand-assets. Read and delete are already
-- covered by brand_assets_staff_select and brand_assets_staff_delete (any path, staff only).
-- Reference files get a fresh uuid name each time, so no UPDATE (upsert) rule is needed.
CREATE POLICY brand_assets_staff_insert_references ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND (storage.foldername(name))[2] = 'references'
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  );
