-- US-005: client share links never expire.
--
-- Company policy goodo-studios-verdanote-client-share-links-never-expire and
-- build-plan decision 2 (2026-12-11): approval board, casting, location board
-- and call sheet links stay open until staff revoke them. Revoke is the only
-- way a link stops. Revoked links stay revoked.
--
-- 1. approval_boards.expires_at allows null, and every board that is not
--    revoked has its expiry cleared, so boards that showed "expired" open again.
--    The column stays so revoked history keeps its old value; nothing reads it.
-- 2. public_link_registry.expires_at is cleared for approval board, location
--    board and call sheet links, and staff can no longer set it (the update
--    grant and policy from 20261117080001 are removed; no page used them).
-- 3. public_board_get, public_board_vote, public_board_media,
--    public_location_board_get and public_call_sheet_get no longer check an
--    expiry. public_call_sheet_get also drops the 30-days-after-the-shoot rule.
--    Each body is otherwise the latest definition (20261116080001,
--    20261220100001 and 20261218060001), with the same signature and grants.
--
-- Numbered above 20261220100001 so a clean replay recreates
-- public_location_board_get after that migration, not before it.
-- approval_boards was a Phase 0 copied table; the copy is finished and
-- scripts/dashboard-copy.mjs is retired, so this column change is allowed.
--
-- No explicit transaction: the Verdanote migration runner handles that.

alter table public.approval_boards alter column expires_at drop not null;

update public.approval_boards set expires_at = null where not revoked and expires_at is not null;

update public.public_link_registry
   set expires_at = null
 where link_type in ('approval_board', 'location_board', 'call_sheet') and expires_at is not null;

drop policy if exists "Staff set public_link_registry expiry" on public.public_link_registry;
revoke update (expires_at) on table public.public_link_registry from authenticated;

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
      where ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'client_approved')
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
        and (ca.stage in ('shortlisted', 'client_approved')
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

  if p_board_type = 'creators' and p_kind = 'photo' then
    v_bucket := 'creator-family-pet-photos';
    select cp.storage_path into v_path
    from public.creator_photos cp
    join public.creator_assignments ca on ca.creator_id = cp.creator_id
      and ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'client_approved')
    where cp.id = p_id limit 1;
  elsif p_board_type = 'creators' and p_kind = 'location' then
    v_bucket := 'creator-filming-locations';
    select cfl.storage_path into v_path
    from public.creator_filming_locations cfl
    join public.creator_assignments ca on ca.creator_id = cfl.creator_id
      and ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'client_approved')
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

create or replace function public.public_location_board_get(p_token_hash text, p_count_open boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.location_boards%rowtype;
  r public.public_link_registry%rowtype;
  v_client_name text;
begin
  if p_token_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into r from public.public_link_registry where link_type = 'location_board' and token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into b from public.location_boards where id = r.link_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if b.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  if p_count_open then
    update public.public_link_registry set open_count = open_count + 1, last_opened_at = now()
     where link_type = 'location_board' and link_id = b.id;
  end if;
  select name into v_client_name from public.clients where slug = b.client_slug;
  return jsonb_build_object(
    'status', 'ok',
    'label', b.label,
    'client_name', coalesce(v_client_name, ''),
    'expires_at', r.expires_at,
    'locations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'location_id', l.id,
        'name', l.name,
        'neighborhood', l.neighborhood,
        'rental_type', l.rental_type,
        'rooms', l.rooms,
        'attributes', l.attributes,
        -- The Airbnb or Peerspace page, http(s) only. Owner decision 2026-10-22.
        'listing_url', case when l.listing_url ~* '^https?://' then l.listing_url end,
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('id', lp.id, 'caption', lp.caption, 'path', lp.storage_path)
                           order by lp.sort_order, lp.created_at, lp.id)
          from public.location_photos lp where lp.location_id = l.id
        ), '[]'::jsonb)
      ) order by l.name, l.id)
      from public.location_board_items lbi
      join public.locations l on l.id = lbi.location_id
      where lbi.board_id = b.id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.public_location_board_get(text, boolean) from public, anon, authenticated;
grant execute on function public.public_location_board_get(text, boolean) to service_role;

create or replace function public.public_call_sheet_get(p_token_hash text, p_count_open boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cs public.call_sheets%rowtype;
  r public.public_link_registry%rowtype;
  s public.shoots%rowtype;
  v_client_name text;
begin
  if p_token_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into r from public.public_link_registry where link_type = 'call_sheet' and token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into cs from public.call_sheets where id = r.link_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into s from public.shoots where id = cs.shoot_id;
  if cs.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  if p_count_open then
    update public.public_link_registry set open_count = open_count + 1, last_opened_at = now()
     where link_type = 'call_sheet' and link_id = cs.id;
  end if;
  select name into v_client_name from public.clients where slug = s.client_slug;

  return jsonb_build_object(
    'status', 'ok',
    'call_time', cs.call_time,
    'wrap_time_estimate', cs.wrap_time_estimate,
    'general_notes', cs.general_notes,
    'shoot_date', s.shoot_date,
    'shoot_location', s.location,
    'client_name', coalesce(v_client_name, ''),
    'talent', coalesce((
      select jsonb_agg(jsonb_build_object('name', a.name, 'phone', a.phone, 'email', a.email) order by a.name, a.id)
      from public.actor_assignments aa join public.actors a on a.id = aa.actor_id
      where aa.shoot_id = s.id
    ), '[]'::jsonb),
    -- Typed on the call sheet. The locations table is not read here.
    'location', case
      when coalesce(cs.location_name, cs.location_address, cs.entry_instructions, cs.parking_instructions,
                    cs.wifi, cs.location_contact, cs.nearest_hospital) is null then null
      else jsonb_build_object(
        'name', cs.location_name,
        'address', cs.location_address,
        'entry_instructions', cs.entry_instructions,
        'parking_instructions', cs.parking_instructions,
        'wifi', cs.wifi,
        'contact', cs.location_contact,
        'nearest_hospital', cs.nearest_hospital)
    end,
    'schedule', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id, 'label', b.label, 'start_time', b.start_time, 'end_time', b.end_time,
        'location', b.location, 'notes', b.notes,
        'talent', coalesce((
          select jsonb_agg(jsonb_build_object('name', ba.name) order by ba.name)
          from public.shoot_schedule_block_talent bt
          join public.actor_assignments baa on baa.id = bt.actor_assignment_id
          join public.actors ba on ba.id = baa.actor_id
          where bt.block_id = b.id
        ), '[]'::jsonb),
        'crew', coalesce((
          select jsonb_agg(jsonb_build_object('id', bcm.id, 'name', bcm.name) order by bcm.name)
          from public.shoot_schedule_block_crew bc
          join public.crew_members bcm on bcm.id = bc.crew_member_id
          where bc.block_id = b.id
            and exists (select 1 from public.call_sheet_crew x where x.call_sheet_id = cs.id and x.crew_member_id = bc.crew_member_id)
        ), '[]'::jsonb)
      ) order by b.start_time, b.label, b.id)
      from public.shoot_schedule_blocks b where b.shoot_id = s.id
    ), '[]'::jsonb),
    'crew', coalesce((
      select jsonb_agg(jsonb_build_object('id', cm.id, 'name', cm.name, 'role', cm.role, 'phone', cm.phone, 'email', cm.email) order by cm.name, cm.id)
      from public.call_sheet_crew csc join public.crew_members cm on cm.id = csc.crew_member_id
      where csc.call_sheet_id = cs.id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.public_call_sheet_get(text, boolean) from public, anon, authenticated;
grant execute on function public.public_call_sheet_get(text, boolean) to service_role;
