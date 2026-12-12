-- US-026: props and product inventory for the studio clean-out.
--
-- What this adds
--   storage_bins        bins and shelves at the studio. code is what is printed on the label
--                       (B12, SHELF-A), unique ignoring case.
--   client_products     a simple per-client product list (client_slug, name, active). US-004's
--                       product dropdown on Tracking reads this same list.
--   product_inventory   client products held at the studio: product, bin, quantity, condition,
--                       received date, notes, photo, outcome (Returned, Used up, Thrown away, Kept).
--   props               new columns bin_id, quantity, condition, photo_path, checked_at. Existing
--                       rows and columns are kept. bin_number stays and is kept in step with bin_id
--                       by a trigger: set bin_id and bin_number becomes the bin's code; type a bin
--                       number (the old prop functions) and it links to that bin, making it if new.
--   inventory-photos    private bucket for item photos; staff read and write.
--
-- Access: staff (builder or employee) read every new table; nobody writes them directly. Writes go
-- through the checked functions below, each refusing anyone who is not builder or employee.

-- ---------------------------------------------------------------------------- tables

create table public.storage_bins (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  kind text not null default 'bin',
  area text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storage_bins_code_check check (code = btrim(code) and length(code) between 1 and 40),
  constraint storage_bins_kind_check check (kind in ('bin', 'shelf', 'other'))
);
create unique index storage_bins_code_key on public.storage_bins (upper(code));

create table public.client_products (
  id uuid primary key default gen_random_uuid(),
  client_slug text not null references public.clients (slug) on delete cascade,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_products_name_check check (name = btrim(name) and length(name) between 1 and 200)
);
create unique index client_products_client_name_key on public.client_products (client_slug, lower(name));

create table public.product_inventory (
  id uuid primary key default gen_random_uuid(),
  client_product_id uuid not null references public.client_products (id) on delete restrict,
  bin_id uuid references public.storage_bins (id) on delete set null,
  quantity integer not null default 1,
  condition text,
  received_on date,
  notes text,
  photo_path text,
  outcome text,
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_inventory_quantity_check check (quantity >= 0),
  constraint product_inventory_condition_check check (condition is null or condition in ('New', 'Good', 'Worn', 'Damaged')),
  constraint product_inventory_outcome_check check (outcome is null or outcome in ('Returned', 'Used up', 'Thrown away', 'Kept'))
);
create index product_inventory_product_idx on public.product_inventory (client_product_id);
create index product_inventory_bin_idx on public.product_inventory (bin_id);

alter table public.props
  add column bin_id uuid references public.storage_bins (id) on delete set null,
  add column quantity integer not null default 1,
  add column condition text,
  add column photo_path text,
  add column checked_at timestamptz,
  add constraint props_quantity_check check (quantity >= 0),
  add constraint props_condition_check check (condition is null or condition in ('New', 'Good', 'Worn', 'Damaged'));
create index props_bin_id_idx on public.props (bin_id);

-- ---------------------------------------------------------------------------- row rules

alter table public.storage_bins enable row level security;
alter table public.client_products enable row level security;
alter table public.product_inventory enable row level security;

revoke all on table public.storage_bins from public, anon, authenticated;
revoke all on table public.client_products from public, anon, authenticated;
revoke all on table public.product_inventory from public, anon, authenticated;
grant select on table public.storage_bins to authenticated;
grant select on table public.client_products to authenticated;
grant select on table public.product_inventory to authenticated;

create policy "Staff read storage_bins" on public.storage_bins
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
create policy "Staff read client_products" on public.client_products
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
create policy "Staff read product_inventory" on public.product_inventory
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- ---------------------------------------------------------------------------- bin code on props

