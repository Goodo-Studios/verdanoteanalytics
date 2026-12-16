-- Account audit analysis, story 1: a failed analysis shows why.
--
-- analyze-creative now retries an errored ad up to the existing cap of 3 claims
-- (analysis_attempts, 20261216420001) instead of failing it on the first error. The
-- reason for the latest error is kept here so the creatives table and the detail view
-- can show it next to the 'failed' status.
--
-- claim_creatives_for_analysis is replaced with the same body as 20261216420001, plus one
-- change: when it gives up on a creative that used all 3 attempts (timeouts or crashes
-- that never reached an error handler) it records a reason if none is set yet.

ALTER TABLE public.creatives
  ADD COLUMN IF NOT EXISTS analysis_error text;

COMMENT ON COLUMN public.creatives.analysis_error IS
  'Reason for the latest failed or retried analysis attempt. Cleared when an analysis succeeds. Set by analyze-creative and by claim_creatives_for_analysis when it gives up after 3 attempts.';

CREATE OR REPLACE FUNCTION public.claim_creatives_for_analysis(
  p_account_id text,
  p_limit      int default 25
) RETURNS SETOF public.creatives
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max_attempts constant int := 3;
BEGIN
  -- Give up on claimable creatives that have used every attempt.
  UPDATE public.creatives c
     SET analysis_status = 'failed',
         analysis_error  = COALESCE(c.analysis_error, 'Gave up after 3 attempts (timed out or crashed)')
   WHERE c.account_id = p_account_id
     AND c.analysis_attempts >= v_max_attempts
     AND (
       c.analysis_status = 'pending'
       OR (c.analysis_status = 'analyzing' AND c.updated_at < now() - interval '4 minutes')
     );

  RETURN QUERY
  UPDATE public.creatives c
     SET analysis_status   = 'analyzing',
         analysis_attempts = c.analysis_attempts + 1,
         updated_at        = now()
   WHERE c.ad_id IN (
     SELECT c2.ad_id
       FROM public.creatives c2
      WHERE c2.account_id = p_account_id
        AND c2.analysis_attempts < v_max_attempts
        AND (
          c2.analysis_status = 'pending'
          OR (c2.analysis_status = 'analyzing' AND c2.updated_at < now() - interval '4 minutes')
        )
      ORDER BY (CASE WHEN c2.analysis_status = 'analyzing' THEN 0 ELSE 1 END),
               COALESCE(c2.spend, 0) DESC,
               c2.created_at DESC
      LIMIT GREATEST(p_limit, 1)
      FOR UPDATE SKIP LOCKED
   )
  RETURNING c.*;
END;
$$;
