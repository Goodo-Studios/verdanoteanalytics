-- US-056: the pre-pro intake form of a shoot. One row per shoot; every answer is a string under the
-- field's key in `answers`. The field list is src/features/dashboard/intakeFormConfig.ts, so the
-- team's final question lists change there with no migration. Staff read and write under the staff
-- row rules; nobody else has any access.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.shoot_intake (
  shoot_id   uuid        not null primary key references public.shoots(id) on delete cascade,
  answers    jsonb       not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object' and pg_column_size(answers) < 60000),
  updated_by uuid        default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
comment on table public.shoot_intake is
  'US-056: pre-pro intake answers per shoot, keyed by the field keys in intakeFormConfig.ts. Staff only.';

create or replace function public.shoot_intake_stamp()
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
revoke all on function public.shoot_intake_stamp() from public, anon, authenticated;
drop trigger if exists shoot_intake_stamp on public.shoot_intake;
create trigger shoot_intake_stamp before insert or update on public.shoot_intake
  for each row execute function public.shoot_intake_stamp();

alter table public.shoot_intake enable row level security;
revoke all on table public.shoot_intake from public, anon, authenticated;
grant select, insert, update, delete on table public.shoot_intake to authenticated;
grant all on table public.shoot_intake to service_role;
drop policy if exists shoot_intake_staff_all on public.shoot_intake;
create policy shoot_intake_staff_all on public.shoot_intake for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));
