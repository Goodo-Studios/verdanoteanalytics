-- US-008: shoots linked to assets. A shoot (one calendar day of filming) links to the
-- ClickUp asset(s) being shot, several per shoot, and they may belong to more than one client
-- (a shared studio day). The call sheet, gear list and status automation read this link.
--
-- Additive: one new table and one checked write function. shoots itself is a copied table
-- (scripts/dashboard-copy.mjs checksums whole rows), so nothing on it changes; the link lives
-- here, keyed by shoot_id. Assets are ClickUp tasks referenced by clickup_task_id (pipeline_tasks
-- for the Work tab, os_tasks for the task panel), with the task name cached so an asset that has
-- left the pipeline still shows a name.
--
-- Staff (builder and employee) read and write; client logins and signed-out users get nothing.
-- Removing an asset from a shoot deletes only the link row and never touches ClickUp.

CREATE TABLE IF NOT EXISTS public.shoot_assets (
  id              uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  shoot_id        uuid        NOT NULL REFERENCES public.shoots(id) ON DELETE CASCADE,
  clickup_task_id text        NOT NULL CHECK (char_length(clickup_task_id) BETWEEN 1 AND 64),
  client_slug     text        NOT NULL REFERENCES public.clients(slug) ON DELETE CASCADE,
  asset_name      text        CHECK (asset_name IS NULL OR char_length(asset_name) <= 500),
  position        integer     NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at      timestamptz NOT NULL DEFAULT now(),
  created_by      uuid        DEFAULT auth.uid(),
  CONSTRAINT shoot_assets_shoot_task_key UNIQUE (shoot_id, clickup_task_id)
);

CREATE INDEX IF NOT EXISTS shoot_assets_clickup_task_id_idx ON public.shoot_assets (clickup_task_id);
CREATE INDEX IF NOT EXISTS shoot_assets_client_slug_idx ON public.shoot_assets (client_slug);

ALTER TABLE public.shoot_assets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS shoot_assets_staff_select ON public.shoot_assets;
CREATE POLICY shoot_assets_staff_select ON public.shoot_assets
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS shoot_assets_staff_insert ON public.shoot_assets;
CREATE POLICY shoot_assets_staff_insert ON public.shoot_assets
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS shoot_assets_staff_update ON public.shoot_assets;
CREATE POLICY shoot_assets_staff_update ON public.shoot_assets
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

DROP POLICY IF EXISTS shoot_assets_staff_delete ON public.shoot_assets;
CREATE POLICY shoot_assets_staff_delete ON public.shoot_assets
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'builder'::public.app_role))
      OR (SELECT public.has_role((SELECT auth.uid()), 'employee'::public.app_role)));

REVOKE ALL ON public.shoot_assets FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.shoot_assets TO authenticated;

COMMENT ON TABLE public.shoot_assets IS
  'ClickUp assets (by clickup_task_id) being shot on a shoot. Several per shoot, from one or more clients. Staff only. Deleting a row never touches ClickUp.';

-- Replace a shoot's asset list in one step (the shoot dialog saves the whole picked list).
-- p_assets is a JSON array of {clickup_task_id, client_slug, asset_name}; its order is the
-- position. Runs as the caller, so the staff-only row rules above apply; the explicit check
-- gives a clear 42501 to anyone else. Links not in the new list are removed; ClickUp is not called.
CREATE OR REPLACE FUNCTION public.set_shoot_assets(p_shoot_id uuid, p_assets jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_count integer;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'builder'::public.app_role) OR public.has_role(auth.uid(), 'employee'::public.app_role)) THEN
    RAISE EXCEPTION 'Only staff can link assets to a shoot.' USING ERRCODE = '42501';
  END IF;
  IF p_assets IS NULL OR jsonb_typeof(p_assets) <> 'array' THEN
    RAISE EXCEPTION 'The asset list must be a JSON array.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shoots WHERE id = p_shoot_id) THEN
    RAISE EXCEPTION 'That shoot does not exist.' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_assets) e
    WHERE coalesce(e->>'clickup_task_id', '') = '' OR coalesce(e->>'client_slug', '') = ''
  ) THEN
    RAISE EXCEPTION 'Each asset needs its ClickUp task id and client.' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.shoot_assets sa
  WHERE sa.shoot_id = p_shoot_id
    AND sa.clickup_task_id NOT IN (SELECT e->>'clickup_task_id' FROM jsonb_array_elements(p_assets) e);

  INSERT INTO public.shoot_assets (shoot_id, clickup_task_id, client_slug, asset_name, position)
  SELECT p_shoot_id, x.task_id, x.client_slug, nullif(left(x.asset_name, 500), ''), (x.ord - 1)::int
  FROM (
    SELECT DISTINCT ON (e->>'clickup_task_id')
      e->>'clickup_task_id' AS task_id, e->>'client_slug' AS client_slug, e->>'asset_name' AS asset_name, ord
    FROM jsonb_array_elements(p_assets) WITH ORDINALITY AS t(e, ord)
    ORDER BY e->>'clickup_task_id', ord
  ) x
  ON CONFLICT (shoot_id, clickup_task_id) DO UPDATE
    SET client_slug = excluded.client_slug,
        asset_name = coalesce(excluded.asset_name, public.shoot_assets.asset_name),
        position = excluded.position;

  SELECT count(*)::int INTO v_count FROM public.shoot_assets WHERE shoot_id = p_shoot_id;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.set_shoot_assets(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_shoot_assets(uuid, jsonb) TO authenticated;
