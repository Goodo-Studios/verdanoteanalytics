-- US-003: whitelisting in Creators > Tracking. Ellie's "Whitelisted Creators" tab becomes one
-- Verdanote table: one row per creator per whitelisted ad, with her columns (brand, creator, email,
-- contract link, link to content, ad code, date of whitelist, contract start, contract stage, Gusto
-- status, payment terms, whitelist end date, follow up on, payment) plus renewal notes (her
-- unlabeled last column).
--
-- Additive: a new table only. Nothing copied by scripts/dashboard-copy.mjs is altered.
-- Payment terms are stored as typed (for example "$150/month"); nothing computes them.
-- Dropdown values are the same lists creator_productions uses (US-001).
--
-- import_key marks a row that came from the sheet (scripts/import-creator-tracking.mjs). It is
-- unique, so running the import again adds nothing and never overwrites edits made here.
-- Rows added by hand have no import_key.
--
-- Staff (builder and employee) read and write every row; client logins and signed-out visitors
-- get nothing.

CREATE TABLE IF NOT EXISTS public.creator_whitelisting (
  id               uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  client_slug      text        NOT NULL REFERENCES public.clients(slug) ON UPDATE CASCADE,
  creator_id       uuid        REFERENCES public.dashboard_creators(id) ON DELETE SET NULL,
  creator_name     text        CHECK (creator_name IS NULL OR char_length(creator_name) <= 200),
  creator_email    text        CHECK (creator_email IS NULL OR char_length(creator_email) <= 320),
  contract_link    text        CHECK (contract_link IS NULL OR char_length(contract_link) <= 2000),
  content_link     text        CHECK (content_link IS NULL OR char_length(content_link) <= 2000),
  ad_code          text        CHECK (ad_code IS NULL OR char_length(ad_code) <= 500),
  whitelist_start  date,
  whitelist_end    date,
  follow_up_on     date,
  contract_start   date,
  contract_stage   text        CHECK (contract_stage IS NULL OR contract_stage IN ('Onboarding', 'Contract sent', 'Contracted', 'Pending')),
  gusto_status     text        CHECK (gusto_status IS NULL OR gusto_status IN ('Need to send to Gusto', 'Sent to tottax', 'Sent to Gusto', 'In Gusto')),
  payment_terms    text        CHECK (payment_terms IS NULL OR char_length(payment_terms) <= 500),
  payment          text        CHECK (payment IS NULL OR payment IN ('Form Sent', 'Invoice received', 'Approved', 'Paid')),
  renewal_notes    text        CHECK (renewal_notes IS NULL OR char_length(renewal_notes) <= 4000),
  import_key       text        CHECK (import_key IS NULL OR char_length(import_key) <= 1000),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  created_by       uuid        DEFAULT auth.uid(),
  updated_by       uuid        DEFAULT auth.uid()
);

CREATE INDEX IF NOT EXISTS creator_whitelisting_client_idx ON public.creator_whitelisting (client_slug);
CREATE INDEX IF NOT EXISTS creator_whitelisting_creator_idx ON public.creator_whitelisting (creator_id);
CREATE UNIQUE INDEX IF NOT EXISTS creator_whitelisting_import_key ON public.creator_whitelisting (import_key);

-- Same touch as creator_productions: updated_at and who made the change.
DROP TRIGGER IF EXISTS creator_whitelisting_touch ON public.creator_whitelisting;
CREATE TRIGGER creator_whitelisting_touch BEFORE UPDATE ON public.creator_whitelisting
  FOR EACH ROW EXECUTE FUNCTION public.creator_productions_touch();

ALTER TABLE public.creator_whitelisting ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS creator_whitelisting_staff_select ON public.creator_whitelisting;
CREATE POLICY creator_whitelisting_staff_select ON public.creator_whitelisting
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS creator_whitelisting_staff_insert ON public.creator_whitelisting;
CREATE POLICY creator_whitelisting_staff_insert ON public.creator_whitelisting
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS creator_whitelisting_staff_update ON public.creator_whitelisting;
CREATE POLICY creator_whitelisting_staff_update ON public.creator_whitelisting
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS creator_whitelisting_staff_delete ON public.creator_whitelisting;
CREATE POLICY creator_whitelisting_staff_delete ON public.creator_whitelisting
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

REVOKE ALL ON public.creator_whitelisting FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.creator_whitelisting TO authenticated;

COMMENT ON TABLE public.creator_whitelisting IS
  'Whitelisted creators (Ellie''s "Whitelisted Creators" tab): one row per creator per whitelisted ad. Staff only. import_key is set on rows imported from the sheet so a re-import adds nothing.';
