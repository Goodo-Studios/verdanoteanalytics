-- US-046: a strategist review link, separate from the client link.
--
-- Strategists used to click yes or no on the client's approval link, which recorded a
-- client decision ("declined" or "client approved"). This adds:
--   1. approval_boards.reviewer ('client' default, or 'strategist'). Every existing board
--      is a client board and keeps working. The client board functions only open client
--      boards, so a strategist token never opens the client page and the other way round.
--   2. clients.client_approves_creators (default true). When false, a strategist approval
--      moves the creator straight to Client approved.
--   3. strategist_votes: the strategist's yes or no per board and creator.
--   4. public_strategist_board_get / _vote / _media. A strategist yes sets the stage to
--      Strategist approved (or Client approved when the client does not approve), a no sets
--      Passed. They never write approval_votes (the client decision table) and never move a
--      creator who is already past the strategist step.
-- The two row policies wrap auth.uid() and has_role in a select, as the initPlan guard test requires.
-- Links never expire (US-005): the strategist functions check only revoked.
--
-- No explicit transaction: the Verdanote migration runner handles that.

alter table public.approval_boards
  add column if not exists reviewer text not null default 'client';
alter table public.approval_boards
  drop constraint if exists approval_boards_reviewer_check;
alter table public.approval_boards
  add constraint approval_boards_reviewer_check check (reviewer in ('client', 'strategist'));

alter table public.clients
  add column if not exists client_approves_creators boolean not null default true;

create table if not exists public.strategist_votes (
  id uuid primary key default gen_random_uuid(),
  board_id uuid not null references public.approval_boards(id) on delete cascade,
  assignment_id uuid not null references public.creator_assignments(id) on delete cascade,
  vote text not null check (vote in ('up', 'down')),
  voted_at timestamptz not null default now(),
  voted_by text check (voted_by is null or char_length(voted_by) <= 40),
  unique (board_id, assignment_id)
);
alter table public.strategist_votes enable row level security;
revoke all on table public.strategist_votes from public, anon, authenticated;
grant select, insert, update, delete on table public.strategist_votes to authenticated;
create policy "Staff read strategist_votes" on public.strategist_votes
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
create policy "Staff manage strategist_votes" on public.strategist_votes
  for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- ---------------------------------------------------------------- client functions: client boards only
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
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash and ab.board_type = p_board_type and ab.reviewer = 'client';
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
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash and ab.board_type = p_board_type and ab.reviewer = 'client';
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
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash and ab.board_type = p_board_type and ab.reviewer = 'client';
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
-- ---------------------------------------------------------------- strategist functions
create or replace function public.public_strategist_board_get(p_token_hash text, p_count_open boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.approval_boards%rowtype;
  v_client_name text;
  v_approves boolean;
  v_payload jsonb;
begin
  if p_token_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select ab.* into b
  from public.public_link_registry r
  join public.approval_boards ab on ab.id = r.link_id
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash
    and ab.board_type = 'creators' and ab.reviewer = 'strategist';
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

  select name, client_approves_creators into v_client_name, v_approves from public.clients where slug = b.client_slug;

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
    left join public.strategist_votes v on v.board_id = b.id and v.assignment_id = ca.id
    where ca.client_slug = b.client_slug
      and (ca.stage in ('shortlisted', 'strategist_approved') or v.id is not null)
  ), '[]'::jsonb);

  return jsonb_build_object(
    'status', 'ok',
    'board_type', 'creators',
    'client_name', coalesce(v_client_name, ''),
    'client_approves_creators', coalesce(v_approves, true),
    'expires_at', null,
    'people', v_payload
  );
end;
$$;
revoke all on function public.public_strategist_board_get(text, boolean) from public, anon, authenticated;
grant execute on function public.public_strategist_board_get(text, boolean) to service_role;

