-- Call sheet location details are typed on the call sheet, not pulled from
-- the Locations list.
--
-- Chloe, #03-production-planning, 2026-12-09: "no point in pulling info in
-- from the locations since we aren't able to connect it to Airbnb. Just have
-- the sections where I can put entry, address, etc." Door codes and Wi-Fi
-- for an Airbnb change per booking, so producers were editing a shared
-- Locations row to change one day's sheet.
--
-- 1. Seven nullable text columns on call_sheets: location_name,
--    location_address, entry_instructions, parking_instructions, wifi,
--    location_contact, nearest_hospital.
-- 2. A one-time, idempotent backfill from the shoot's linked Locations row,
--    so existing sheets keep the entry, parking, Wi-Fi and contact they print
--    today. Only empty columns are filled, so running it twice changes
--    nothing.
-- 3. set_call_sheet_location: a new staff RPC, the only write path for the
--    seven columns. create_call_sheet and update_call_sheet keep their
--    signatures. Same staff check as update_call_sheet. Absolute write: a
--    blank box clears its column.
-- 4. public_call_sheet_get: the location object is now built from the sheet's
--    own columns and is null when all seven are empty. It no longer reads
--    the locations table. Every other key is unchanged, and the per-talent
--    lines (call_sheet_talent_entries) stay off the public link as before.
--
-- No explicit transaction: the Verdanote migration runner handles that.

alter table public.call_sheets add column if not exists location_name text;
alter table public.call_sheets add column if not exists location_address text;
alter table public.call_sheets add column if not exists entry_instructions text;
alter table public.call_sheets add column if not exists parking_instructions text;
alter table public.call_sheets add column if not exists wifi text;
alter table public.call_sheets add column if not exists location_contact text;
alter table public.call_sheets add column if not exists nearest_hospital text;

comment on column public.call_sheets.entry_instructions is
  'Door code, lockbox, check-in steps for this production, typed on the call sheet. Shown on the public call sheet only.';
comment on column public.call_sheets.wifi is
  'Network name and password as one line, typed on the call sheet. Shown on the public call sheet only.';

update public.call_sheets cs
set location_name = coalesce(cs.location_name, nullif(btrim(l.name), '')),
    entry_instructions = coalesce(cs.entry_instructions, nullif(btrim(l.entry_instructions), '')),
    parking_instructions = coalesce(cs.parking_instructions, nullif(btrim(l.parking_instructions), '')),
    wifi = coalesce(
      cs.wifi,
      nullif(btrim(concat_ws(' / ', nullif(btrim(l.wifi_name), ''), nullif(btrim(l.wifi_password), ''))), '')
    ),
    location_contact = coalesce(
      cs.location_contact,
      nullif(btrim(concat_ws(' · ', nullif(btrim(l.contact_name), ''), nullif(btrim(l.contact_email), ''))), '')
    )
from public.shoots s
join public.locations l on l.id = s.location_id
where s.id = cs.shoot_id;

create or replace function public.set_call_sheet_location(
  p_id uuid,
  p_location_name text default null,
  p_location_address text default null,
  p_entry_instructions text default null,
  p_parking_instructions text default null,
  p_wifi text default null,
  p_location_contact text default null,
  p_nearest_hospital text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row call_sheets%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only an active, non-viewer staff member can edit a call sheet.'
      using errcode = 'insufficient_privilege';
  end if;

  if p_id is null then
    raise exception 'p_id is required'
      using errcode = 'invalid_parameter_value';
  end if;

  update call_sheets
  set location_name = nullif(btrim(coalesce(p_location_name, '')), ''),
      location_address = nullif(btrim(coalesce(p_location_address, '')), ''),
      entry_instructions = nullif(btrim(coalesce(p_entry_instructions, '')), ''),
      parking_instructions = nullif(btrim(coalesce(p_parking_instructions, '')), ''),
      wifi = nullif(btrim(coalesce(p_wifi, '')), ''),
      location_contact = nullif(btrim(coalesce(p_location_contact, '')), ''),
      nearest_hospital = nullif(btrim(coalesce(p_nearest_hospital, '')), ''),
      updated_at = now()
  where id = p_id
  returning * into v_row;

  if not found then
    raise exception 'Call sheet not found.'
      using errcode = 'P0002';
  end if;

  return to_jsonb(v_row);
end;
$$;

revoke all on function public.set_call_sheet_location(uuid, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.set_call_sheet_location(uuid, text, text, text, text, text, text, text) to authenticated;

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
  if (r.expires_at is not null and now() > r.expires_at) or s.shoot_date + 30 < current_date then
    return jsonb_build_object('status', 'expired');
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
