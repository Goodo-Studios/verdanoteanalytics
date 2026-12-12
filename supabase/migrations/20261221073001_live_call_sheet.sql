-- US-009 to US-014: the live call sheet. One link per shoot becomes the always-current
-- production document (call-features.md CS1 to CS3, build-plan items 15 to 17).
--
-- US-009  call_sheet_shots: the shot list per linked asset (shoot_assets, US-008) with a
--         "got it" tick, the shot order and a time estimate per shot. Staff write it on the
--         Call sheets page; crew tick shots on the public link through the public-link function
--         (public_call_sheet_shot_tick, service role only). A trigger stamps who and when.
-- US-010  call_sheet_scripts: the script per linked asset, typed or pasted by staff.
-- US-011  call_sheet_notes: a notes and changes log. public_call_sheet_get returns an
--         updated_at (the newest change to anything on the sheet) so an open page can say
--         "Updated 10:42" while it polls.
-- US-012  set_call_sheet_location_field: save one location box on its own (Wi-Fi a day before
--         check-in without touching the rest). Still typed on the sheet, never read from
--         Locations (policy goodo-studios-call-sheet-location-typed-not-pulled).
-- US-013  A section per confirmed talent: call_sheet_talent_entries.person_number and
--         call_sheet_talent_assets (which linked assets, so which brief links, each person
--         covers; policy goodo-studios-shoot-page-ask-cast-per-block). Written through
--         set_call_sheet_talent_section. The public sheet shows name, email, phone, call time,
--         wardrobe, talent notes, person number and brief links (decision 1, 2026-12-11).
--         rate_note and internal_note are never read by the public function.
-- US-014  call_sheet_role_notes: Director, Production/props and Camera/gear notes.
--
-- public_call_sheet_get is replaced: same signature, grants and status handling as
-- 20261221061041 (no expiry), with the new keys. It still never reads the locations table.
-- call_sheets (a Phase 0 copied table) gets no new column; scripts/dashboard-copy.mjs is retired.
--
-- No explicit transaction: the Verdanote migration runner handles that.

-- ---------------------------------------------------------------- shared checks
-- A row that names a shoot asset must name one linked to the sheet's own shoot.
create or replace function public.call_sheet_asset_matches_shoot()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.shoot_asset_id is not null and not exists (
    select 1 from public.call_sheets cs join public.shoot_assets sa on sa.shoot_id = cs.shoot_id
     where cs.id = new.call_sheet_id and sa.id = new.shoot_asset_id
  ) then
    raise exception 'That asset is not linked to this call sheet''s shoot.' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.call_sheet_asset_matches_shoot() from public, anon, authenticated;

