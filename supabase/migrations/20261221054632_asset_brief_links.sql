-- US-007: one brief link per asset that creators and talent open with no login, at
-- www.verdanote.com/brief/<token>. It replaces ClickUp's "print description only".
--
-- Same framework as the other public links (20261116080001_public_links.sql): the page reads
-- through the public-link edge function, which hashes the token and calls the service-only
-- function below. public_link_registry holds the SHA-256 of the token (new link type
-- 'asset_brief'); the token itself sits on the staff-only link row so staff can copy the same
-- link again, as with every other link type.
--
-- What the page gets: the asset's title, its client's name and the brief text (ClickUp's
-- description from os_tasks.description_markdown, falling back to the app's brief column, then
-- ClickUp's plain description). It is read on every load, so a ClickUp edit shows on the next
-- load without a new link. Nothing else of the task leaves the database: no people, hooks, QA
-- list, stuck reason, comments, custom fields or dates.
--
-- No expiry. Revoke stops the link on the next request. Assets are ClickUp tasks referenced by
-- clickup_task_id, so both pipeline_tasks and os_tasks resolve.

-- ---------------------------------------------------------------- link table
CREATE TABLE IF NOT EXISTS public.asset_brief_links (
  id              uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  clickup_task_id text        NOT NULL CHECK (char_length(clickup_task_id) BETWEEN 1 AND 64),
  client_slug     text        REFERENCES public.clients(slug) ON UPDATE CASCADE ON DELETE SET NULL,
  token           text        NOT NULL CHECK (token ~ '^[A-Za-z0-9_-]{32,128}$'),
  revoked         boolean     NOT NULL DEFAULT false,
  revoked_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid        DEFAULT auth.uid()
);
-- One live link per asset; a revoked one stays for the record and a new one can be made.
CREATE UNIQUE INDEX IF NOT EXISTS asset_brief_links_live_task_key ON public.asset_brief_links (clickup_task_id) WHERE NOT revoked;
CREATE UNIQUE INDEX IF NOT EXISTS asset_brief_links_token_key ON public.asset_brief_links (token);

ALTER TABLE public.asset_brief_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asset_brief_links FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.asset_brief_links TO authenticated;

DROP POLICY IF EXISTS asset_brief_links_staff_select ON public.asset_brief_links;
CREATE POLICY asset_brief_links_staff_select ON public.asset_brief_links
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

COMMENT ON TABLE public.asset_brief_links IS
  'Public brief link per ClickUp asset (US-007). Staff only; written through asset_brief_link_for_task and revoke_asset_brief_link. The public page reads through the public-link function.';

-- ---------------------------------------------------------------- registry
ALTER TABLE public.public_link_registry DROP CONSTRAINT IF EXISTS public_link_registry_type_check;
ALTER TABLE public.public_link_registry ADD CONSTRAINT public_link_registry_type_check
  CHECK (link_type IN ('approval_board', 'location_board', 'call_sheet', 'asset_brief'));

DROP TRIGGER IF EXISTS asset_brief_links_registry ON public.asset_brief_links;
CREATE TRIGGER asset_brief_links_registry
  AFTER INSERT OR UPDATE OF token OR DELETE ON public.asset_brief_links
  FOR EACH ROW EXECUTE FUNCTION public.public_link_registry_sync('asset_brief');
ALTER TABLE public.asset_brief_links ENABLE ALWAYS TRIGGER asset_brief_links_registry;

-- ---------------------------------------------------------------- staff functions
-- The live link for an asset, made with the given token when there is none. Staff only.
CREATE OR REPLACE FUNCTION public.asset_brief_link_for_task(p_clickup_task_id text, p_new_token text, p_client_slug text DEFAULT NULL)
RETURNS TABLE (id uuid, clickup_task_id text, token text, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  v_client text;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'builder'::public.app_role) OR public.has_role(auth.uid(), 'employee'::public.app_role)) THEN
    RAISE EXCEPTION 'Only staff can make brief links.' USING ERRCODE = '42501';
  END IF;
  IF coalesce(btrim(p_clickup_task_id), '') = '' THEN
    RAISE EXCEPTION 'An asset (ClickUp task) is required.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.os_tasks o WHERE o.clickup_task_id = p_clickup_task_id)
     AND NOT EXISTS (SELECT 1 FROM public.pipeline_tasks p WHERE p.clickup_task_id = p_clickup_task_id) THEN
    RAISE EXCEPTION 'No ClickUp asset with that id.' USING ERRCODE = 'P0002';
  END IF;

  RETURN QUERY SELECT l.id, l.clickup_task_id, l.token, l.created_at FROM public.asset_brief_links l
    WHERE l.clickup_task_id = p_clickup_task_id AND NOT l.revoked;
  IF FOUND THEN RETURN; END IF;

  IF p_new_token IS NULL OR p_new_token !~ '^[A-Za-z0-9_-]{32,128}$' THEN
    RAISE EXCEPTION 'A link token is required.' USING ERRCODE = '22023';
  END IF;
  v_client := coalesce(
    (SELECT o.client_slug FROM public.os_tasks o WHERE o.clickup_task_id = p_clickup_task_id AND o.client_slug IS NOT NULL LIMIT 1),
    (SELECT p.client_slug FROM public.pipeline_tasks p WHERE p.clickup_task_id = p_clickup_task_id AND p.client_slug IS NOT NULL LIMIT 1),
    (SELECT c.slug FROM public.clients c WHERE c.slug = p_client_slug));

  RETURN QUERY INSERT INTO public.asset_brief_links AS l (clickup_task_id, client_slug, token)
    VALUES (p_clickup_task_id, v_client, p_new_token)
    ON CONFLICT (clickup_task_id) WHERE NOT revoked DO NOTHING
    RETURNING l.id, l.clickup_task_id, l.token, l.created_at;
  IF FOUND THEN RETURN; END IF;
  -- Another staff member made it at the same moment: return theirs.
  RETURN QUERY SELECT l.id, l.clickup_task_id, l.token, l.created_at FROM public.asset_brief_links l
    WHERE l.clickup_task_id = p_clickup_task_id AND NOT l.revoked;