-- Keeps props.bin_number and props.bin_id in step. Runs inside the checked functions (they are
-- the only writers), so it needs no rights of its own.
create or replace function public.props_sync_bin()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_code text;
begin
  if (tg_op = 'INSERT' and new.bin_id is not null)
     or (tg_op = 'UPDATE' and new.bin_id is distinct from old.bin_id) then
    if new.bin_id is null then
      new.bin_number := null;
    else
      select code into new.bin_number from public.storage_bins where id = new.bin_id;
    end if;
  elsif tg_op = 'INSERT' or new.bin_number is distinct from old.bin_number then
    v_code := upper(nullif(btrim(coalesce(new.bin_number, '')), ''));
    if v_code is null then
      new.bin_number := null;
      new.bin_id := null;
    else
      select id, code into new.bin_id, new.bin_number from public.storage_bins where upper(code) = v_code;
      if new.bin_id is null then
        insert into public.storage_bins (code) values (left(v_code, 40))
        returning id, code into new.bin_id, new.bin_number;
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.props_sync_bin() from public, anon, authenticated;

create trigger props_sync_bin
  before insert or update of bin_id, bin_number on public.props
  for each row execute function public.props_sync_bin();

-- ---------------------------------------------------------------------------- checked functions

create or replace function public.save_storage_bin(
  p_id uuid, p_code text, p_kind text default 'bin', p_area text default null,
  p_notes text default null, p_active boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := upper(nullif(btrim(coalesce(p_code, '')), ''));
  v_kind text := coalesce(nullif(btrim(coalesce(p_kind, '')), ''), 'bin');
  v_row public.storage_bins%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can change bins.' using errcode = '42501';
  end if;
  if v_code is null or length(v_code) > 40 then
    raise exception 'A bin needs a label of 1 to 40 characters.' using errcode = '22023';
  end if;
  if v_kind not in ('bin', 'shelf', 'other') then
    raise exception 'A bin is a bin, a shelf or other.' using errcode = '22023';
  end if;
  begin
    if p_id is null then
      insert into public.storage_bins (code, kind, area, notes, active)
      values (v_code, v_kind, nullif(btrim(coalesce(p_area, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''), coalesce(p_active, true))
      returning * into v_row;
    else
      update public.storage_bins
         set code = v_code, kind = v_kind, area = nullif(btrim(coalesce(p_area, '')), ''),
             notes = nullif(btrim(coalesce(p_notes, '')), ''), active = coalesce(p_active, true), updated_at = now()
       where id = p_id
       returning * into v_row;
      if not found then
        raise exception 'Bin not found.' using errcode = 'P0002';
      end if;
      -- Props keep the bin's label as text too.
      update public.props set bin_number = v_row.code, updated_at = now()
       where bin_id = v_row.id and bin_number is distinct from v_row.code;
    end if;
  exception when unique_violation then
    raise exception 'There is already a bin labelled %.', v_code using errcode = '23505';
  end;
  return to_jsonb(v_row);
end;
$$;

-- Adds a product to a client's list, or renames or (de)activates one. Adding a name the client
-- already has returns that product (reactivated) instead of a duplicate.
create or replace function public.save_client_product(
  p_id uuid, p_client_slug text, p_name text, p_active boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := nullif(btrim(coalesce(p_name, '')), '');
  v_row public.client_products%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can change client products.' using errcode = '42501';
  end if;
  if v_name is null or length(v_name) > 200 then
    raise exception 'A product needs a name.' using errcode = '22023';
  end if;
  if p_id is null then
    if not exists (select 1 from public.clients where slug = p_client_slug) then
      raise exception 'Client not found.' using errcode = 'P0002';
    end if;
    select * into v_row from public.client_products
     where client_slug = p_client_slug and lower(name) = lower(v_name);
    if found then
      if not v_row.active then
        update public.client_products set active = true, updated_at = now()
         where id = v_row.id
         returning * into v_row;
      end if;
      return to_jsonb(v_row);
    end if;
    insert into public.client_products (client_slug, name, active)
    values (p_client_slug, v_name, coalesce(p_active, true))
    returning * into v_row;
  else
    begin
      update public.client_products
         set name = v_name, active = coalesce(p_active, true), updated_at = now()
       where id = p_id
       returning * into v_row;
    exception when unique_violation then
      raise exception 'This client already has a product called %.', v_name using errcode = '23505';
    end;
    if not found then
      raise exception 'Product not found.' using errcode = 'P0002';
    end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.save_product_inventory(
  p_id uuid, p_client_product_id uuid, p_bin_id uuid default null, p_quantity integer default 1,
  p_condition text default null, p_received_on date default null, p_notes text default null,
  p_photo_path text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_condition text := nullif(btrim(coalesce(p_condition, '')), '');
  v_row public.product_inventory%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can change product inventory.' using errcode = '42501';
  end if;
  if p_client_product_id is null or not exists (select 1 from public.client_products where id = p_client_product_id) then
    raise exception 'Pick a product.' using errcode = '22023';
  end if;
  if coalesce(p_quantity, 1) < 0 then
    raise exception 'Quantity must be zero or more.' using errcode = '22023';
  end if;
  if v_condition is not null and v_condition not in ('New', 'Good', 'Worn', 'Damaged') then
    raise exception 'Condition must be New, Good, Worn or Damaged.' using errcode = '22023';
  end if;
  if p_bin_id is not null and not exists (select 1 from public.storage_bins where id = p_bin_id) then
    raise exception 'Bin not found.' using errcode = 'P0002';
  end if;
  if p_id is null then
    insert into public.product_inventory (client_product_id, bin_id, quantity, condition, received_on, notes, photo_path, checked_at)
    values (p_client_product_id, p_bin_id, coalesce(p_quantity, 1), v_condition, coalesce(p_received_on, current_date),
            nullif(btrim(coalesce(p_notes, '')), ''), nullif(btrim(coalesce(p_photo_path, '')), ''), now())
    returning * into v_row;
  else
    update public.product_inventory
       set client_product_id = p_client_product_id, bin_id = p_bin_id, quantity = coalesce(p_quantity, 1),
           condition = v_condition, received_on = p_received_on, notes = nullif(btrim(coalesce(p_notes, '')), ''),
           photo_path = nullif(btrim(coalesce(p_photo_path, '')), ''), updated_at = now()
     where id = p_id
     returning * into v_row;
    if not found then
      raise exception 'Item not found.' using errcode = 'P0002';
    end if;
  end if;
  return to_jsonb(v_row);
end;
$$;

create or replace function public.delete_product_inventory(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can delete product inventory.' using errcode = '42501';
  end if;
  delete from public.product_inventory where id = p_id;
  if not found then
    raise exception 'Item not found.' using errcode = 'P0002';
  end if;
end;
$$;

-- Quantity, condition and photo of a prop (its other details stay with update_prop).
create or replace function public.set_prop_inventory(
  p_id uuid, p_quantity integer, p_condition text default null, p_photo_path text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_condition text := nullif(btrim(coalesce(p_condition, '')), '');
  v_row public.props%rowtype;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can edit a prop.' using errcode = '42501';
  end if;
  if coalesce(p_quantity, 1) < 0 then
    raise exception 'Quantity must be zero or more.' using errcode = '22023';
  end if;
  if v_condition is not null and v_condition not in ('New', 'Good', 'Worn', 'Damaged') then
    raise exception 'Condition must be New, Good, Worn or Damaged.' using errcode = '22023';
  end if;
  update public.props
     set quantity = coalesce(p_quantity, 1), condition = v_condition,
         photo_path = nullif(btrim(coalesce(p_photo_path, '')), ''), updated_at = now()
   where id = p_id
   returning * into v_row;
  if not found then
    raise exception 'Prop not found.' using errcode = 'P0002';
  end if;
  return to_jsonb(v_row);
end;
$$;

-- Moves a prop or a product into a bin (null: no bin).
create or replace function public.move_inventory_item(p_kind text, p_id uuid, p_bin_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_out jsonb;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can move items.' using errcode = '42501';
  end if;
  if p_bin_id is not null and not exists (select 1 from public.storage_bins where id = p_bin_id) then
    raise exception 'Bin not found.' using errcode = 'P0002';
  end if;
  if p_kind = 'prop' then
    update public.props set bin_id = p_bin_id, at_studio = true, checked_at = now(), updated_at = now()
     where id = p_id returning to_jsonb(props.*) into v_out;
  elsif p_kind = 'product' then
    update public.product_inventory set bin_id = p_bin_id, checked_at = now(), updated_at = now()
     where id = p_id returning to_jsonb(product_inventory.*) into v_out;
  else
    raise exception 'Kind must be prop or product.' using errcode = '22023';
  end if;
  if v_out is null then
    raise exception 'Item not found.' using errcode = 'P0002';
  end if;
  return v_out;
end;
$$;

-- The stock-take tap. 'here': seen in its bin today (clears any outcome). An outcome: gone.
-- Props take Returned, Thrown away or Kept; products also take Used up.
create or replace function public.mark_inventory_item(p_kind text, p_id uuid, p_state text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_state text := nullif(btrim(coalesce(p_state, '')), '');
  v_out jsonb;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only active staff can check items.' using errcode = '42501';
  end if;
  if p_kind = 'prop' then
    if v_state is null or v_state not in ('here', 'Returned', 'Thrown away', 'Kept') then
      raise exception 'A prop is here, Returned, Thrown away or Kept.' using errcode = '22023';
    end if;
    update public.props
       set return_status = case when v_state = 'here' then null else v_state end,
           at_studio = (v_state = 'here'), checked_at = now(), updated_at = now()
     where id = p_id returning to_jsonb(props.*) into v_out;
  elsif p_kind = 'product' then
    if v_state is null or v_state not in ('here', 'Returned', 'Used up', 'Thrown away', 'Kept') then
      raise exception 'A product is here, Returned, Used up, Thrown away or Kept.' using errcode = '22023';
    end if;
    update public.product_inventory
       set outcome = case when v_state = 'here' then null else v_state end, checked_at = now(), updated_at = now()
     where id = p_id returning to_jsonb(product_inventory.*) into v_out;
  else
    raise exception 'Kind must be prop or product.' using errcode = '22023';
  end if;
  if v_out is null then
    raise exception 'Item not found.' using errcode = 'P0002';
  end if;
  return v_out;
end;
$$;

revoke all on function public.save_storage_bin(uuid, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.save_client_product(uuid, text, text, boolean) from public, anon, authenticated;
revoke all on function public.save_product_inventory(uuid, uuid, uuid, integer, text, date, text, text) from public, anon, authenticated;
revoke all on function public.delete_product_inventory(uuid) from public, anon, authenticated;
revoke all on function public.set_prop_inventory(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.move_inventory_item(text, uuid, uuid) from public, anon, authenticated;
revoke all on function public.mark_inventory_item(text, uuid, text) from public, anon, authenticated;
grant execute on function public.save_storage_bin(uuid, text, text, text, text, boolean) to authenticated;
grant execute on function public.save_client_product(uuid, text, text, boolean) to authenticated;
grant execute on function public.save_product_inventory(uuid, uuid, uuid, integer, text, date, text, text) to authenticated;
grant execute on function public.delete_product_inventory(uuid) to authenticated;
grant execute on function public.set_prop_inventory(uuid, integer, text, text) to authenticated;
grant execute on function public.move_inventory_item(text, uuid, uuid) to authenticated;
grant execute on function public.mark_inventory_item(text, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------- photos

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inventory-photos', 'inventory-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "Staff read inventory-photos" on storage.objects
  for select to authenticated
  using (bucket_id = 'inventory-photos'
         and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role))));
create policy "Staff write inventory-photos" on storage.objects
  for all to authenticated
  using (bucket_id = 'inventory-photos'
         and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role))))
  with check (bucket_id = 'inventory-photos'
         and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role))));
