-- Close the public listing of the ad-thumbnails and ad-videos buckets (owner decision,
-- 2026-12-13, from the December database audit).
--
-- Both buckets are public, so files open by URL (/storage/v1/object/public/...) with no policy at
-- all. The two SELECT policies below only added the ability to LIST the buckets, for anon and every
-- signed-in user. Object paths are <account id>/<ad id>, so listing handed out every client's
-- account id and ad id, including unlaunched creative.
--
-- Every code path that lists these buckets (clear-media-cache, cleanup jobs) uses the service
-- role, which ignores RLS. Staff and clients read ad media through the stored public URLs.
-- The buckets stay public.

DROP POLICY IF EXISTS "Public can view ad thumbnails" ON storage.objects;
DROP POLICY IF EXISTS "Public can view ad videos" ON storage.objects;
