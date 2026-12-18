-- US-022: shipment watcher. Once a day the shipment-watch function asks a carrier tracking service
-- about every open shipment that has a tracking number, and the team gets one Slack alert per
-- status change (also shown in the app).
--
-- Adds:
--   shipment_tracking.carrier_checked_at / carrier_check_error   when the watcher last looked, and the
--                                                                 error it logged if the carrier lookup failed
--   shipment_status_events                                        one row per status change the watcher made
--                                                                 (client, contents, old and new status) and
--                                                                 what happened to its Slack alert
--   shipment_watch_apply(...)                                     service only: records one successful check,
--                                                                 changes the status and writes the event in
--                                                                 one transaction
--   shipment_watch_record_error(...)                              service only: logs a carrier error on the shipment
--   cron job shipment-watch-daily                                 15:00 UTC, calls the shipment-watch function with
--                                                                 the service role key from the Vault (production
--                                                                 only: scripts/staging-lockdown.sql removes every
--                                                                 cron job after each staging deploy)
--
-- Rules the database holds, whatever the function does:
--   - 'Creator confirmed received' is never overwritten;
--   - a shipment with no tracking number is never changed;
--   - delivered shipments are final.
-- Staff read the events; nothing is written from the browser.
-- Tests: supabase/tests/shipment_watch_test.sql.

ALTER TABLE public.shipment_tracking
  ADD COLUMN IF NOT EXISTS carrier_checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS carrier_check_error text CHECK (carrier_check_error IS NULL OR char_length(carrier_check_error) <= 300);

