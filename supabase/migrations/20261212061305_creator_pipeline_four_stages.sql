-- US-018: the creator pipeline has four stages: Applied (stored as 'sourced'), Shortlisted,
-- Strategist approved and Client approved. Everything after client approval is tracked in
-- Creators > Tracking (creator_productions), the way Ellie runs her sheet.
--
-- Additive. 'strategist_approved' joins the stage check; every old value stays valid, so no row
-- is rewritten or deleted. Creators in the old after-approval stages (contract_sent, shooting,
-- completed and so on) show under Client approved on the board; outreach_sent and interested
-- show under Applied, as before.
--
-- 1. creator_assignments.stage accepts 'strategist_approved' (19 values).
-- 2. The stage rule that sets the next follow-up covers the new steps: Shortlisted and
--    Strategist approved each get a follow-up two days out. The old stages keep their offsets.
-- 3. Client approval boards (public links) also show creators at Strategist approved, so moving
--    a creator to that stage keeps them in front of the client. Shortlisted creators stay on the
--    boards as before. Actor boards are unchanged.
-- 4. add_creator_assignment_to_tracking: "Add to tracking" on the pipeline. Puts a
--    client-approved creator on the tracking table for one ClickUp asset: fills in the row the
--    database started at client approval if it has no asset yet, otherwise adds a row. Refuses a
--    second row for the same creator and asset. Runs as the caller, so the staff-only row rules on
--    creator_productions apply as well as the explicit staff check.

-- ---------------------------------------------------------------- 1. stage check
ALTER TABLE public.creator_assignments DROP CONSTRAINT IF EXISTS creator_assignments_stage_check;
ALTER TABLE public.creator_assignments ADD CONSTRAINT creator_assignments_stage_check CHECK (stage = ANY (ARRAY[
  'sourced'::text, 'outreach_sent'::text, 'interested'::text, 'shortlisted'::text, 'strategist_approved'::text,
  'client_approved'::text, 'details_collected'::text, 'contract_sent'::text, 'contract_signed'::text,
  'product_shipped'::text, 'brief_sent'::text, 'product_delivered'::text, 'shooting'::text,
  'footage_delivered'::text, 'invoice_received'::text, 'payment_logged'::text, 'completed'::text,
  'declined'::text, 'passed'::text]));

-- ---------------------------------------------------------------- 2. follow-up stage rule
CREATE OR REPLACE FUNCTION public.stage_follow_up_offset_days(p_stage text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select case p_stage
    when 'shortlisted'         then 2
    when 'strategist_approved' then 2
    when 'contract_sent'       then 2
    when 'contract_signed'     then 2
    when 'product_shipped'     then 5
    when 'brief_sent'          then 3
    when 'product_delivered'   then 3
    else null
  end::integer;
$function$;
revoke all on function public.stage_follow_up_offset_days(p_stage text) from public, anon, authenticated;
grant execute on function public.stage_follow_up_offset_days(p_stage text) to authenticated;

-- ---------------------------------------------------------------- 3. client approval boards
-- Same bodies as 20261116080001_public_links.sql, with 'strategist_approved' added to the
-- creator stage lists only.
create or replace function public.public_board_get(
  p_token_hash text,
  p_board_type text,
  p_count_open boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.approval_boards%rowtype;
  v_client_name text;
  v_payload jsonb;
begin
  if p_token_hash is null or p_board_type not in ('creators', 'actors') then
    return jsonb_build_object('status', 'not_found');
  end if;

  select ab.* into b
  from public.public_link_registry r
  join public.approval_boards ab on ab.id = r.link_id
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash and ab.board_type = p_board_type;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if b.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  if now() > b.expires_at then
    return jsonb_build_object('status', 'expired');
  end if;

  if p_count_open then
    update public.public_link_registry
       set open_count = open_count + 1, last_opened_at = now()
     where link_type = 'approval_board' and link_id = b.id;
  end if;

  select name into v_client_name from public.clients where slug = b.client_slug;

  if p_board_type = 'creators' then
    v_payload := coalesce((
      select jsonb_agg(jsonb_build_object(
        'assignment_id', ca.id,
        'name', c.name,
        'filming_location_photos', coalesce((
          select jsonb_agg(jsonb_build_object('id', cfl.id, 'label', cfl.label) order by cfl.sort_order, cfl.id)
          from public.creator_filming_locations cfl where cfl.creator_id = c.id
        ), '[]'::jsonb),
        'family_pet_photos', coalesce((
          select jsonb_agg(jsonb_build_object('id', cp.id, 'category', cp.category, 'caption', cp.caption)
                           order by cp.sort_order, cp.created_at, cp.id)
          from public.creator_photos cp where cp.creator_id = c.id
        ), '[]'::jsonb),
        'videos', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', cv.id, 'title', cv.title, 'format', cv.format,
            'video_path', cv.storage_path, 'thumbnail_path', cv.thumbnail_path
          ) order by cv.sort_order, cv.id)
          from public.creator_videos cv where cv.creator_id = c.id
        ), '[]'::jsonb),
        'vote', v.vote
      ) order by c.name, ca.id)
      from public.creator_assignments ca
      join public.dashboard_creators c on c.id = ca.creator_id
      left join public.approval_votes v on v.board_id = b.id and v.assignment_id = ca.id
      where ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'strategist_approved', 'client_approved')
    ), '[]'::jsonb);
  else
    v_payload := coalesce((
      select jsonb_agg(jsonb_build_object(
        'assignment_id', aa.id,
        'name', a.name,
        'gender', a.gender,
        'age_range', a.age_range,
        'headshot_path', nullif(a.headshot_path, ''),
        'videos', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', av.id, 'title', av.title,
            'video_path', av.storage_path, 'thumbnail_path', av.thumbnail_path
          ) order by av.sort_order, av.id)
          from public.actor_videos av where av.actor_id = a.id
        ), '[]'::jsonb),
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('id', ap.id, 'caption', ap.caption) order by ap.sort_order, ap.created_at, ap.id)
          from public.actor_photos ap where ap.actor_id = a.id
        ), '[]'::jsonb),
        'social_url', case
          when a.social_url ~* '^[a-z][a-z0-9+.-]*:' and a.social_url !~* '^https?://' then null
          else nullif(btrim(a.social_url), '') end,
        'additional_social_url', case
          when a.additional_social_url ~* '^[a-z][a-z0-9+.-]*:' and a.additional_social_url !~* '^https?://' then null
          else nullif(btrim(a.additional_social_url), '') end,
        'vote', v.vote
      ) order by a.name, aa.id)
      from public.actor_assignments aa
      join public.actors a on a.id = aa.actor_id
      left join public.actor_approval_votes v on v.board_id = b.id and v.assignment_id = aa.id
      where aa.client_slug = b.client_slug and aa.stage in ('shortlisted', 'client_approved')
    ), '[]'::jsonb);
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'board_type', p_board_type,
    'client_name', coalesce(v_client_name, ''),
    'expires_at', b.expires_at,
    'people', v_payload
  );
