-- Ad Studio: one brand kit per client account, plus a log of every generation and export.
--
--   brand_kits              colors, fonts, logo and button styles of one ad account. Font and logo
--                           files live in the private brand-assets bucket (20261219100001); this
--                           row stores their paths. Staff (builder or employee) read and write
--                           every kit; clients get nothing.
--   ad_studio_generations   one row per call to the ad-studio-generate function, success or
--                           failure. Written by the function with the service role; staff read.
--   ad_studio_exports       one row per exported PNG (US-008), with its copy in brand-assets.
--                           Staff read and add their own; nobody edits.
--
-- The written brand brief stays in account_context; this table holds visual tokens only.
-- Tests: supabase/tests/ad_studio_brand_kits_test.sql.

-- ------------------------------------------------------------------ brand kits

CREATE TABLE public.brand_kits (
  account_id text PRIMARY KEY REFERENCES public.ad_accounts (id) ON DELETE CASCADE,
  -- [{ "name": "Primary text", "hex": "#003057" }]
  colors jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(colors) = 'array'),
  -- [{ "family": "Gilroy", "role": "body", "weight": "700", "style": "normal",
  --    "storage_path": "<account>/fonts/Gilroy-Bold.otf", "file_name": "Gilroy-Bold.otf" }]
  fonts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(fonts) = 'array'),
  -- Weights the brand uses that have no file, e.g. [{ "family": "Gilroy", "weight": "800", "note": "..." }]
  missing_fonts jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(missing_fonts) = 'array'),
  logo_path text CHECK (logo_path IS NULL OR logo_path LIKE account_id || '/logo/%'),
  -- { "primary": { "backgroundColor": "#003057", "color": "#fff", "borderRadius": "100px", ... }, ... }
  buttons jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(buttons) = 'object'),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('extractor', 'upload', 'manual')),
  source_ref text CHECK (source_ref IS NULL OR length(source_ref) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

COMMENT ON TABLE public.brand_kits IS 'Ad Studio brand kit per ad account: colors, fonts (files in brand-assets), logo, buttons. Staff only.';

ALTER TABLE public.brand_kits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.brand_kits FROM public, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.brand_kits TO authenticated;
GRANT ALL ON TABLE public.brand_kits TO service_role;

CREATE POLICY brand_kits_staff_select ON public.brand_kits
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY brand_kits_staff_insert ON public.brand_kits
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY brand_kits_staff_update ON public.brand_kits
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY brand_kits_staff_delete ON public.brand_kits
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

-- updated_at and updated_by follow every write.
CREATE OR REPLACE FUNCTION public.brand_kits_stamp()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := coalesce(auth.uid(), NEW.updated_by);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.brand_kits_stamp() FROM public, anon, authenticated;

CREATE TRIGGER brand_kits_stamp
  BEFORE INSERT OR UPDATE ON public.brand_kits
  FOR EACH ROW EXECUTE FUNCTION public.brand_kits_stamp();

-- ------------------------------------------------------------------ generation log

CREATE TABLE public.ad_studio_generations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text REFERENCES public.ad_accounts (id) ON DELETE SET NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'generate' CHECK (kind IN ('generate', 'layers', 'recognize')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 120),
  aspect_ratio text CHECK (aspect_ratio IS NULL OR aspect_ratio IN ('1:1', '4:5', '9:16')),
  success boolean NOT NULL,
  error text CHECK (error IS NULL OR length(error) <= 1000),
  duration_ms integer CHECK (duration_ms IS NULL OR duration_ms >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ad_studio_generations_account_time_idx ON public.ad_studio_generations (account_id, created_at DESC);

COMMENT ON TABLE public.ad_studio_generations IS 'Every Ad Studio Gemini call (ad-studio-generate), success or failure. Written by the function with the service role; staff read.';

ALTER TABLE public.ad_studio_generations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ad_studio_generations FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.ad_studio_generations TO authenticated;
GRANT ALL ON TABLE public.ad_studio_generations TO service_role;

CREATE POLICY ad_studio_generations_staff_select ON public.ad_studio_generations
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

-- ------------------------------------------------------------------ export history

CREATE TABLE public.ad_studio_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id text NOT NULL REFERENCES public.ad_accounts (id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid(),
  aspect_ratio text NOT NULL CHECK (aspect_ratio IN ('1:1', '4:5', '9:16')),
  storage_path text NOT NULL UNIQUE CHECK (storage_path LIKE account_id || '/exports/%'),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 4096),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ad_studio_exports_account_time_idx ON public.ad_studio_exports (account_id, created_at DESC);

COMMENT ON TABLE public.ad_studio_exports IS 'Exported Ad Studio PNGs per account; the file is in brand-assets under <account>/exports/. Staff only.';

ALTER TABLE public.ad_studio_exports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ad_studio_exports FROM public, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.ad_studio_exports TO authenticated;
GRANT ALL ON TABLE public.ad_studio_exports TO service_role;

CREATE POLICY ad_studio_exports_staff_select ON public.ad_studio_exports
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));
CREATE POLICY ad_studio_exports_staff_insert ON public.ad_studio_exports
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role)) OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  );
