-- US-029: the Airbnb or Peerspace listing link comes back on the location
-- board a client opens (Chloe's ask for Autobrush, owner decision 2026-10-22,
-- old dashboard migration 079_location_board_listing_links.sql).
--
-- 20261117080001 left listing_url out of public_location_board_get when the
-- public links were ported. This re-creates the function with exactly one new
-- key, listing_url, and only when it is an http(s) address. Cost, cost period,
-- host contact, notes, wifi, parking and entry instructions stay off the
-- public page. Signature, return type and grants are unchanged.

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
  if r.expires_at is not null and now() > r.expires_at then
    return jsonb_build_object('status', 'expired');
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
