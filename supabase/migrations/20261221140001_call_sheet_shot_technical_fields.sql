-- US-025. Older shots remain valid and keep their original public payload.
alter table public.call_sheet_shots
  add column lens text check (char_length(btrim(lens)) between 1 and 40),
  add column support text check (support in ('sticks', 'gimbal', 'dolly', 'handheld', 'slider')),
  add column camera_motion text check (camera_motion in ('static', 'push in', 'pull out', 'pan', 'tilt', 'orbit', 'tracking'));

-- The existing token-scoped read now includes technical fields on authored shots.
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
      ) || jsonb_strip_nulls(jsonb_build_object(
        'lens', x.lens, 'support', x.support, 'camera_motion', x.camera_motion
      )) order by x.position, x.created_at, x.id)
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
