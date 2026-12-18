-- US-055: a talent-only page. Each talent person on a call sheet gets a link that shows only their
-- own call time, location, parking, wardrobe, notes, scripts and brief links. Nothing about crew or
-- other talent, and never the rate note, internal note, phone or email of anyone.
--
-- call_sheet_talent_links: one row per (call sheet, talent person). The token is made here,
-- never expires and stays live as details change (the page reads the sheet each time it opens).
-- It stops only when someone revokes the link or the whole call sheet is revoked.
-- ensure_call_sheet_talent_link: staff only; returns the person's token, making it the first time.
-- public_talent_page_get: service role only (the public-link function); the whole answer is built
-- here from an explicit list of fields.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.call_sheet_talent_links (
  id                  uuid        not null default gen_random_uuid() primary key,
  call_sheet_id       uuid        not null references public.call_sheets(id) on delete cascade,
  actor_assignment_id uuid        not null references public.actor_assignments(id) on delete cascade,
  token               text        not null check (token ~ '^[A-Za-z0-9_-]{32,128}$'),
  token_hash          text        not null check (token_hash ~ '^[0-9a-f]{64}$'),
  revoked             boolean     not null default false,
  open_count          integer     not null default 0,
  last_opened_at      timestamptz,
  created_at          timestamptz not null default now(),
  unique (call_sheet_id, actor_assignment_id),
  unique (token_hash)
);
comment on table public.call_sheet_talent_links is
  'US-055: the no-login talent-only page of one person on one call sheet. Never expires; revoked only on purpose.';

