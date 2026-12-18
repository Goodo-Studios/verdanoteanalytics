-- US-047: the client adds the tracking number through a no-login link.
--
-- Ellie spends days chasing clients for tracking numbers. Each product shipment gets a link the
-- client opens with no login and enters the number and carrier straight into Verdanote. The link
-- shows only the client's name, what is being shipped and the current tracking number; it exposes
-- no creator, address, login or other client data. Links never expire (company policy), so there
-- is no revoke state: staff can make a new link, which stops the old one.
--
-- 1. shipment_tracking.client_token (secret) and client_added_at (when the client entered it).
-- 2. shipment_tracking_client_link(): staff ask for a shipment's link (made on first use, or
--    renewed with p_renew).
-- 3. public_shipment_get() and public_shipment_set(): called only by the public-link edge function
--    (service role). set records the number and carrier, and moves "No tracking yet" to "In transit".
-- 4. The sync to the creator tracking row also sets footage due (product ETA plus 5 days) when a
--    tracking number and an ETA are both known and footage due is still empty.
--
-- No explicit transaction: the Verdanote migration runner handles that.

-- client_token is what staff copy; client_token_hash is what the edge function looks up (it only
-- ever holds the hash of the address it was given). Both are set together by the function below.
alter table public.shipment_tracking
  add column if not exists client_token text,
  add column if not exists client_token_hash text,
  add column if not exists client_added_at timestamptz;

create unique index if not exists shipment_tracking_client_token_hash_key
  on public.shipment_tracking (client_token_hash) where client_token_hash is not null;

-- ---------------------------------------------------------------- staff: ask for the link
create or replace function public.shipment_tracking_client_link(p_id uuid, p_renew boolean default false)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can make a tracking link.' using errcode = '42501';
  end if;
  select client_token into v_token from public.shipment_tracking where id = p_id and lane = 'creator' and item = 'product';
  if not found then
    raise exception 'That product shipment does not exist.' using errcode = 'P0002';
  end if;
  if v_token is null or p_renew then
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    update public.shipment_tracking set client_token = v_token, client_token_hash = public.public_link_hash(v_token) where id = p_id;
  end if;
  return v_token;
end;
$$;
revoke all on function public.shipment_tracking_client_link(uuid, boolean) from public, anon;
grant execute on function public.shipment_tracking_client_link(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- public: read and set
create or replace function public.public_shipment_get(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.shipment_tracking%rowtype;
  v_client text;
begin
  if p_token_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into s from public.shipment_tracking
   where client_token_hash = p_token_hash
     and lane = 'creator' and item = 'product';
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select name into v_client from public.clients where slug = s.client_slug;
  return jsonb_build_object(
    'status', 'ok',
    'client_name', coalesce(v_client, ''),
    'item', s.item,
    'tracking_number', s.tracking_number,
    'carrier', s.carrier,
    'shipment_status', s.status,
    'delivered', s.status in ('Delivered', 'Creator confirmed received')
  );
end;
$$;
revoke all on function public.public_shipment_get(text) from public, anon, authenticated;
grant execute on function public.public_shipment_get(text) to service_role;

create or replace function public.public_shipment_set(p_token_hash text, p_carrier text, p_tracking_number text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.shipment_tracking%rowtype;
  v_number text;
  v_carrier text;
begin
  if p_token_hash is null then
    return 'not_found';
  end if;
  select * into s from public.shipment_tracking
   where client_token_hash = p_token_hash
     and lane = 'creator' and item = 'product'
   for update;
  if not found then
    return 'not_found';
  end if;
  v_number := btrim(coalesce(p_tracking_number, ''));
  v_carrier := nullif(btrim(coalesce(p_carrier, '')), '');
  if char_length(v_number) not between 6 and 100 or v_number !~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]*$' then
    return 'invalid';
  end if;
  if v_carrier is not null and v_carrier not in ('UPS', 'USPS', 'FedEx', 'DHL', 'OnTrac', 'Amazon', 'SPX', 'CIRRO', 'Canada Post', 'Other') then
    return 'invalid';
  end if;
  if s.status in ('Delivered', 'Creator confirmed received') then
    return 'delivered';
  end if;
  update public.shipment_tracking
     set tracking_number = v_number,
         carrier = v_carrier,
         status = case when status = 'No tracking yet' then 'In transit' else status end,
         client_added_at = now()
   where id = s.id;
  return 'ok';
end;
$$;
revoke all on function public.public_shipment_set(text, text, text) from public, anon, authenticated;
grant execute on function public.public_shipment_set(text, text, text) to service_role;

-- ---------------------------------------------------------------- footage due follows the ETA
-- Same body as 20261221070001, plus: a product shipment with a tracking number and an ETA sets the
-- row's footage due to the ETA plus 5 days when footage due is still empty (Ellie's own date wins).
create or replace function public.shipment_tracking_sync_production()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_tracking text;
begin
  if new.creator_production_id is null then
    return new;
  end if;
  v_tracking := case
    when new.tracking_number is null then new.status
    when new.carrier is null or new.carrier = 'Other' then new.tracking_number
    else new.carrier || ' ' || new.tracking_number
  end;
  if new.item = 'product' then
    update public.creator_productions
       set product_tracking = v_tracking,
           product_eta = new.eta,
           product_stage = public.shipment_tracking_product_stage(new.status),
           footage_due = case
             when footage_due is null and new.tracking_number is not null and new.eta is not null then new.eta + 5
             else footage_due
           end
     where id = new.creator_production_id;
  else
    update public.creator_productions
       set prop_tracking = v_tracking
     where id = new.creator_production_id;
  end if;
  return new;
end;
$$;
