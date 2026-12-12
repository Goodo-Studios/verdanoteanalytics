-- US-001: the creator tracking table. Ellie's sheet "Creator Production Tracking - 2026" becomes
-- one Verdanote table: one row per creator per asset, her columns in her order, grouped by month
-- like her monthly tabs. Once a creator is client approved, all progress lives here.
--
-- Additive. creator_assignments is a copied table (scripts/dashboard-copy.mjs checksums whole rows)
-- with one row per creator per client, so nothing is added to it. Its only change is a trigger:
-- when an assignment reaches client_approved, a tracking row is started here, pre-filled with the
-- client, asset name (brief_name), creator, email and shipping address. The copy script loads with
-- session_replication_role = replica, so the trigger never fires during a copy.
--
-- Dropdown values are Ellie's (September, November and December tabs), with the sheet's trailing
-- spaces trimmed. Gusto status adds "Need to send to Gusto" / "Sent to Gusto" (the wording the
-- Friday Gusto draft uses) next to her "Sent to tottax".
--
-- Staff (builder and employee) read and write every row; client logins and signed-out visitors
-- get nothing. Contract links are stored as typed and never rewritten.

CREATE TABLE IF NOT EXISTS public.creator_productions (
  id                    uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  month                 text        NOT NULL CHECK (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  client_slug           text        NOT NULL REFERENCES public.clients(slug) ON UPDATE CASCADE,
  clickup_task_id       text        CHECK (clickup_task_id IS NULL OR char_length(clickup_task_id) BETWEEN 1 AND 64),
  asset_name            text        CHECK (asset_name IS NULL OR char_length(asset_name) <= 500),
  creator_id            uuid        REFERENCES public.dashboard_creators(id) ON DELETE SET NULL,
  creator_name          text        CHECK (creator_name IS NULL OR char_length(creator_name) <= 200),
  creator_email         text        CHECK (creator_email IS NULL OR char_length(creator_email) <= 320),
  shipping_address      text        CHECK (shipping_address IS NULL OR char_length(shipping_address) <= 1000),
  contract_link         text        CHECK (contract_link IS NULL OR char_length(contract_link) <= 2000),
  contract_start        date,
  contract_stage        text        CHECK (contract_stage IS NULL OR contract_stage IN ('Onboarding', 'Contract sent', 'Contracted', 'Pending')),
  gusto_status          text        CHECK (gusto_status IS NULL OR gusto_status IN ('Need to send to Gusto', 'Sent to tottax', 'Sent to Gusto', 'In Gusto')),
  theme                 text        CHECK (theme IS NULL OR char_length(theme) <= 500),
  product               text        CHECK (product IS NULL OR char_length(product) <= 500),
  product_tracking      text        CHECK (product_tracking IS NULL OR char_length(product_tracking) <= 2000),
  product_eta           date,
  product_stage         text        CHECK (product_stage IS NULL OR product_stage IN ('Product Requested', 'In transit', 'Delivered', 'DELAY')),
  prop                  text        CHECK (prop IS NULL OR char_length(prop) <= 500),
  prop_tracking         text        CHECK (prop_tracking IS NULL OR char_length(prop_tracking) <= 2000),
  brief_sent            boolean     NOT NULL DEFAULT false,
  upload_link_sent      boolean     NOT NULL DEFAULT false,
  footage_due           date,
  footage_received      date,
  -- Reminder boxes. NULL means "follow the footage due date" (ticked once the day comes);
  -- true or false is Ellie's own tick or untick and wins.
  reminder_3d           boolean,
  reminder_1d           boolean,
  reminder_today        boolean,
  status                text        CHECK (status IS NULL OR status IN ('Shooting', 'footage due', 'needs review', 'sent to queue', 'Stuck/reshoot', 'footage approved')),
  payment               text        CHECK (payment IS NULL OR payment IN ('Form Sent', 'Invoice received', 'Approved', 'Paid')),
  completed             boolean     NOT NULL DEFAULT false,
  notes                 text        CHECK (notes IS NULL OR char_length(notes) <= 4000),
  position              integer     NOT NULL DEFAULT 0,
  creator_assignment_id uuid        REFERENCES public.creator_assignments(id) ON DELETE SET NULL,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  created_by            uuid        DEFAULT auth.uid(),
  updated_by            uuid        DEFAULT auth.uid()
);

CREATE INDEX IF NOT EXISTS creator_productions_month_client_idx ON public.creator_productions (month, client_slug);
CREATE INDEX IF NOT EXISTS creator_productions_client_idx ON public.creator_productions (client_slug);
CREATE INDEX IF NOT EXISTS creator_productions_creator_idx ON public.creator_productions (creator_id);
CREATE INDEX IF NOT EXISTS creator_productions_task_idx ON public.creator_productions (clickup_task_id);
-- One automatic row per assignment; rows typed by hand or imported have no assignment.
CREATE UNIQUE INDEX IF NOT EXISTS creator_productions_assignment_key ON public.creator_productions (creator_assignment_id) WHERE creator_assignment_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.creator_productions_touch()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := coalesce(auth.uid(), NEW.updated_by);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS creator_productions_touch ON public.creator_productions;
CREATE TRIGGER creator_productions_touch BEFORE UPDATE ON public.creator_productions
  FOR EACH ROW EXECUTE FUNCTION public.creator_productions_touch();

ALTER TABLE public.creator_productions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS creator_productions_staff_select ON public.creator_productions;
CREATE POLICY creator_productions_staff_select ON public.creator_productions
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS creator_productions_staff_insert ON public.creator_productions;
CREATE POLICY creator_productions_staff_insert ON public.creator_productions
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS creator_productions_staff_update ON public.creator_productions;
CREATE POLICY creator_productions_staff_update ON public.creator_productions
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS creator_productions_staff_delete ON public.creator_productions;
CREATE POLICY creator_productions_staff_delete ON public.creator_productions
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

REVOKE ALL ON public.creator_productions FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.creator_productions TO authenticated;

COMMENT ON TABLE public.creator_productions IS
  'Creator tracking (Ellie''s sheet): one row per creator per asset, grouped by month. Staff only. Rows start automatically when a creator assignment reaches client_approved.';

-- Start a tracking row when a creator is client approved. SECURITY DEFINER so the row is made
-- whoever moved the stage (staff screen, checked function or service role); it only ever inserts
-- into creator_productions, once per assignment.
CREATE OR REPLACE FUNCTION public.creator_assignment_start_tracking()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.stage = 'client_approved' AND (TG_OP = 'INSERT' OR OLD.stage IS DISTINCT FROM NEW.stage) THEN
    INSERT INTO public.creator_productions (month, client_slug, asset_name, creator_id, creator_name, creator_email, shipping_address, creator_assignment_id)
    SELECT
      CASE WHEN NEW.month ~ '^\d{4}-(0[1-9]|1[0-2])$' THEN NEW.month ELSE to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM') END,
      NEW.client_slug,
      nullif(btrim(NEW.brief_name), ''),
      c.id, c.name, nullif(btrim(c.email), ''), nullif(btrim(c.shipping_address), ''),
      NEW.id
    FROM public.dashboard_creators c
    WHERE c.id = NEW.creator_id
    ON CONFLICT (creator_assignment_id) WHERE creator_assignment_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.creator_assignment_start_tracking() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS creator_assignment_start_tracking ON public.creator_assignments;
CREATE TRIGGER creator_assignment_start_tracking AFTER INSERT OR UPDATE OF stage ON public.creator_assignments
  FOR EACH ROW EXECUTE FUNCTION public.creator_assignment_start_tracking();
