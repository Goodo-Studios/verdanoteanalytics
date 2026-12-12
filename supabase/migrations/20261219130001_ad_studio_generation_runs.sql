-- Ad Studio: count one generation per Generate click, not per Gemini call (US-008 follow-up).
--
-- One Generate click can make two 'generate' calls (a layered-SVG attempt, then a flat image when
-- the first answer is unusable), and both can succeed. The editor now sends the same run_id with
-- every call of one click, and ad_studio_usage counts distinct runs. Rows logged before this
-- change have no run_id and still count once each.
-- Tests: supabase/tests/ad_studio_usage_test.sql.

ALTER TABLE public.ad_studio_generations ADD COLUMN IF NOT EXISTS run_id uuid;
CREATE INDEX IF NOT EXISTS ad_studio_generations_run_idx ON public.ad_studio_generations (run_id) WHERE run_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.ad_studio_usage(p_months integer DEFAULT 3)
RETURNS TABLE (
  account_id text,
  account_name text,
  period text,
  period_start date,
  generations integer,
  exports integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH since AS (
    SELECT (date_trunc('month', now() AT TIME ZONE 'UTC') - make_interval(months => greatest(0, least(coalesce(p_months, 3), 24)) - 1))::date AS d
  ),
  -- One row per generation run: the first successful 'generate' call of the run.
  runs AS (
    SELECT g.account_id, min(g.created_at AT TIME ZONE 'UTC') AS at
      FROM public.ad_studio_generations g, since
     WHERE g.kind = 'generate' AND g.success AND g.account_id IS NOT NULL
       AND g.created_at >= since.d
     GROUP BY g.account_id, coalesce(g.run_id, g.id)
  ),
  events AS (
    SELECT r.account_id, r.at, 1 AS gen, 0 AS exp FROM runs r
    UNION ALL
    SELECT e.account_id, (e.created_at AT TIME ZONE 'UTC'), 0, 1
      FROM public.ad_studio_exports e, since
     WHERE e.created_at >= since.d
  ),
  periods AS (
    SELECT account_id, 'week'::text AS period, date_trunc('week', at)::date AS period_start, gen, exp FROM events
    UNION ALL
    SELECT account_id, 'month', date_trunc('month', at)::date, gen, exp FROM events
  )
  SELECT p.account_id, coalesce(a.name, p.account_id), p.period, p.period_start,
         sum(p.gen)::integer, sum(p.exp)::integer
    FROM periods p
    LEFT JOIN public.ad_accounts a ON a.id = p.account_id
   GROUP BY p.account_id, a.name, p.period, p.period_start
   ORDER BY p.period, p.period_start DESC, coalesce(a.name, p.account_id);
$$;

REVOKE ALL ON FUNCTION public.ad_studio_usage(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.ad_studio_usage(integer) TO authenticated, service_role;