-- ---------------------------------------------------------------- US-009 shots
create table if not exists public.call_sheet_shots (
  id             uuid        not null default gen_random_uuid() primary key,
  call_sheet_id  uuid        not null references public.call_sheets(id) on delete cascade,
  shoot_asset_id uuid        references public.shoot_assets(id) on delete set null,
  position       integer     not null default 0 check (position >= 0),
  description    text        not null check (char_length(btrim(description)) between 1 and 1000),
  est_minutes    integer     check (est_minutes is null or est_minutes between 0 and 1440),
  got_it         boolean     not null default false,
  got_it_at      timestamptz,
  got_it_by      uuid        references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists call_sheet_shots_sheet_idx on public.call_sheet_shots (call_sheet_id, position);
comment on table public.call_sheet_shots is
  'US-009: shot list of a call sheet, in running order. got_it_by is the staff user who ticked it; null with got_it_at set means it was ticked on the public link.';

-- Who and when for a tick, and updated_at on every change. auth.uid() is null for the
-- public-link function (service role), so a tick from the link has no got_it_by.
create or replace function public.call_sheet_shots_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if new.got_it then new.got_it_at := now(); new.got_it_by := auth.uid(); else new.got_it_at := null; new.got_it_by := null; end if;
  elsif new.got_it is distinct from old.got_it then
    if new.got_it then new.got_it_at := now(); new.got_it_by := auth.uid(); else new.got_it_at := null; new.got_it_by := null; end if;
  else
    new.got_it_at := old.got_it_at;
    new.got_it_by := old.got_it_by;
  end if;
  return new;
end;
$$;
revoke all on function public.call_sheet_shots_stamp() from public, anon, authenticated;

drop trigger if exists call_sheet_shots_stamp on public.call_sheet_shots;
create trigger call_sheet_shots_stamp before insert or update on public.call_sheet_shots
  for each row execute function public.call_sheet_shots_stamp();
drop trigger if exists call_sheet_shots_asset_check on public.call_sheet_shots;
create trigger call_sheet_shots_asset_check before insert or update of shoot_asset_id, call_sheet_id on public.call_sheet_shots
  for each row execute function public.call_sheet_asset_matches_shoot();

-- ---------------------------------------------------------------- US-010 scripts
create table if not exists public.call_sheet_scripts (
  call_sheet_id  uuid        not null references public.call_sheets(id) on delete cascade,
  shoot_asset_id uuid        not null references public.shoot_assets(id) on delete cascade,
  body           text        not null check (char_length(body) <= 100000),
  updated_at     timestamptz not null default now(),
  updated_by     uuid        default auth.uid() references auth.users(id) on delete set null,
  primary key (call_sheet_id, shoot_asset_id)
);
comment on table public.call_sheet_scripts is 'US-010: the script per linked asset on a call sheet, shown on the public sheet with a font size control.';
drop trigger if exists call_sheet_scripts_asset_check on public.call_sheet_scripts;
create trigger call_sheet_scripts_asset_check before insert or update on public.call_sheet_scripts
  for each row execute function public.call_sheet_asset_matches_shoot();

-- ---------------------------------------------------------------- US-011 notes and changes
create table if not exists public.call_sheet_notes (
  id            uuid        not null default gen_random_uuid() primary key,
  call_sheet_id uuid        not null references public.call_sheets(id) on delete cascade,
  body          text        not null check (char_length(btrim(body)) between 1 and 2000),
  kind          text        not null default 'note' check (kind in ('note', 'change')),
  author        uuid        default auth.uid() references auth.users(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists call_sheet_notes_sheet_idx on public.call_sheet_notes (call_sheet_id, created_at desc);
comment on table public.call_sheet_notes is 'US-011: notes and changes log of a call sheet, newest first on the public sheet (author stays staff only).';

-- ---------------------------------------------------------------- US-014 role sections
create table if not exists public.call_sheet_role_notes (
  call_sheet_id uuid        not null references public.call_sheets(id) on delete cascade,
  role          text        not null check (role in ('director', 'production', 'camera')),
  notes         text        not null check (char_length(notes) <= 5000),
  updated_at    timestamptz not null default now(),
  updated_by    uuid        default auth.uid() references auth.users(id) on delete set null,
  primary key (call_sheet_id, role)
);
comment on table public.call_sheet_role_notes is 'US-014: Director, Production/props and Camera/gear notes on a call sheet. Public.';

-- ---------------------------------------------------------------- staff row rules
-- Staff (builder, employee) read and write these four tables; client logins and signed-out
-- users get nothing. The public page reads only through public_call_sheet_get.
do $$
declare t text;
begin
  foreach t in array array['call_sheet_shots', 'call_sheet_scripts', 'call_sheet_notes', 'call_sheet_role_notes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_all', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
      with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))$p$,
      t || '_staff_all', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------- US-013 talent sections
alter table public.call_sheet_talent_entries add column if not exists person_number integer
  check (person_number is null or person_number between 1 and 99);
comment on column public.call_sheet_talent_entries.person_number is
  'US-013: "You''re person 1". Shown on the public call sheet. rate_note and internal_note never are.';

create table if not exists public.call_sheet_talent_assets (
  call_sheet_id       uuid not null references public.call_sheets(id) on delete cascade,
  actor_assignment_id uuid not null references public.actor_assignments(id) on delete cascade,
  shoot_asset_id      uuid not null references public.shoot_assets(id) on delete cascade,
  primary key (call_sheet_id, actor_assignment_id, shoot_asset_id)
);
comment on table public.call_sheet_talent_assets is
  'US-013: which linked assets (videos) each talent person covers on a call sheet. Written through set_call_sheet_talent_section.';
alter table public.call_sheet_talent_assets enable row level security;
revoke all on table public.call_sheet_talent_assets from public, anon, authenticated;
grant select on table public.call_sheet_talent_assets to authenticated;
grant all on table public.call_sheet_talent_assets to service_role;
drop policy if exists call_sheet_talent_assets_staff_select on public.call_sheet_talent_assets;
create policy call_sheet_talent_assets_staff_select on public.call_sheet_talent_assets for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- Person number and assigned assets for one talent line. Keeps call time, wardrobe, notes,
-- rate note and internal note as they are (a missing line is made with them empty).
create or replace function public.set_call_sheet_talent_section(
  p_call_sheet_id uuid,
  p_actor_assignment_id uuid,
  p_person_number integer default null,
  p_shoot_asset_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sheet call_sheets%rowtype;
  v_ids uuid[] := coalesce((select array_agg(distinct x) from unnest(coalesce(p_shoot_asset_ids, '{}'::uuid[])) x where x is not null), '{}'::uuid[]);
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can change a call sheet.' using errcode = '42501';
  end if;
  select * into v_sheet from call_sheets where id = p_call_sheet_id for update;
  if not found then
    raise exception 'Call sheet not found.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from actor_assignments where id = p_actor_assignment_id and shoot_id = v_sheet.shoot_id) then
    raise exception 'Only talent confirmed onto this shoot can be on its call sheet.' using errcode = '22023';
  end if;
  if p_person_number is not null and (p_person_number < 1 or p_person_number > 99) then
    raise exception 'The person number must be from 1 to 99.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_ids) x where not exists (select 1 from shoot_assets sa where sa.id = x and sa.shoot_id = v_sheet.shoot_id)) then
    raise exception 'That asset is not linked to this call sheet''s shoot.' using errcode = '22023';
  end if;

  insert into call_sheet_talent_entries (call_sheet_id, actor_assignment_id, person_number, updated_by, updated_at)
  values (p_call_sheet_id, p_actor_assignment_id, p_person_number, auth.uid(), now())
  on conflict (call_sheet_id, actor_assignment_id) do update
    set person_number = excluded.person_number, updated_by = excluded.updated_by, updated_at = excluded.updated_at;

  delete from call_sheet_talent_assets
   where call_sheet_id = p_call_sheet_id and actor_assignment_id = p_actor_assignment_id and not (shoot_asset_id = any (v_ids));
  insert into call_sheet_talent_assets (call_sheet_id, actor_assignment_id, shoot_asset_id)
  select p_call_sheet_id, p_actor_assignment_id, x from unnest(v_ids) x
  on conflict do nothing;

  update call_sheets set updated_at = now() where id = p_call_sheet_id;
  return jsonb_build_object('person_number', p_person_number, 'shoot_asset_ids', to_jsonb(v_ids));
end;
$$;
revoke all on function public.set_call_sheet_talent_section(uuid, uuid, integer, uuid[]) from public, anon, authenticated;
grant execute on function public.set_call_sheet_talent_section(uuid, uuid, integer, uuid[]) to authenticated, service_role;

-- ---------------------------------------------------------------- US-012 one location box
-- Writes one of the seven typed location boxes and leaves the other six alone. A blank value
-- clears that box. Same staff check as set_call_sheet_location.
create or replace function public.set_call_sheet_location_field(p_id uuid, p_field text, p_value text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_value text := nullif(btrim(coalesce(p_value, '')), '');
  v_row call_sheets%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only an active, non-viewer staff member can edit a call sheet.' using errcode = 'insufficient_privilege';
  end if;
  if p_field is null or p_field not in ('location_name', 'location_address', 'entry_instructions', 'parking_instructions', 'wifi', 'location_contact', 'nearest_hospital') then
    raise exception 'Unknown location box.' using errcode = 'invalid_parameter_value';
  end if;
  if char_length(v_value) > 2000 then
    raise exception 'A location box holds 2000 characters at most.' using errcode = 'invalid_parameter_value';
  end if;
  update call_sheets set
    location_name = case when p_field = 'location_name' then v_value else location_name end,
    location_address = case when p_field = 'location_address' then v_value else location_address end,
    entry_instructions = case when p_field = 'entry_instructions' then v_value else entry_instructions end,
    parking_instructions = case when p_field = 'parking_instructions' then v_value else parking_instructions end,
    wifi = case when p_field = 'wifi' then v_value else wifi end,
    location_contact = case when p_field = 'location_contact' then v_value else location_contact end,
    nearest_hospital = case when p_field = 'nearest_hospital' then v_value else nearest_hospital end,
    updated_at = now()
  where id = p_id
  returning * into v_row;
  if not found then
    raise exception 'Call sheet not found.' using errcode = 'P0002';
  end if;
  return to_jsonb(v_row);
end;
$$;
revoke all on function public.set_call_sheet_location_field(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_call_sheet_location_field(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- public tick
-- "Got it" from the public link. Service role only (the public-link function, which checks the
-- token shape and rate limits first). Returns ok, not_found, revoked or invalid. Last change wins.
create or replace function public.public_call_sheet_shot_tick(p_token_hash text, p_shot_id uuid, p_got_it boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.public_link_registry%rowtype;
  cs public.call_sheets%rowtype;
begin
  if p_token_hash is null then
    return 'not_found';
  end if;
  select * into r from public.public_link_registry where link_type = 'call_sheet' and token_hash = p_token_hash;
  if not found then
    return 'not_found';
  end if;
  select * into cs from public.call_sheets where id = r.link_id;
  if not found then
    return 'not_found';
  end if;
  if cs.revoked then
    return 'revoked';
  end if;
  if p_shot_id is null or p_got_it is null then
    return 'invalid';
  end if;
  update public.call_sheet_shots set got_it = p_got_it where id = p_shot_id and call_sheet_id = cs.id;
  if not found then
    return 'invalid';
  end if;
  return 'ok';
end;
$$;
revoke all on function public.public_call_sheet_shot_tick(text, uuid, boolean) from public, anon, authenticated;
grant execute on function public.public_call_sheet_shot_tick(text, uuid, boolean) to service_role;

-- ---------------------------------------------------------------- the public read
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
    -- The newest change to anything on the sheet, for the "Updated" marker (US-011).
    'updated_at', greatest(
      cs.updated_at,
      (select max(x.updated_at) from public.call_sheet_shots x where x.call_sheet_id = cs.id),
      (select max(x.updated_at) from public.call_sheet_scripts x where x.call_sheet_id = cs.id),
      (select max(x.created_at) from public.call_sheet_notes x where x.call_sheet_id = cs.id),
      (select max(x.updated_at) from public.call_sheet_role_notes x where x.call_sheet_id = cs.id),
      (select max(x.updated_at) from public.call_sheet_talent_entries x where x.call_sheet_id = cs.id),
      (select max(x.updated_at) from public.shoot_schedule_blocks x where x.shoot_id = s.id),
      (select max(x.created_at) from public.shoot_assets x where x.shoot_id = s.id)),
    -- Confirmed talent, one section each (US-013). Name, email and phone (decision 1); call
    -- time, wardrobe, talent notes and person number from the staff line. rate_note and
    -- internal_note are not read here.
    'talent', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', a.name, 'phone', a.phone, 'email', a.email,
        'person_number', e.person_number,
        'call_time', e.call_time,
        'wardrobe', e.wardrobe,
        'talent_notes', e.talent_notes,
        'asset_ids', coalesce((
          select jsonb_agg(ta.shoot_asset_id order by sa.position, sa.created_at)
          from public.call_sheet_talent_assets ta join public.shoot_assets sa on sa.id = ta.shoot_asset_id
          where ta.call_sheet_id = cs.id and ta.actor_assignment_id = aa.id
        ), '[]'::jsonb)
      ) order by e.person_number nulls last, a.name, a.id)
      from public.actor_assignments aa
      join public.actors a on a.id = aa.actor_id
      left join public.call_sheet_talent_entries e on e.call_sheet_id = cs.id and e.actor_assignment_id = aa.id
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
    -- The assets being shot (US-008), with the live brief link token when one exists (US-007).
    'assets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', sa.id,
        'name', coalesce(nullif(btrim(sa.asset_name), ''), 'Asset'),
        'brief_token', (select l.token from public.asset_brief_links l where l.clickup_task_id = sa.clickup_task_id and not l.revoked limit 1)
      ) order by sa.position, sa.created_at, sa.id)
      from public.shoot_assets sa where sa.shoot_id = s.id
    ), '[]'::jsonb),
    'shots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'asset_id', x.shoot_asset_id, 'description', x.description,
        'est_minutes', x.est_minutes, 'got_it', x.got_it, 'got_it_at', x.got_it_at
      ) order by x.position, x.created_at, x.id)
      from public.call_sheet_shots x where x.call_sheet_id = cs.id
    ), '[]'::jsonb),
    'scripts', coalesce((
      select jsonb_agg(jsonb_build_object('asset_id', x.shoot_asset_id, 'body', x.body) order by sa.position, sa.created_at)
      from public.call_sheet_scripts x join public.shoot_assets sa on sa.id = x.shoot_asset_id
      where x.call_sheet_id = cs.id and btrim(x.body) <> ''
    ), '[]'::jsonb),
    'notes', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'body', x.body, 'created_at', x.created_at) order by x.created_at desc, x.id)
      from public.call_sheet_notes x where x.call_sheet_id = cs.id
    ), '[]'::jsonb),
    'roles', jsonb_build_object(
      'director', (select nullif(btrim(x.notes), '') from public.call_sheet_role_notes x where x.call_sheet_id = cs.id and x.role = 'director'),
      'production', (select nullif(btrim(x.notes), '') from public.call_sheet_role_notes x where x.call_sheet_id = cs.id and x.role = 'production'),
      'camera', (select nullif(btrim(x.notes), '') from public.call_sheet_role_notes x where x.call_sheet_id = cs.id and x.role = 'camera')),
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
