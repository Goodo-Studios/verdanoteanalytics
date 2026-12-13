-- Database audit fixes, December 2026.
--
-- 1. (Not changed here.) The "Public can view ad thumbnails/videos" SELECT policies let anyone
--    LIST the two public buckets, which exposes every client's account id and ad id. Public URLs
--    work without them. Dropping them contradicts ad_media_storage_writes_test.sql, which pins
--    them as staying, so that is left as an owner decision.
-- 2. Clients no longer read media_refresh_logs, and api_errors is hidden from anon and
--    authenticated, the same treatment 20261216120001 gave sync_logs. Meta fetch errors can carry
--    access_token=... and older rows were never scrubbed, so they are scrubbed here too. The staff
--    banner (useMediaRefreshStatus) names its columns, so it keeps working.
-- 3. The refresh-thumbnails-rotation cron job is removed with the function it called. It sent
--    the anon key to refresh-thumbnails, which has required staff or the service role since then,
--    so every run (every 12 minutes) failed with 401. On a fresh local database it also fell back
--    to the production URL. Its only duty was that call, and 20260714000009 made the
--    drain-media-queue-2min cron the sole media pipeline, so no work is lost; this job was missed
--    by that sweep because its command calls the SQL function, not a function URL.
-- 4. Clients can no longer insert creative_comments. The app stopped using the table, and the
--    old policy checked only account_id, so a client could attach a comment to another client's
--    ad_id. Staff keep full access.
-- 5. The client "company docs" storage policy is removed. It joined ad_accounts, which clients
--    can no longer read (20261111060001), so it could never pass, and its LIKE match treated _ and
--    % in file names as wildcards.

DROP POLICY IF EXISTS "Client can view linked media_refresh_logs" ON public.media_refresh_logs;

-- A column-level REVOKE does nothing while a table-level SELECT grant exists (see
-- 20261215140001), so remove the table-level grant and grant every column except api_errors.
REVOKE SELECT ON public.media_refresh_logs FROM anon, authenticated;

DO $$
DECLARE
  cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position)
    INTO cols
    FROM information_schema.columns
   WHERE table_schema = 'public'
     AND table_name = 'media_refresh_logs'
     AND column_name <> 'api_errors';

  EXECUTE format('GRANT SELECT (%s) ON public.media_refresh_logs TO anon, authenticated', cols);
END
$$;

UPDATE public.media_refresh_logs
   SET api_errors = regexp_replace(
         api_errors,
         '((access_token|token|key|apikey|api_key|client_secret|fb_exchange_token)=)[^&#[:space:]"'']*',
         '\1[REDACTED]',
         'gi')
 WHERE api_errors ~* '(access_token|fb_exchange_token|client_secret)=[^[&#[:space:]"'']';

DO $$
DECLARE
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
    FOR r IN SELECT jobid FROM cron.job WHERE jobname = 'refresh-thumbnails-rotation' LOOP
      PERFORM cron.unschedule(r.jobid);
    END LOOP;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.trigger_media_refresh();

DROP POLICY IF EXISTS "Client can insert comments" ON public.creative_comments;

DROP POLICY IF EXISTS "Client can read linked company docs" ON storage.objects;