create or replace function public.public_strategist_board_vote(
  p_token_hash text,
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
  v_stage text;
  v_approves boolean;
  v_new_stage text;
begin
  if p_token_hash is null then
    return 'not_found';
  end if;
  select ab.* into b
  from public.public_link_registry r
  join public.approval_boards ab on ab.id = r.link_id
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash
    and ab.board_type = 'creators' and ab.reviewer = 'strategist';
  if not found then
    return 'not_found';
  end if;
  if b.revoked then
    return 'revoked';
  end if;
  if p_vote is null or p_vote not in ('up', 'down') or p_assignment_id is null then
    return 'invalid';
  end if;

  v_voted_by := left(nullif(btrim(regexp_replace(
    regexp_replace(coalesce(p_voted_by, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g')), ''), 40);

  -- Only creators still at the strategist step (or already decided on this board) can be moved.
  select ca.stage into v_stage
  from public.creator_assignments ca
  where ca.id = p_assignment_id and ca.client_slug = b.client_slug
    and (ca.stage in ('shortlisted', 'strategist_approved')
         or exists (select 1 from public.strategist_votes v where v.board_id = b.id and v.assignment_id = ca.id))
  for update;
  if not found then
    return 'invalid';
  end if;
  select coalesce(client_approves_creators, true) into v_approves from public.clients where slug = b.client_slug;
  -- A creator the client or the team has already moved past the strategist step stays where they are.
  -- Client approved is a strategist outcome only when the client does not approve creators.
  if v_stage not in ('shortlisted', 'strategist_approved', 'passed')
     and not (v_stage = 'client_approved' and not coalesce(v_approves, true)) then
    return 'invalid';
  end if;
  v_new_stage := case
    when p_vote = 'down' then 'passed'
    when coalesce(v_approves, true) then 'strategist_approved'
    else 'client_approved'
  end;

  insert into public.strategist_votes (board_id, assignment_id, vote, voted_by)
  values (b.id, p_assignment_id, p_vote, v_voted_by)
  on conflict (board_id, assignment_id)
  do update set vote = excluded.vote, voted_at = now(), voted_by = excluded.voted_by;

  update public.creator_assignments
     set stage = v_new_stage, updated_at = now()
   where id = p_assignment_id and client_slug = b.client_slug and stage is distinct from v_new_stage;
  return 'ok';
end;
$$;
revoke all on function public.public_strategist_board_vote(text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.public_strategist_board_vote(text, uuid, text, text) to service_role;

create or replace function public.public_strategist_board_media(p_token_hash text, p_kind text, p_id uuid)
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
  if p_token_hash is null or p_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select ab.* into b
  from public.public_link_registry r
  join public.approval_boards ab on ab.id = r.link_id
  where r.link_type = 'approval_board' and r.token_hash = p_token_hash
    and ab.board_type = 'creators' and ab.reviewer = 'strategist';
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if b.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;

  if p_kind = 'photo' then
    v_bucket := 'creator-family-pet-photos';
    select cp.storage_path into v_path
    from public.creator_photos cp
    join public.creator_assignments ca on ca.creator_id = cp.creator_id
      and ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'strategist_approved', 'passed', 'client_approved')
    where cp.id = p_id limit 1;
  elsif p_kind = 'location' then
    v_bucket := 'creator-filming-locations';
    select cfl.storage_path into v_path
    from public.creator_filming_locations cfl
    join public.creator_assignments ca on ca.creator_id = cfl.creator_id
      and ca.client_slug = b.client_slug and ca.stage in ('shortlisted', 'strategist_approved', 'passed', 'client_approved')
    where cfl.id = p_id limit 1;
  else
    return jsonb_build_object('status', 'not_found');
  end if;

  if v_path is null or v_path = '' then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'ok', 'bucket', v_bucket, 'path', v_path);
end;
$$;
revoke all on function public.public_strategist_board_media(text, text, uuid) from public, anon, authenticated;
grant execute on function public.public_strategist_board_media(text, text, uuid) to service_role;
