-- Account audit analysis, stories 3 and 4: new per-ad columns.
--
--   video_length_seconds  real length of a video ad, in seconds. Filled at sync from the Meta
--                         video object's length field, or at analysis from the transcription
--                         duration. NULL for static ads and for videos whose length is not
--                         known yet (never 0, so length views can leave them out).
--   pain_point            one short free-text phrase: the problem the ad speaks to.
--   promise               one short free-text phrase: what the ad promises the viewer.
--
--   pain_promise_checked_at  when pain point and promise were last asked for. A new analysis
--                         sets it, and so does the one-time backfill for ads analyzed before
--                         these fields existed. It lets the backfill skip ads whose answer was
--                         legitimately empty instead of paying for them again.
--
-- All are additive and nullable, so live edge functions keep working before and after
-- this migration is applied.

ALTER TABLE public.creatives
  ADD COLUMN IF NOT EXISTS video_length_seconds numeric,
  ADD COLUMN IF NOT EXISTS pain_point text,
  ADD COLUMN IF NOT EXISTS promise text,
  ADD COLUMN IF NOT EXISTS pain_promise_checked_at timestamptz;

COMMENT ON COLUMN public.creatives.video_length_seconds IS
  'Real video length in seconds (Meta video length at sync, else transcription duration at analysis). NULL for static ads and unknown lengths; never 0.';
COMMENT ON COLUMN public.creatives.pain_point IS
  'AI analysis: the pain point the ad speaks to, one short free-text phrase (max 20 words). NULL when none is clear.';
COMMENT ON COLUMN public.creatives.promise IS
  'AI analysis: the promise the ad makes, one short free-text phrase (max 20 words). NULL when none is clear.';

ALTER TABLE public.creatives
  ADD CONSTRAINT creatives_video_length_positive CHECK (video_length_seconds IS NULL OR video_length_seconds > 0) NOT VALID;
ALTER TABLE public.creatives VALIDATE CONSTRAINT creatives_video_length_positive;

-- Length filter on the Creatives page reads only rows that have a length.
CREATE INDEX IF NOT EXISTS idx_creatives_account_video_length
  ON public.creatives (account_id, video_length_seconds)
  WHERE video_length_seconds IS NOT NULL;