end;
$$;
revoke all on function public.public_board_get(text, text, boolean) from public, anon, authenticated;
grant execute on function public.public_board_get(text, text, boolean) to service_role;

create or replace function public.public_board_vote(
  p_token_hash text,
  p_board_type text,
  p_assignment_id uuid,
  p_vote text,
  p_voted_by text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.approval_boards%rowtype;
  v_voted_by text;
begin
  if p_token_hash is null or p_board_type not in ('creators', 'actors') then
    return 'not_found';
  end if;
  select ab.* into b
  from public.public_link_registry r
  join public.approval_boards ab on ab.id = r.link_id
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash and ab.board_type = p_board_type;
  if not found then
    return 'not_found';
  end if;
  if b.revoked then
    return 'revoked';
  end if;
  if now() > b.expires_at then
    return 'expired';
  end if;
  if p_vote is null or p_vote not in ('up', 'down') or p_assignment_id is null then
    return 'invalid';
  end if;

  -- A decorative label: control characters become spaces, runs of space collapse, trimmed,
  -- cut to 40 characters. Truncated, never rejected, so a vote is not lost over it.
  v_voted_by := left(nullif(btrim(regexp_replace(
    regexp_replace(coalesce(p_voted_by, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g')), ''), 40);

  if p_board_type = 'creators' then
    if not exists (
      select 1 from public.creator_assignments ca
      where ca.id = p_assignment_id and ca.client_slug = b.client_slug
        and (ca.stage in ('shortlisted', 'strategist_approved', 'client_approved')
             or exists (select 1 from public.approval_votes v where v.board_id = b.id and v.assignment_id = ca.id))
    ) then
      return 'invalid';
    end if;
    insert into public.approval_votes (board_id, assignment_id, vote, voted_by)
    values (b.id, p_assignment_id, p_vote, v_voted_by)
    on conflict (board_id, assignment_id)
    do update set vote = excluded.vote, voted_at = now(), voted_by = excluded.voted_by;
  else
    if not exists (
      select 1 from public.actor_assignments aa
      where aa.id = p_assignment_id and aa.client_slug = b.client_slug
        and (aa.stage in ('shortlisted', 'client_approved')
             or exists (select 1 from public.actor_approval_votes v where v.board_id = b.id and v.assignment_id = aa.id))
    ) then
      return 'invalid';
    end if;
    insert into public.actor_approval_votes (board_id, assignment_id, vote, voted_by)
    values (b.id, p_assignment_id, p_vote, v_voted_by)
    on conflict (board_id, assignment_id)
    do update set vote = excluded.vote, voted_at = now(), voted_by = excluded.voted_by;
  end if;
  return 'ok';
end;
$$;
revoke all on function public.public_board_vote(text, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.public_board_vote(text, text, uuid, text, text) to service_role;

create or replace function public.public_board_media(
  p_token_hash text,
  p_board_type text,
  p_kind text,
  p_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.approval_boards%rowtype;
  v_path text;
  v_bucket text;
begin
  if p_token_hash is null or p_board_type not in ('creators', 'actors') or p_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select ab.* into b
  from public.public_link_registry r
  join public.approval_boards ab on ab.id = r.link_id
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash and ab.board_type = p_board_type;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if b.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  if now() > b.expires_at then
    return jsonb_build_object('status', 'expired');
  end if;

  if p_board_type = 'creators' and p_kind = 'photo' then
    v_bucket := 'creator-family-pet-photos';
    select cp.storage_path into v_path
    from public.creator_photos cp
    join public.creator_assignments ca on ca.creator_id = cp.creator_id
      and ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'strategist_approved', 'client_approved')
    where cp.id = p_id limit 1;
  elsif p_board_type = 'creators' and p_kind = 'location' then
    v_bucket := 'creator-filming-locations';
    select cfl.storage_path into v_path
    from public.creator_filming_locations cfl
    join public.creator_assignments ca on ca.creator_id = cfl.creator_id
      and ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'strategist_approved', 'client_approved')
    where cfl.id = p_id limit 1;
  elsif p_board_type = 'actors' and p_kind = 'photo' then
    v_bucket := 'actor-photos';
    select ap.storage_path into v_path
    from public.actor_photos ap
    join public.actor_assignments aa on aa.actor_id = ap.actor_id
      and aa.client_slug = b.client_slug and aa.stage in ('shortlisted', 'client_approved')
    where ap.id = p_id limit 1;
  else
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_path is null or v_path = '' then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'bucket', v_bucket, 'path', v_path);
end;
$$;
revoke all on function public.public_board_media(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.public_board_media(text, text, text, uuid) to service_role;

-- ---------------------------------------------------------------- 4. Add to tracking
CREATE OR REPLACE FUNCTION public.add_creator_assignment_to_tracking(
  p_assignment_id uuid,
  p_clickup_task_id text,
  p_asset_name text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  a public.creator_assignments%ROWTYPE;
  c public.dashboard_creators%ROWTYPE;
  v_task text := nullif(btrim(coalesce(p_clickup_task_id, '')), '');
  v_name text := left(nullif(btrim(coalesce(p_asset_name, '')), ''), 500);
  v_id uuid;
  v_month text;
BEGIN
  IF NOT (public.has_role(auth.uid(), 'builder'::public.app_role) OR public.has_role(auth.uid(), 'employee'::public.app_role)) THEN
    RAISE EXCEPTION 'Only staff can add creators to tracking.' USING errcode = '42501';
  END IF;
  IF v_task IS NULL THEN
    RAISE EXCEPTION 'Pick the asset first.' USING errcode = '22023';
  END IF;

  SELECT * INTO a FROM public.creator_assignments WHERE id = p_assignment_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'That creator is no longer on the pipeline.' USING errcode = 'P0002';
  END IF;
  IF a.stage IN ('sourced', 'outreach_sent', 'interested', 'shortlisted', 'strategist_approved', 'declined', 'passed') THEN
    RAISE EXCEPTION 'Only client-approved creators go on tracking.' USING errcode = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.creator_productions p
    WHERE p.client_slug = a.client_slug AND p.clickup_task_id = v_task
      AND (p.creator_assignment_id = a.id OR p.creator_id = a.creator_id)
  ) THEN
    RAISE EXCEPTION 'This creator is already on tracking for that asset.' USING errcode = '23505';
  END IF;

  -- The row the database started at client approval, while it has no asset yet.
  UPDATE public.creator_productions
     SET clickup_task_id = v_task,
         asset_name = coalesce(v_name, asset_name)
   WHERE creator_assignment_id = a.id AND clickup_task_id IS NULL
  RETURNING id, month INTO v_id, v_month;

  IF v_id IS NULL THEN
    SELECT * INTO c FROM public.dashboard_creators WHERE id = a.creator_id;
    INSERT INTO public.creator_productions (month, client_slug, clickup_task_id, asset_name, creator_id, creator_name, creator_email, shipping_address)
    VALUES (
      to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM'),
      a.client_slug, v_task, v_name, a.creator_id, c.name,
      nullif(btrim(c.email), ''), nullif(btrim(c.shipping_address), '')
    )
    RETURNING id, month INTO v_id, v_month;
  END IF;

  RETURN jsonb_build_object('id', v_id, 'month', v_month);
END;
$$;

REVOKE ALL ON FUNCTION public.add_creator_assignment_to_tracking(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_creator_assignment_to_tracking(uuid, text, text) TO authenticated;
