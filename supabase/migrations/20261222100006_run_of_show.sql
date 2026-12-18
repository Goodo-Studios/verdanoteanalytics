-- US-059: a draft run of show per call sheet. Verdanote drafts it from the shoot's time blocks and
-- each asset's shot list (the draft is built in the app); a director or any staff member edits it,
-- and "published" puts it on the live call sheet.
--
-- call_sheet_run_of_show: one row per call sheet. `items` is the ordered list (each item says which
-- block it belongs to, its text, minutes, location and setup). `edited` is true once a person
-- changed the draft, so regenerating asks before replacing it. Staff read and write under the staff
-- row rules.
-- public_call_sheet_run_of_show: the published list for the shared call sheet. Service role only
-- (the public-link function). It answers nothing until a person publishes.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.call_sheet_run_of_show (
  call_sheet_id uuid        not null primary key references public.call_sheets(id) on delete cascade,
  items         jsonb       not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 300 and pg_column_size(items) < 120000),
  edited        boolean     not null default false,
  published     boolean     not null default false,
  generated_at  timestamptz,
  updated_at    timestamptz not null default now(),
  updated_by    uuid        default auth.uid() references auth.users(id) on delete set null
);
comment on table public.call_sheet_run_of_show is
  'US-059: draft run of show of a call sheet. Drafted in the app from time blocks and shot lists, edited by staff, shown on the live call sheet once published.';

create or replace function public.call_sheet_run_of_show_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
revoke all on function public.call_sheet_run_of_show_stamp() from public, anon, authenticated;
drop trigger if exists call_sheet_run_of_show_stamp on public.call_sheet_run_of_show;
create trigger call_sheet_run_of_show_stamp before insert or update on public.call_sheet_run_of_show
  for each row execute function public.call_sheet_run_of_show_stamp();

alter table public.call_sheet_run_of_show enable row level security;
revoke all on table public.call_sheet_run_of_show from public, anon, authenticated;
grant select, insert, update, delete on table public.call_sheet_run_of_show to authenticated;
grant all on table public.call_sheet_run_of_show to service_role;
drop policy if exists call_sheet_run_of_show_staff_all on public.call_sheet_run_of_show;
create policy call_sheet_run_of_show_staff_all on public.call_sheet_run_of_show for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

create or replace function public.public_call_sheet_run_of_show(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.public_link_registry%rowtype;
  cs public.call_sheets%rowtype;
  v public.call_sheet_run_of_show%rowtype;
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
  select * into v from public.call_sheet_run_of_show where call_sheet_id = cs.id and published;
  if not found then
    return jsonb_build_object('status', 'ok', 'published', false, 'items', '[]'::jsonb);
  end if;
  return jsonb_build_object('status', 'ok', 'published', true, 'items', v.items, 'updated_at', v.updated_at);
end;
$$;
revoke all on function public.public_call_sheet_run_of_show(text) from public, anon, authenticated;
grant execute on function public.public_call_sheet_run_of_show(text) to service_role;
