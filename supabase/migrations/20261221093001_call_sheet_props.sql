-- US-015: prop checklist per call sheet, drafted from each linked asset's brief and script by the
-- generate-prop-list edge function (Anthropic, key server side), then owned by people.
--
-- call_sheet_props holds the list: item, quantity, which asset, how it is sourced ('Shipped to
-- studio' or 'Buy in person'), a "have it" check and an optional link to a Props row. Sourcing and
-- "have it" are set by a person, never by the model: a row the model drafts (origin 'ai') must
-- arrive with no sourcing and unchecked. Staff (Chloe, Mariah and every other builder or
-- employee) read, add, edit, check and delete rows under the staff row rules. No returns tracking.
--
-- edited marks a drafted row a person changed, so regenerating can ask before replacing it.
-- public_call_sheet_props gives the shared call sheet the list read only (service role, through
-- the public-link function), with the same token and revoke checks as public_call_sheet_get.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.call_sheet_props (
  id             uuid        not null default gen_random_uuid() primary key,
  call_sheet_id  uuid        not null references public.call_sheets(id) on delete cascade,
  shoot_asset_id uuid        references public.shoot_assets(id) on delete set null,
  item           text        not null check (char_length(btrim(item)) between 1 and 300),
  quantity       integer     not null default 1 check (quantity between 1 and 999),
  sourcing       text        check (sourcing is null or sourcing in ('shipped_to_studio', 'buy_in_person')),
  have_it        boolean     not null default false,
  prop_id        uuid        references public.props(id) on delete set null,
  origin         text        not null default 'staff' check (origin in ('ai', 'staff')),
  edited         boolean     not null default false,
  position       integer     not null default 0 check (position >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  updated_by     uuid        default auth.uid() references auth.users(id) on delete set null
);
create index if not exists call_sheet_props_sheet_idx on public.call_sheet_props (call_sheet_id, position);
comment on table public.call_sheet_props is
  'US-015: prop checklist of a call sheet. Drafted from briefs by generate-prop-list (origin ai), owned by staff. sourcing and have_it are set by people only.';

-- A drafted row never carries a person's decision; a person's change to a drafted row marks it
-- edited; every change stamps updated_at and who.
create or replace function public.call_sheet_props_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and new.origin = 'ai' and (new.sourcing is not null or new.have_it or new.prop_id is not null) then
    raise exception 'A drafted prop arrives with no sourcing, unchecked and unlinked; a person sets those.' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    if new.origin is distinct from old.origin then
      raise exception 'A prop''s origin cannot change.' using errcode = '22023';
    end if;
    if old.origin = 'ai' and (new.item is distinct from old.item or new.quantity is distinct from old.quantity
        or new.shoot_asset_id is distinct from old.shoot_asset_id or new.sourcing is distinct from old.sourcing
        or new.have_it is distinct from old.have_it or new.prop_id is distinct from old.prop_id) then
      new.edited := true;
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
revoke all on function public.call_sheet_props_stamp() from public, anon, authenticated;

drop trigger if exists call_sheet_props_stamp on public.call_sheet_props;
create trigger call_sheet_props_stamp before insert or update on public.call_sheet_props
  for each row execute function public.call_sheet_props_stamp();
drop trigger if exists call_sheet_props_asset_check on public.call_sheet_props;
create trigger call_sheet_props_asset_check before insert or update of shoot_asset_id, call_sheet_id on public.call_sheet_props
  for each row execute function public.call_sheet_asset_matches_shoot();

alter table public.call_sheet_props enable row level security;
revoke all on table public.call_sheet_props from public, anon, authenticated;
grant select, insert, update, delete on table public.call_sheet_props to authenticated;
grant all on table public.call_sheet_props to service_role;
drop policy if exists call_sheet_props_staff_all on public.call_sheet_props;
create policy call_sheet_props_staff_all on public.call_sheet_props for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- The shared call sheet's read-only prop list. Service role only (the public-link function).
-- generated is false until a list exists, so the page can say "Not generated yet".
create or replace function public.public_call_sheet_props(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.public_link_registry%rowtype;
  cs public.call_sheets%rowtype;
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
  if cs.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'props', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'item', p.item, 'quantity', p.quantity, 'asset_id', p.shoot_asset_id,
        'sourcing', p.sourcing, 'have_it', p.have_it
      ) order by p.position, p.created_at, p.id)
      from public.call_sheet_props p where p.call_sheet_id = cs.id
    ), '[]'::jsonb),
    'updated_at', (select max(p.updated_at) from public.call_sheet_props p where p.call_sheet_id = cs.id)
  );
end;
$$;
revoke all on function public.public_call_sheet_props(text) from public, anon, authenticated;
grant execute on function public.public_call_sheet_props(text) to service_role;
