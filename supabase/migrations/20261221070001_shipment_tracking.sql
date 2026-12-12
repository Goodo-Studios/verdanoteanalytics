-- US-021: shipment tracking fields in one place. Creator and studio shipments keep carrier,
-- tracking number, status, ETA and delivered date in one table, with a "No tracking yet" state and
-- a "Creator confirmed received" path that needs no tracking number.
--
-- Additive: a new table and its triggers. studio_shipments and creator_assignments are copied by
-- scripts/dashboard-copy.mjs, so neither is altered; a tracking record points at a studio shipment
-- (studio lane) or at a creator tracking row (creator_productions, creator lane) instead.
--
-- A creator shipment linked to a tracking row as its product writes that row's product tracking,
-- ETA and product stage; linked as its prop it writes prop tracking. The tracking page shows
-- those cells as coming from the shipment.
--
-- Staff (builder and employee) read and write every row; client logins and signed-out visitors
-- get nothing.

CREATE TABLE IF NOT EXISTS public.shipment_tracking (
  id                    uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  lane                  text        NOT NULL CHECK (lane IN ('creator', 'studio')),
  client_slug           text        NOT NULL REFERENCES public.clients(slug) ON UPDATE CASCADE,
  creator_production_id uuid        REFERENCES public.creator_productions(id) ON DELETE SET NULL,
  item                  text        NOT NULL DEFAULT 'product' CHECK (item IN ('product', 'prop')),
  studio_shipment_id    uuid        REFERENCES public.studio_shipments(id) ON DELETE CASCADE,
  description           text        CHECK (description IS NULL OR char_length(description) <= 300),
  -- NULL: the app works the carrier out from the tracking number's format (most of the time only
  -- the number is known). Set it only to override the detection.
  carrier               text        CHECK (carrier IS NULL OR carrier IN ('UPS', 'USPS', 'FedEx', 'DHL', 'OnTrac', 'Amazon', 'SPX', 'CIRRO', 'Canada Post', 'Other')),
  tracking_number       text        CHECK (tracking_number IS NULL OR char_length(tracking_number) BETWEEN 1 AND 100),
  status                text        NOT NULL DEFAULT 'No tracking yet'
                                    CHECK (status IN ('No tracking yet', 'In transit', 'Out for delivery', 'Delivered', 'Exception', 'Creator confirmed received')),
  eta                   date,
  delivered_at          date,
  status_changed_at     timestamptz NOT NULL DEFAULT now(),
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid        DEFAULT auth.uid(),
  updated_by            uuid        DEFAULT auth.uid(),
  CONSTRAINT shipment_tracking_lane_link CHECK (
    (lane = 'creator' AND studio_shipment_id IS NULL)
    OR (lane = 'studio' AND creator_production_id IS NULL)
  ),
  CONSTRAINT shipment_tracking_creator_confirmed_lane CHECK (status <> 'Creator confirmed received' OR lane = 'creator')
);

CREATE INDEX IF NOT EXISTS shipment_tracking_client_idx ON public.shipment_tracking (client_slug);
CREATE INDEX IF NOT EXISTS shipment_tracking_status_idx ON public.shipment_tracking (status, status_changed_at);
-- One product and one prop shipment per creator tracking row; one record per studio shipment.
CREATE UNIQUE INDEX IF NOT EXISTS shipment_tracking_production_item_key ON public.shipment_tracking (creator_production_id, item) WHERE creator_production_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS shipment_tracking_studio_key ON public.shipment_tracking (studio_shipment_id) WHERE studio_shipment_id IS NOT NULL;

-- Before each write: blank tracking numbers become NULL, a status change is timestamped, and a
-- delivery ("Delivered" or "Creator confirmed received") without a date is dated today.
CREATE OR REPLACE FUNCTION public.shipment_tracking_before_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.tracking_number := nullif(btrim(NEW.tracking_number), '');
  IF TG_OP = 'UPDATE' THEN
    NEW.updated_at := now();
    NEW.updated_by := coalesce(auth.uid(), NEW.updated_by);
    IF NEW.status IS DISTINCT FROM OLD.status THEN
      NEW.status_changed_at := now();
    END IF;
  END IF;
  IF NEW.status IN ('Delivered', 'Creator confirmed received') AND NEW.delivered_at IS NULL THEN
    NEW.delivered_at := (now() AT TIME ZONE 'America/Los_Angeles')::date;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipment_tracking_before_write ON public.shipment_tracking;
CREATE TRIGGER shipment_tracking_before_write BEFORE INSERT OR UPDATE ON public.shipment_tracking
  FOR EACH ROW EXECUTE FUNCTION public.shipment_tracking_before_write();

-- The product stage a creator tracking row shows for a shipment status (Ellie's dropdown values).
CREATE OR REPLACE FUNCTION public.shipment_tracking_product_stage(p_status text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE p_status
    WHEN 'No tracking yet' THEN 'Product Requested'
    WHEN 'In transit' THEN 'In transit'
    WHEN 'Out for delivery' THEN 'In transit'
    WHEN 'Delivered' THEN 'Delivered'
    WHEN 'Creator confirmed received' THEN 'Delivered'
    WHEN 'Exception' THEN 'DELAY'
  END;
$$;

-- After each write: copy the shipment onto its creator tracking row. Runs as the caller (staff
-- can write creator_productions), so the row rules still decide.
CREATE OR REPLACE FUNCTION public.shipment_tracking_sync_production()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_tracking text;
BEGIN
  IF NEW.creator_production_id IS NULL THEN
    RETURN NEW;
  END IF;
  v_tracking := CASE
    WHEN NEW.tracking_number IS NULL THEN NEW.status
    WHEN NEW.carrier IS NULL OR NEW.carrier = 'Other' THEN NEW.tracking_number
    ELSE NEW.carrier || ' ' || NEW.tracking_number
  END;
  IF NEW.item = 'product' THEN
    UPDATE public.creator_productions
       SET product_tracking = v_tracking,
           product_eta = NEW.eta,
           product_stage = public.shipment_tracking_product_stage(NEW.status)
     WHERE id = NEW.creator_production_id;
  ELSE
    UPDATE public.creator_productions
       SET prop_tracking = v_tracking
     WHERE id = NEW.creator_production_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS shipment_tracking_sync_production ON public.shipment_tracking;
CREATE TRIGGER shipment_tracking_sync_production AFTER INSERT OR UPDATE ON public.shipment_tracking
  FOR EACH ROW EXECUTE FUNCTION public.shipment_tracking_sync_production();

ALTER TABLE public.shipment_tracking ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shipment_tracking_staff_select ON public.shipment_tracking;
CREATE POLICY shipment_tracking_staff_select ON public.shipment_tracking
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS shipment_tracking_staff_insert ON public.shipment_tracking;
CREATE POLICY shipment_tracking_staff_insert ON public.shipment_tracking
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS shipment_tracking_staff_update ON public.shipment_tracking;
CREATE POLICY shipment_tracking_staff_update ON public.shipment_tracking
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS shipment_tracking_staff_delete ON public.shipment_tracking;
CREATE POLICY shipment_tracking_staff_delete ON public.shipment_tracking
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

REVOKE ALL ON public.shipment_tracking FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shipment_tracking TO authenticated;
REVOKE ALL ON FUNCTION public.shipment_tracking_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.shipment_tracking_sync_production() FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.shipment_tracking IS
  'Shipment tracking (US-021): carrier, tracking number, status, ETA and delivered date for creator and studio shipments. Creator shipments linked to a creator_productions row write its product (or prop) tracking, ETA and stage. Staff only.';
