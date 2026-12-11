-- Ad Studio usage per client, per week and per month (project verdanote-ad-studio, US-008).
--
--   ad_studio_usage(p_months)   one row per ad account and period (week starting Monday, and
--                               calendar month) with the number of generations and exports.
--                               A generation is a successful 'generate' call to ad-studio-generate
--                               (one per ad made; the layer-split and text-recognition calls are
--                               not counted). Periods are in UTC. No dollar figures.
--
-- SECURITY INVOKER: the row rules on ad_studio_generations and ad_studio_exports apply, so staff
-- see every client and anyone else sees nothing.
-- Tests: supabase/tests/ad_studio_usage_test.sql.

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
  events AS (
    SELECT g.account_id, (g.created_at AT TIME ZONE 'UTC') AS at, 1 AS gen, 0 AS exp
      FROM public.ad_studio_generations g, since
     WHERE g.kind = 'generate' AND g.success AND g.account_id IS NOT NULL
       AND g.created_at >= since.d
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
