-- US-051: a prop purchase is logged once.
--
-- Ellie used to log each prop purchase on the contract register and again with the Mercury
-- receipt. prop_purchases records cost, vendor, date and the receipt once; Production > Prop
-- purchases is the register that reads from it, with a "matched to Mercury" flag staff set by
-- hand for now (no Mercury link yet).
--
-- Staff (builder or employee) read and write the table and the private prop-receipts bucket.
-- Nobody else, client logins included, can reach either.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table public.prop_purchases (
  id uuid primary key default gen_random_uuid(),
  item text not null check (char_length(btrim(item)) between 1 and 200),
  cost numeric(10, 2) not null check (cost >= 0),
  vendor text check (vendor is null or char_length(vendor) <= 200),
  purchased_on date not null default current_date,
  client_slug text references public.clients(slug) on delete set null,
  prop_id uuid references public.props(id) on delete set null,
  receipt_path text,
  mercury_matched boolean not null default false,
  mercury_matched_at timestamptz,
  notes text check (notes is null or char_length(notes) <= 2000),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index prop_purchases_purchased_on_idx on public.prop_purchases (purchased_on desc);
create index prop_purchases_client_idx on public.prop_purchases (client_slug);

alter table public.prop_purchases enable row level security;
revoke all on table public.prop_purchases from public, anon, authenticated;
grant select, insert, update, delete on table public.prop_purchases to authenticated;

create policy "Staff read prop_purchases" on public.prop_purchases
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
create policy "Staff manage prop_purchases" on public.prop_purchases
  for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- updated_at and the matched-on date follow the row.
create or replace function public.prop_purchases_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if new.mercury_matched and (tg_op = 'INSERT' or not old.mercury_matched) then
    new.mercury_matched_at := now();
  elsif not new.mercury_matched then
    new.mercury_matched_at := null;
  end if;
  return new;
end;
$$;
create trigger prop_purchases_touch
  before insert or update on public.prop_purchases
  for each row execute function public.prop_purchases_touch();

-- ---------------------------------------------------------------- receipts
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('prop-receipts', 'prop-receipts', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy "Staff read prop-receipts" on storage.objects
  for select to authenticated
  using (bucket_id = 'prop-receipts'
         and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role))));
create policy "Staff write prop-receipts" on storage.objects
  for all to authenticated
  using (bucket_id = 'prop-receipts'
         and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
              or (select public.has_role((select auth.uid()), 'employee'::public.app_role))))
  with check (bucket_id = 'prop-receipts'
              and ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
                   or (select public.has_role((select auth.uid()), 'employee'::public.app_role))));
