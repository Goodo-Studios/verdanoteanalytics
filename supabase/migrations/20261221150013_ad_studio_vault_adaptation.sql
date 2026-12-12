ALTER TABLE public.ad_studio_generations DROP CONSTRAINT ad_studio_generations_kind_check;
ALTER TABLE public.ad_studio_generations ADD CONSTRAINT ad_studio_generations_kind_check
  CHECK (kind IN ('generate', 'layers', 'recognize', 'rewrite'));
