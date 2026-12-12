-- Capture a revision before calling the model. Include the actual checklist rows and review
-- so a later replacement can detect any edit, deletion, addition, review or competing draft.
create function public.call_sheet_checklist_state(p_sheet uuid, p_kind text)
returns jsonb
language plpgsql
stable
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_rows jsonb;
  v_review jsonb;
  v_edited integer;
begin
  if p_kind = 'props' then
    select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]'::jsonb),
           count(*) filter (where p.origin = 'staff' or p.edited or p.sourcing is not null or p.have_it or p.prop_id is not null)
      into v_rows, v_edited
      from public.call_sheet_props p where p.call_sheet_id = p_sheet;
  elsif p_kind = 'gear' then
    select coalesce(jsonb_agg(to_jsonb(g) order by g.id), '[]'::jsonb),
           count(*) filter (where g.origin = 'staff' or g.edited or g.packed)
      into v_rows, v_edited
      from public.call_sheet_gear g where g.call_sheet_id = p_sheet;
    select to_jsonb(r) into v_review from public.call_sheet_gear_reviews r where r.call_sheet_id = p_sheet;
  else
    raise exception 'Unknown checklist kind' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'revision', encode(sha256(convert_to(jsonb_build_array(v_rows, v_review)::text, 'UTF8')), 'hex'),
    'count', jsonb_array_length(v_rows),
    'editedCount', v_edited,
    'reviewed', v_review is not null
  );
end;
$$;

create function public.replace_call_sheet_checklist(p_sheet uuid, p_shoot uuid, p_kind text, p_revision text, p_items jsonb, p_actor uuid, p_automatic boolean
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The Edge Function authenticates the service or supplies the verified user ID.
  -- Hold the current staff grant through the write so a concurrent revocation cannot slip in.
  if p_automatic is true then
    if p_kind is distinct from 'gear' or p_actor is not null then
      return 'forbidden';
    end if;
  else
    perform 1 from public.user_roles
      where user_id = p_actor and role in ('builder', 'employee') for share;
    if not found then
      return 'forbidden';
    end if;
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Draft items must be an array' using errcode = '22023';
  end if;

  perform 1 from public.call_sheets where id = p_sheet and shoot_id = p_shoot and not revoked for share;
  if not found then
    return 'stale';
  end if;

  -- Staff can edit rows directly via PostgREST. Lock out those writes while comparing the
  -- revision and replacing rows. These locks are held only for the database call.
  if p_kind = 'props' then
    lock table public.call_sheet_props in share row exclusive mode;
  elsif p_kind = 'gear' then
    lock table public.call_sheet_gear, public.call_sheet_gear_reviews in share row exclusive mode;
  else
    raise exception 'Unknown checklist kind' using errcode = '22023';
  end if;
  if public.call_sheet_checklist_state(p_sheet, p_kind) ->> 'revision' is distinct from p_revision then
    return 'stale';
  end if;

  if p_kind = 'props' then
    delete from public.call_sheet_props where call_sheet_id = p_sheet;
    insert into public.call_sheet_props (call_sheet_id, shoot_asset_id, item, quantity, origin, position)
      select p_sheet, (item->>'asset_id')::uuid, item->>'item', (item->>'quantity')::integer, 'ai', ord - 1
      from jsonb_array_elements(p_items) with ordinality as draft(item, ord);
  else
    delete from public.call_sheet_gear where call_sheet_id = p_sheet;
    delete from public.call_sheet_gear_reviews where call_sheet_id = p_sheet;
    insert into public.call_sheet_gear (call_sheet_id, item, quantity, category, origin, position)
      select p_sheet, item->>'item', (item->>'quantity')::integer, item->>'category', 'ai', ord - 1
      from jsonb_array_elements(p_items) with ordinality as draft(item, ord);
  end if;
  return 'saved';
end;
$$;

revoke all on function public.call_sheet_checklist_state(uuid, text) from public, anon, authenticated;
revoke all on function public.replace_call_sheet_checklist(uuid, uuid, text, text, jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.call_sheet_checklist_state(uuid, text) to service_role;
grant execute on function public.replace_call_sheet_checklist(uuid, uuid, text, text, jsonb, uuid, boolean) to service_role;
