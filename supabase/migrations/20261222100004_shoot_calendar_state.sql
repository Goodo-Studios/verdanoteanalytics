-- US-053: the Google Calendar sync shows what happened on the shoot itself.
--
-- shoot_calendar_state: one row per shoot the sync has touched. `error` is the last failed
-- calendar call (cleared when a later sync succeeds), shown on the shoot until then; the sweep
-- that runs every 10 minutes retries it. `synced_at` is the last time the event was in step.
-- shoot_calendar_log: a short history on the shoot. kind 'overwritten' means someone edited the
-- event directly in Google Calendar and Verdanote put it back (Verdanote is the source of truth);
-- detail says which fields they changed. kind 'error' records a new failure message.
--
-- Only the shoot-calendar-sync function (service role) writes. Staff read.
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.shoot_calendar_state (
  shoot_id  uuid        not null primary key references public.shoots(id) on delete cascade,
  error     text,
  error_at  timestamptz,
  synced_at timestamptz
);
comment on table public.shoot_calendar_state is
  'US-053: last Google Calendar sync result per shoot. error shows on the shoot until a later sync clears it.';

create table if not exists public.shoot_calendar_log (
  id         uuid        not null default gen_random_uuid() primary key,
  shoot_id   uuid        not null references public.shoots(id) on delete cascade,
  kind       text        not null check (kind in ('overwritten', 'error')),
  detail     text        not null check (char_length(detail) <= 400),
  created_at timestamptz not null default now()
);
create index if not exists shoot_calendar_log_shoot_idx on public.shoot_calendar_log (shoot_id, created_at desc);
comment on table public.shoot_calendar_log is
  'US-053: edits made directly in Google Calendar that Verdanote replaced, and new sync failures, per shoot.';

do $$
declare t text;
begin
  foreach t in array array['shoot_calendar_state', 'shoot_calendar_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))$p$,
      t || '_staff_select', t);
  end loop;
end;
$$;