alter table public.call_sheet_talent_links enable row level security;
revoke all on table public.call_sheet_talent_links from public, anon, authenticated;
grant select on table public.call_sheet_talent_links to authenticated;
grant all on table public.call_sheet_talent_links to service_role;
drop policy if exists call_sheet_talent_links_staff_select on public.call_sheet_talent_links;
create policy call_sheet_talent_links_staff_select on public.call_sheet_talent_links for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- The token for one talent person on one call sheet; made the first time it is asked for.
create or replace function public.ensure_call_sheet_talent_link(p_call_sheet_id uuid, p_actor_assignment_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
  v_shoot uuid;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can make a talent link.' using errcode = '42501';
  end if;
  select cs.shoot_id into v_shoot from public.call_sheets cs where cs.id = p_call_sheet_id;
  if v_shoot is null then
    raise exception 'That call sheet does not exist.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.actor_assignments aa where aa.id = p_actor_assignment_id and aa.shoot_id = v_shoot) then
    raise exception 'That person is not on this shoot.' using errcode = '22023';
  end if;
  select token into v_token from public.call_sheet_talent_links
   where call_sheet_id = p_call_sheet_id and actor_assignment_id = p_actor_assignment_id;
  if v_token is null then
    v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    insert into public.call_sheet_talent_links (call_sheet_id, actor_assignment_id, token, token_hash)
    values (p_call_sheet_id, p_actor_assignment_id, v_token, public.public_link_hash(v_token))
    on conflict (call_sheet_id, actor_assignment_id) do nothing;
    select token into v_token from public.call_sheet_talent_links
     where call_sheet_id = p_call_sheet_id and actor_assignment_id = p_actor_assignment_id;
  end if;
  return v_token;
end;
$$;
revoke all on function public.ensure_call_sheet_talent_link(uuid, uuid) from public, anon;
grant execute on function public.ensure_call_sheet_talent_link(uuid, uuid) to authenticated, service_role;

-- Staff can switch one person's link off (a new one is not made unless they ask).
create or replace function public.set_call_sheet_talent_link_revoked(p_call_sheet_id uuid, p_actor_assignment_id uuid, p_revoked boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can change a talent link.' using errcode = '42501';
  end if;
  update public.call_sheet_talent_links set revoked = coalesce(p_revoked, false)
   where call_sheet_id = p_call_sheet_id and actor_assignment_id = p_actor_assignment_id;
end;
$$;
revoke all on function public.set_call_sheet_talent_link_revoked(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_call_sheet_talent_link_revoked(uuid, uuid, boolean) to authenticated, service_role;

-- The page. Service role only. Every field is named here: nothing about crew, other talent, rates
-- or anyone's phone or email.
create or replace function public.public_talent_page_get(p_token_hash text, p_count_open boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.call_sheet_talent_links%rowtype;
  cs public.call_sheets%rowtype;
  s public.shoots%rowtype;
  a public.actors%rowtype;
  e public.call_sheet_talent_entries%rowtype;
  v_client_name text;
begin
  if p_token_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into l from public.call_sheet_talent_links where token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into cs from public.call_sheets where id = l.call_sheet_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if l.revoked or cs.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  select * into s from public.shoots where id = cs.shoot_id;
  select ac.* into a from public.actor_assignments aa join public.actors ac on ac.id = aa.actor_id
   where aa.id = l.actor_assignment_id and aa.shoot_id = cs.shoot_id;
  if not found then
    -- The person was taken off this shoot: the page has nothing left to say.
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into e from public.call_sheet_talent_entries where call_sheet_id = cs.id and actor_assignment_id = l.actor_assignment_id;
  select name into v_client_name from public.clients where slug = s.client_slug;
  if p_count_open then
    update public.call_sheet_talent_links set open_count = open_count + 1, last_opened_at = now() where id = l.id;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'first_name', split_part(btrim(a.name), ' ', 1),
    'person_number', e.person_number,
    'client_name', coalesce(v_client_name, ''),
    'shoot_date', s.shoot_date,
    'call_time', coalesce(e.call_time, cs.call_time),
    'wrap_time_estimate', cs.wrap_time_estimate,
    'wardrobe', e.wardrobe,
    'talent_notes', e.talent_notes,
    'location', case
      when coalesce(cs.location_name, cs.location_address, cs.entry_instructions, cs.parking_instructions, cs.nearest_hospital) is null then null
      else jsonb_build_object(
        'name', cs.location_name,
        'address', cs.location_address,
        'entry_instructions', cs.entry_instructions,
        'parking_instructions', cs.parking_instructions,
        'nearest_hospital', cs.nearest_hospital)
    end,
    'updated_at', greatest(
      cs.updated_at,
      e.updated_at,
      (select max(x.updated_at) from public.call_sheet_scripts x where x.call_sheet_id = cs.id),
      (select max(x.updated_at) from public.shoot_schedule_blocks x where x.shoot_id = s.id)),
    -- Only the assets this person covers: the name, the script, and the brief link when there is one.
    'assets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', coalesce(nullif(btrim(sa.asset_name), ''), 'Asset'),
        'script', (select nullif(btrim(x.body), '') from public.call_sheet_scripts x where x.call_sheet_id = cs.id and x.shoot_asset_id = sa.id),
        'brief_token', (select bl.token from public.asset_brief_links bl where bl.clickup_task_id = sa.clickup_task_id and not bl.revoked limit 1)
      ) order by sa.position, sa.created_at, sa.id)
      from public.call_sheet_talent_assets ta join public.shoot_assets sa on sa.id = ta.shoot_asset_id
      where ta.call_sheet_id = cs.id and ta.actor_assignment_id = l.actor_assignment_id
    ), '[]'::jsonb),
    -- Only the time blocks this person is on: label, time, place, note. No names of anyone else.
    'schedule', coalesce((
      select jsonb_agg(jsonb_build_object(
        'label', b.label, 'start_time', b.start_time, 'end_time', b.end_time, 'location', b.location, 'notes', b.notes
      ) order by b.start_time, b.label, b.id)
      from public.shoot_schedule_blocks b
      join public.shoot_schedule_block_talent bt on bt.block_id = b.id and bt.actor_assignment_id = l.actor_assignment_id
      where b.shoot_id = s.id
    ), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.public_talent_page_get(text, boolean) from public, anon, authenticated;
grant execute on function public.public_talent_page_get(text, boolean) to service_role;
