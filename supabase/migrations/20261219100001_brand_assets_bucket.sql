-- Brand assets for Ad Studio: one private bucket holding each client's font files and logo.
--
-- Staff (builder or employee) read, add, replace and delete. Clients and signed-out users never
-- read anything here: every rule below needs builder or employee, the same staff-only pattern as
-- staff-documents (20261217020001).
--
--   storage bucket brand-assets   private, 20 MB limit, fonts (woff2, woff, otf, ttf) and logos
--                                 (svg, png, jpeg, webp). Paths are <ad account id>/<area>/<file>,
--                                 area = fonts | logo | exports.
--
-- Fonts are read in the browser with the staff member's own session and registered with
-- new FontFace(family, arrayBuffer) (src/lib/brand-fonts.ts). That goes over connect-src to
-- Supabase, so the font-src rule in vercel.json stays 'self' data:.
-- Tests: supabase/tests/brand_assets_test.sql and storage_buckets_test.sql.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'brand-assets', 'brand-assets', false, 20971520,
  ARRAY[
    'font/woff2', 'font/woff', 'font/otf', 'font/ttf', 'font/sfnt',
    'application/font-woff', 'application/x-font-woff', 'application/x-font-otf', 'application/x-font-ttf',
    'application/vnd.ms-opentype', 'application/octet-stream',
    'image/svg+xml', 'image/png', 'image/jpeg', 'image/webp'
  ]
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY brand_assets_staff_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'brand-assets'
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  );

CREATE POLICY brand_assets_staff_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND (storage.foldername(name))[2] IN ('fonts', 'logo', 'exports')
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  );

-- Replacing a file (upsert) needs UPDATE.
CREATE POLICY brand_assets_staff_update ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'brand-assets'
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  )
  WITH CHECK (
    bucket_id = 'brand-assets'
    AND (storage.foldername(name))[2] IN ('fonts', 'logo', 'exports')
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  );

CREATE POLICY brand_assets_staff_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'brand-assets'
    AND ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  );
