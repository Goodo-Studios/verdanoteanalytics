-- pgTAP test for the account audit analysis work (20261222000001 to 20261222000003):
--   * a creative the drain gives up on records why;
--   * creatives_list_page returns the analysis status, hook texts, length, pain point and
--     promise, filters by exclude words and by video length range, in both the lifetime
--     path and the date-range path, and keeps totals in step with the filtered set.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(19);

SELECT has_column('public', 'creatives', 'analysis_error', 'creatives has analysis_error');
SELECT has_column('public', 'creatives', 'video_length_seconds', 'creatives has video_length_seconds');
SELECT has_column('public', 'creatives', 'pain_point', 'creatives has pain_point');
SELECT has_column('public', 'creatives', 'promise', 'creatives has promise');

INSERT INTO public.ad_accounts (id, name, last_synced_at) VALUES ('act_aud', 'AUD', now());

INSERT INTO public.creatives
  (ad_id, account_id, ad_name, unique_code, campaign_name, ad_type, spend, impressions, purchases,
   analysis_status, analysis_attempts, hook_verbal, hook_visual, hook_text, video_length_seconds, pain_point, promise)
VALUES
  ('aud_video83', 'act_aud', 'GS1_Video_Blanket',     'GS1', 'Evergreen',   'Video',  100, 1000, 2, 'done',    1, 'said 1', 'shown 1', 'text 1', 83,   'sore knees', 'walk again'),
  ('aud_video20', 'act_aud', 'GS2_Video_Pillow',      'GS2', 'Evergreen',   'Video',   90, 1000, 1, 'done',    1, 'said 2', 'shown 2', 'text 2', 20,   NULL, NULL),
  ('aud_video45', 'act_aud', 'GS3_Video_Throw',       'GS3', 'Evergreen',   'Video',   80, 1000, 1, 'pending', 0, NULL, NULL, NULL, 45, NULL, NULL),
  ('aud_static',  'act_aud', 'GS4_Static_Blanket',    'GS4', 'Evergreen',   'Static',  70, 1000, 1, 'done',    1, NULL, NULL, 'text 4', NULL, 'cold feet', 'warm nights'),
  ('aud_sale',    'act_aud', 'GS5_Video_SALE_Blanket','GS5', 'Evergreen',   'Video',   60, 1000, 1, 'done',    1, 'said 5', 'shown 5', 'text 5', 70, NULL, NULL),
  ('aud_bfcm',    'act_aud', 'GS6_Video_Blanket',     'GS6', 'BFCM 2026',   'Video',   50, 1000, 1, 'failed',  3, NULL, NULL, NULL, 30, NULL, NULL);

CREATE TEMP VIEW audit_ids AS
SELECT x->>'ad_id' AS ad_id FROM jsonb_array_elements(
  (public.creatives_list_page(p_account_id := 'act_aud', p_exclude := ARRAY['sale', 'bfcm']))->'data') x;