END;
$$;
REVOKE ALL ON FUNCTION public.asset_brief_link_for_task(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_brief_link_for_task(text, text, text) TO authenticated;

-- Turns a link off at once. Staff only.
CREATE OR REPLACE FUNCTION public.revoke_asset_brief_link(p_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT (public.has_role(auth.uid(), 'builder'::public.app_role) OR public.has_role(auth.uid(), 'employee'::public.app_role)) THEN
    RAISE EXCEPTION 'Only staff can revoke brief links.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.asset_brief_links SET revoked = true, revoked_at = now() WHERE id = p_id AND NOT revoked;
  RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_asset_brief_link(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revoke_asset_brief_link(uuid) TO authenticated;

-- ---------------------------------------------------------------- the public read
-- What the brief page shows, by token hash. Service role only (the public-link function).
CREATE OR REPLACE FUNCTION public.public_asset_brief_get(p_token_hash text, p_count_open boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r public.public_link_registry%ROWTYPE;
  l public.asset_brief_links%ROWTYPE;
  v_title text;
  v_brief text;
  v_client text;
BEGIN
  IF p_token_hash IS NULL THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  SELECT * INTO r FROM public.public_link_registry WHERE link_type = 'asset_brief' AND token_hash = p_token_hash;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  SELECT * INTO l FROM public.asset_brief_links WHERE id = r.link_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  IF l.revoked THEN
    RETURN jsonb_build_object('status', 'revoked');
  END IF;

  SELECT o.title,
         coalesce(nullif(btrim(o.description_markdown), ''), nullif(btrim(o.brief), ''), nullif(btrim(o.description), '')),
         coalesce(o.client_slug, l.client_slug)
    INTO v_title, v_brief, v_client
    FROM public.os_tasks o WHERE o.clickup_task_id = l.clickup_task_id
    ORDER BY o.updated_at DESC NULLS LAST LIMIT 1;
  IF v_title IS NULL THEN
    SELECT p.task_name, coalesce(p.client_slug, l.client_slug) INTO v_title, v_client
      FROM public.pipeline_tasks p WHERE p.clickup_task_id = l.clickup_task_id LIMIT 1;
  END IF;
  v_client := coalesce(v_client, l.client_slug);

  IF p_count_open THEN
    UPDATE public.public_link_registry SET open_count = open_count + 1, last_opened_at = now()
     WHERE link_type = 'asset_brief' AND link_id = l.id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'ok',
    'title', coalesce(v_title, ''),
    'client_name', coalesce((SELECT c.name FROM public.clients c WHERE c.slug = v_client), ''),
    'brief', v_brief
  );
END;
$$;
REVOKE ALL ON FUNCTION public.public_asset_brief_get(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_asset_brief_get(text, boolean) TO service_role;
