-- US-017: the Rolka upload link inside the brief link.
--
-- Rolka has a "create link" button in each folder. Staff make the link there, copy it and paste it
-- into Verdanote: once per asset (asset_upload_links, set in the task panel) or per creator row on
-- Creators > Tracking (creator_productions.upload_link, which wins over the asset's). No Rolka API.
--
-- The brief page (/brief/<token>, public-link function) then shows an "Upload your footage here"
-- section with that link. A brief link with no upload link shows no such section.
--
-- Copying the brief link from a Tracking row now uses a link of that row's own
-- (asset_brief_links.creator_production_id), so the page can show that creator's upload link and
-- the row can record when the creator first opened it. The asset's own link (task panel) is
-- unchanged: one live link per asset with no row, as before. When the row copied from has an upload
-- link (its own or the asset's), its "Upload link sent" box ticks with the date.
--
-- Additive: one new table, three new columns on creator_productions, one on asset_brief_links, one
-- new function, and the two brief functions replaced with the same signatures. Numbered after creator_productions and
-- asset_brief_links, which it changes.

-- ---------------------------------------------------------------- per asset upload link
CREATE TABLE IF NOT EXISTS public.asset_upload_links (
  clickup_task_id text        NOT NULL PRIMARY KEY CHECK (char_length(clickup_task_id) BETWEEN 1 AND 64),
  upload_link     text        NOT NULL CHECK (char_length(upload_link) <= 2000 AND upload_link ~* '^https?://[^[:space:]]+$'),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      uuid        DEFAULT auth.uid()
);

ALTER TABLE public.asset_upload_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asset_upload_links FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.asset_upload_links TO authenticated;

DROP POLICY IF EXISTS asset_upload_links_staff_all ON public.asset_upload_links;
CREATE POLICY asset_upload_links_staff_all ON public.asset_upload_links
  FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

CREATE OR REPLACE FUNCTION public.asset_upload_links_touch()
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
DROP TRIGGER IF EXISTS asset_upload_links_touch ON public.asset_upload_links;
CREATE TRIGGER asset_upload_links_touch BEFORE UPDATE ON public.asset_upload_links
  FOR EACH ROW EXECUTE FUNCTION public.asset_upload_links_touch();

COMMENT ON TABLE public.asset_upload_links IS
  'Rolka upload link per ClickUp asset (US-017), pasted by staff from Rolka''s "create link". Shown on the asset''s brief link. Staff only.';

-- ---------------------------------------------------------------- per creator row
ALTER TABLE public.creator_productions
  ADD COLUMN IF NOT EXISTS upload_link text CHECK (upload_link IS NULL OR (char_length(upload_link) <= 2000 AND upload_link ~* '^https?://[^[:space:]]+$')),
  ADD COLUMN IF NOT EXISTS upload_link_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS brief_opened_at timestamptz;

COMMENT ON COLUMN public.creator_productions.upload_link IS 'Rolka upload link for this creator (US-017). Wins over the asset''s upload link on the brief page.';
COMMENT ON COLUMN public.creator_productions.upload_link_sent_at IS 'When a brief link with an upload link was first copied from this row (US-017).';
COMMENT ON COLUMN public.creator_productions.brief_opened_at IS 'When the creator first opened this row''s brief link (US-017).';

-- ---------------------------------------------------------------- row links
ALTER TABLE public.asset_brief_links
  ADD COLUMN IF NOT EXISTS creator_production_id uuid REFERENCES public.creator_productions(id) ON DELETE CASCADE;

-- The asset's own link stays one live link per asset; a row has at most one live link of its own.
DROP INDEX IF EXISTS public.asset_brief_links_live_task_key;
CREATE UNIQUE INDEX IF NOT EXISTS asset_brief_links_live_task_key ON public.asset_brief_links (clickup_task_id) WHERE NOT revoked AND creator_production_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS asset_brief_links_live_row_key ON public.asset_brief_links (creator_production_id) WHERE NOT revoked AND creator_production_id IS NOT NULL;

-- The asset's own link, unchanged except that row links are left out.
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
    WHERE l.clickup_task_id = p_clickup_task_id AND NOT l.revoked AND l.creator_production_id IS NULL;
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
    ON CONFLICT (clickup_task_id) WHERE NOT revoked AND creator_production_id IS NULL DO NOTHING
    RETURNING l.id, l.clickup_task_id, l.token, l.created_at;
  IF FOUND THEN RETURN; END IF;
  -- Another staff member made it at the same moment: return theirs.
  RETURN QUERY SELECT l.id, l.clickup_task_id, l.token, l.created_at FROM public.asset_brief_links l
    WHERE l.clickup_task_id = p_clickup_task_id AND NOT l.revoked AND l.creator_production_id IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.asset_brief_link_for_task(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asset_brief_link_for_task(text, text, text) TO authenticated;

-- The brief link of one Tracking row, made with the given token when it has none (or when the row
-- was moved to another asset, which turns the old one off). When the row or its asset has an upload
-- link, copying it ticks "Upload link sent" with the date (the first date is kept). Staff only.
CREATE OR REPLACE FUNCTION public.creator_production_brief_link(p_row_id uuid, p_new_token text)
RETURNS TABLE (id uuid, clickup_task_id text, token text, created_at timestamptz, upload_link text, upload_link_sent_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
  r public.creator_productions%ROWTYPE;
  v_link public.asset_brief_links%ROWTYPE;
  v_upload text;
  v_sent timestamptz;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'builder'::public.app_role) OR public.has_role(auth.uid(), 'employee'::public.app_role)) THEN
    RAISE EXCEPTION 'Only staff can make brief links.' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO r FROM public.creator_productions cp WHERE cp.id = p_row_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That tracking row is gone.' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(btrim(r.clickup_task_id), '') = '' THEN
    RAISE EXCEPTION 'Link the row to its asset first.' USING ERRCODE = '22023';
  END IF;

  -- A row moved to another asset gets a new link; the old one stops.
  UPDATE public.asset_brief_links l SET revoked = true, revoked_at = now()
   WHERE l.creator_production_id = r.id AND NOT l.revoked AND l.clickup_task_id IS DISTINCT FROM r.clickup_task_id;

  SELECT * INTO v_link FROM public.asset_brief_links l WHERE l.creator_production_id = r.id AND NOT l.revoked;
  IF NOT FOUND THEN
    IF p_new_token IS NULL OR p_new_token !~ '^[A-Za-z0-9_-]{32,128}$' THEN
      RAISE EXCEPTION 'A link token is required.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.asset_brief_links AS l (clickup_task_id, client_slug, token, creator_production_id)
      VALUES (r.clickup_task_id, r.client_slug, p_new_token, r.id)
      RETURNING * INTO v_link;
  END IF;

  v_upload := coalesce(nullif(btrim(r.upload_link), ''),
    (SELECT u.upload_link FROM public.asset_upload_links u WHERE u.clickup_task_id = r.clickup_task_id));
  v_sent := r.upload_link_sent_at;
  IF v_upload IS NOT NULL THEN
    v_sent := coalesce(r.upload_link_sent_at, now());
    UPDATE public.creator_productions cp SET upload_link_sent = true, upload_link_sent_at = v_sent WHERE cp.id = r.id;
  END IF;

  RETURN QUERY SELECT v_link.id, v_link.clickup_task_id, v_link.token, v_link.created_at, v_upload, v_sent;
END;
$$;
REVOKE ALL ON FUNCTION public.creator_production_brief_link(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.creator_production_brief_link(uuid, text) TO authenticated;

-- ---------------------------------------------------------------- the public read
-- As before, plus upload_link (the row's, else the asset's, else null). Opening a row's link
-- records the first open on that row. Service role only (the public-link function).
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
  v_upload text;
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

  IF l.creator_production_id IS NOT NULL THEN
    SELECT nullif(btrim(cp.upload_link), '') INTO v_upload FROM public.creator_productions cp WHERE cp.id = l.creator_production_id;
  END IF;
  v_upload := coalesce(v_upload, (SELECT u.upload_link FROM public.asset_upload_links u WHERE u.clickup_task_id = l.clickup_task_id));

  IF p_count_open THEN
    UPDATE public.public_link_registry SET open_count = open_count + 1, last_opened_at = now()
     WHERE link_type = 'asset_brief' AND link_id = l.id;
    IF l.creator_production_id IS NOT NULL THEN
      UPDATE public.creator_productions SET brief_opened_at = now()
       WHERE id = l.creator_production_id AND brief_opened_at IS NULL;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', 'ok',
    'title', coalesce(v_title, ''),
    'client_name', coalesce((SELECT c.name FROM public.clients c WHERE c.slug = v_client), ''),
    'brief', v_brief,
    'upload_link', v_upload
  );
END;
$$;
REVOKE ALL ON FUNCTION public.public_asset_brief_get(text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.public_asset_brief_get(text, boolean) TO service_role;