-- Lifetime path
SELECT is(
  (SELECT x->>'hook_verbal' || '/' || (x->>'video_length_seconds') || '/' || (x->>'pain_point') || '/' || (x->>'promise') || '/' || (x->>'analysis_status')
     FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud'))->'data') x
    WHERE x->>'ad_id' = 'aud_video83'),
  'said 1/83/sore knees/walk again/done',
  'the list returns hook said, length, pain point, promise and status'
);
SELECT is(
  (SELECT x->>'analysis_error' FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud'))->'data') x WHERE x->>'ad_id' = 'aud_bfcm'),
  NULL,
  'a failed ad with no stored reason reads as empty, not an error'
);
SELECT is(
  (SELECT count(*)::int FROM audit_ids),
  4,
  'exclude sale and bfcm removes the ad named SALE and the ad in the BFCM campaign'
);
SELECT is(
  (SELECT count(*)::int FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_exclude := ARRAY['SALE']))->'data')),
  5,
  'exclude ignores upper and lower case'
);
SELECT is(
  (public.creatives_list_page(p_account_id := 'act_aud', p_exclude := ARRAY['sale', 'bfcm']))->>'total',
  '4',
  'the total follows the exclude filter'
);
SELECT is(
  ((public.creatives_list_page(p_account_id := 'act_aud', p_exclude := ARRAY['sale', 'bfcm']))->'aggregates'->>'total_spend')::numeric,
  340::numeric,
  'the page totals leave the excluded ads out'
);
SELECT is(
  (SELECT count(*)::int FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_search := 'blanket', p_exclude := ARRAY['sale']))->'data')),
  3,
  'include search and exclude work together (blanket minus the SALE ad)'
);
SELECT is(
  (SELECT count(*)::int FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_search := 'GS5', p_exclude := ARRAY['sale']))->'data')),
  0,
  'an ad that matches both the include search and an exclude word is hidden'
);
SELECT is(
  ARRAY(SELECT x->>'ad_id' FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_length := 'gte60', p_sort := 'ad_name', p_sort_dir := 'asc'))->'data') x),
  ARRAY['aud_video83', 'aud_sale']::text[],
  'length 60s and longer lists the 83s and 70s videos and no static ad'
);
SELECT is(
  ARRAY(SELECT x->>'ad_id' FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_length := '30to60', p_sort := 'ad_name', p_sort_dir := 'asc'))->'data') x),
  ARRAY['aud_video45', 'aud_bfcm']::text[],
  'length 30 to 60s starts at 30 and stops before 60'
);
SELECT is(
  ARRAY(SELECT x->>'ad_id' FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_length := 'lt30'))->'data') x),
  ARRAY['aud_video20']::text[],
  'length under 30s'
);

-- Date-range path: reads creative_daily_metrics, so the filters must apply there too.
INSERT INTO public.creative_daily_metrics (ad_id, account_id, date, spend, impressions, clicks, purchases, purchase_value) VALUES
  ('aud_video83', 'act_aud', current_date - 3, 10, 100, 5, 1, 30),
  ('aud_sale',    'act_aud', current_date - 3, 20, 100, 5, 1, 30),
  ('aud_static',  'act_aud', current_date - 3, 30, 100, 5, 1, 30);

SELECT is(
  ARRAY(SELECT x->>'ad_id' FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_date_from := current_date - 7, p_date_to := current_date, p_exclude := ARRAY['sale'], p_sort := 'ad_name', p_sort_dir := 'asc'))->'data') x),
  ARRAY['aud_video83', 'aud_static']::text[],
  'date range: the excluded ad is gone and the rest keep their daily-metrics spend'
);
SELECT is(
  ((public.creatives_list_page(p_account_id := 'act_aud', p_date_from := current_date - 7, p_date_to := current_date, p_exclude := ARRAY['sale']))->'aggregates'->>'total_spend')::numeric,
  40::numeric,
  'date range: totals come from daily metrics and leave the excluded ad out'
);
SELECT is(
  ARRAY(SELECT x->>'ad_id' FROM jsonb_array_elements((public.creatives_list_page(p_account_id := 'act_aud', p_date_from := current_date - 7, p_date_to := current_date, p_length := 'gte60'))->'data') x ORDER BY 1),
  ARRAY['aud_sale', 'aud_video83']::text[],
  'date range: the length filter applies too, and static ads are not listed'
);

-- The drain gives up with a reason.
UPDATE public.creatives SET analysis_status = 'pending', analysis_attempts = 3 WHERE ad_id = 'aud_video45';
SELECT public.claim_creatives_for_analysis('act_aud', 10);
SELECT is(
  (SELECT analysis_status || ':' || COALESCE(analysis_error, '') FROM public.creatives WHERE ad_id = 'aud_video45'),
  'failed:Gave up after 3 attempts (timed out or crashed)',
  'giving up after 3 attempts records a reason'
);

SELECT * FROM finish();
ROLLBACK;