CREATE TABLE IF NOT EXISTS public.shipment_status_events (
  id          uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  shipment_id uuid        REFERENCES public.shipment_tracking(id) ON DELETE SET NULL,
  client_slug text        NOT NULL,
  client_name text,
  contents    text,
  recipient   text,
  old_status  text        NOT NULL,
  new_status  text        NOT NULL,
  eta         date,
  -- pending: not sent yet; posted: in Slack; not_configured: the token, channel or switch was off
  -- (never sent later, so turning Slack on does not flood the channel); failed: Slack refused it.
  slack_state text        NOT NULL DEFAULT 'pending' CHECK (slack_state IN ('pending', 'posted', 'not_configured', 'failed')),
  slack_error text        CHECK (slack_error IS NULL OR char_length(slack_error) <= 100),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shipment_status_events_created_idx ON public.shipment_status_events (created_at DESC);
CREATE INDEX IF NOT EXISTS shipment_status_events_unsent_idx ON public.shipment_status_events (created_at) WHERE slack_state IN ('pending', 'failed');

ALTER TABLE public.shipment_status_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shipment_status_events_staff_select ON public.shipment_status_events;
CREATE POLICY shipment_status_events_staff_select ON public.shipment_status_events
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

REVOKE ALL ON public.shipment_status_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.shipment_status_events TO authenticated;
GRANT ALL ON public.shipment_status_events TO service_role;

COMMENT ON TABLE public.shipment_status_events IS
  'Status changes made by the daily shipment watcher (US-022): who, what, old and new status, and the fate of the Slack alert. Staff read; written by the service role only.';

-- One successful carrier check. p_status NULL means the carrier gave no usable status yet (the
-- shipment keeps its status). Returns the event as jsonb when the status changed, else a small
-- jsonb saying why nothing changed.
CREATE OR REPLACE FUNCTION public.shipment_watch_apply(p_id uuid, p_status text, p_eta date, p_delivered date)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.shipment_tracking%ROWTYPE;
  v_client text;
  v_contents text;
  v_recipient text;
  v_event uuid;
BEGIN
  IF p_status IS NOT NULL AND p_status NOT IN ('In transit', 'Out for delivery', 'Delivered', 'Exception') THEN
    RAISE EXCEPTION 'shipment_watch_apply: status % is not one the watcher may set', p_status;
  END IF;

  SELECT * INTO r FROM public.shipment_tracking WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('changed', false, 'reason', 'missing');
  END IF;
  IF r.tracking_number IS NULL THEN
    RETURN jsonb_build_object('changed', false, 'reason', 'no_tracking');
  END IF;
  IF r.status IN ('Creator confirmed received', 'Delivered') THEN
    RETURN jsonb_build_object('changed', false, 'reason', 'final');
  END IF;

  IF p_status IS NULL OR p_status = r.status THEN
    UPDATE public.shipment_tracking
       SET carrier_checked_at = now(), carrier_check_error = NULL,
           eta = coalesce(p_eta, eta)
     WHERE id = p_id;
    RETURN jsonb_build_object('changed', false, 'reason', 'no_change');
  END IF;

  UPDATE public.shipment_tracking
     SET status = p_status,
         eta = coalesce(p_eta, eta),
         delivered_at = CASE WHEN p_status = 'Delivered' THEN coalesce(p_delivered, delivered_at) ELSE delivered_at END,
         carrier_checked_at = now(),
         carrier_check_error = NULL
   WHERE id = p_id;

  SELECT c.name INTO v_client FROM public.clients c WHERE c.slug = r.client_slug;
  IF r.lane = 'creator' THEN
    SELECT cp.creator_name, coalesce(nullif(btrim(r.description), ''), nullif(btrim(cp.asset_name), ''), r.item)
      INTO v_recipient, v_contents
      FROM public.creator_productions cp WHERE cp.id = r.creator_production_id;
    v_contents := coalesce(v_contents, nullif(btrim(r.description), ''), r.item);
    v_contents := r.item || ': ' || v_contents;
  ELSE
    v_recipient := 'Goodo studio';
    SELECT coalesce(nullif(btrim(r.description), ''), ss.description) INTO v_contents
      FROM public.studio_shipments ss WHERE ss.id = r.studio_shipment_id;
    v_contents := coalesce(v_contents, nullif(btrim(r.description), ''), 'studio shipment');
  END IF;

  INSERT INTO public.shipment_status_events (shipment_id, client_slug, client_name, contents, recipient, old_status, new_status, eta)
  VALUES (r.id, r.client_slug, coalesce(v_client, r.client_slug), left(v_contents, 300), v_recipient, r.status, p_status, coalesce(p_eta, r.eta))
  RETURNING id INTO v_event;

  RETURN jsonb_build_object('changed', true, 'event_id', v_event);
END;
$$;

-- A carrier error, kept on the shipment so the Shipments page can show it.
CREATE OR REPLACE FUNCTION public.shipment_watch_record_error(p_id uuid, p_error text)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.shipment_tracking
     SET carrier_checked_at = now(), carrier_check_error = left(coalesce(nullif(btrim(p_error), ''), 'Carrier lookup failed'), 300)
   WHERE id = p_id;
$$;

REVOKE ALL ON FUNCTION public.shipment_watch_apply(uuid, text, date, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.shipment_watch_record_error(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shipment_watch_apply(uuid, text, date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.shipment_watch_record_error(uuid, text) TO service_role;

-- ------------------------------------------------------------------ the daily schedule

CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT jobid FROM cron.job WHERE jobname = 'shipment-watch-daily' LOOP
    PERFORM cron.unschedule(r.jobid);
  END LOOP;
END;
$$;

SELECT cron.schedule(
  'shipment-watch-daily',
  '0 15 * * *',
  $$
    select net.http_post(
      url     := 'https://gwyxaqoaldnaavkjqquv.supabase.co/functions/v1/shipment-watch',
      headers := json_build_object(
        'Authorization',
        'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'service_role_key'
          limit 1
        ),
        'Content-Type', 'application/json'
      )::jsonb,
      body    := '{}'::jsonb
    )
  $$
);

-- Verify after applying:
--   select jobname, schedule, active from cron.job where jobname = 'shipment-watch-daily';
