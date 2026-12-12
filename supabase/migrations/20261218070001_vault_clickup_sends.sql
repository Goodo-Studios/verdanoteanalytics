-- Where vault items were sent in ClickUp (US-042).
--
-- push-brief-to-clickup ("vault_send") writes one row per send with the service role: a new asset
-- task made from the item ("task") or the item's link added as a comment on an existing task
-- ("link"). Staff read the rows on the item page. Nobody writes them from the browser.
--
-- A separate table, so inspiration_items itself is not altered.

CREATE TABLE IF NOT EXISTS public.vault_clickup_sends (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     uuid NOT NULL REFERENCES public.inspiration_items(id) ON DELETE CASCADE,
  client_slug text NOT NULL,
  list_id     text NOT NULL,
  list_name   text,
  task_id     text NOT NULL,
  task_name   text,
  task_url    text,
  mode        text NOT NULL CHECK (mode IN ('task', 'link')),
  sent_by     uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  sent_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS vault_clickup_sends_item_idx ON public.vault_clickup_sends (item_id, sent_at DESC);

ALTER TABLE public.vault_clickup_sends ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vault_clickup_sends FROM anon, authenticated;
GRANT SELECT ON public.vault_clickup_sends TO authenticated;
GRANT ALL ON public.vault_clickup_sends TO service_role;

DROP POLICY IF EXISTS vault_clickup_sends_staff_select ON public.vault_clickup_sends;
CREATE POLICY vault_clickup_sends_staff_select ON public.vault_clickup_sends
  FOR SELECT TO authenticated
  USING (
    (SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
    OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role))
  );
