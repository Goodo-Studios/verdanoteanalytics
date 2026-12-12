-- US-040: one Google Calendar event per shoot (production only).
--
-- Every 10 minutes the cron job calls shoot-calendar-sync with {"sweep":true} and the service role
-- key from the Vault (same pattern as 20261208100004), at public.edge_function_url(). The app also calls it for one shoot right
-- after a shoot is added, changed or deleted. The sweep brings every shoot from 30 days ago on in
-- step and deletes events whose shoot is gone (a deleted, that is cancelled, shoot).
--
-- Off by default twice over, so this job does nothing until Google Calendar is connected:
--   1. The function answers "not_configured" until the four secrets GOOGLE_CALENDAR_CLIENT_ID,
--      GOOGLE_CALENDAR_CLIENT_SECRET, GOOGLE_CALENDAR_REFRESH_TOKEN and GOOGLE_CALENDAR_ID are set.
--   2. It answers "switch_off" until the outbound_switches row 'shoot_calendar_sync' exists and is
--      enabled. No row is made here.
-- Turn the switch on only after the old dashboard's calendar job (HQ cron, run-shoot-calendar-sync.sh)
-- is off: it writes to the same calendar with the same event keys.
--
-- Turn on:   insert into public.outbound_switches (name, enabled, note)
--              values ('shoot_calendar_sync', true, 'Google Calendar event per shoot (US-040)')
--              on conflict (name) do update set enabled = true;
-- Turn off:  update public.outbound_switches set enabled = false where name = 'shoot_calendar_sync';
-- Rollback:  select cron.unschedule('shoot-calendar-sync-every-10-minutes');
-- Staging:   scripts/staging-lockdown.sql removes every cron job after each staging deploy.

create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
declare
  r record;
begin
  for r in select jobid from cron.job where jobname = 'shoot-calendar-sync-every-10-minutes' loop
    perform cron.unschedule(r.jobid);
  end loop;
end;
$$;

select cron.schedule(
  'shoot-calendar-sync-every-10-minutes',
  '*/10 * * * *',
  $$
    select net.http_post(
      url     := public.edge_function_url('shoot-calendar-sync'),
      headers := json_build_object(
        'Authorization',
        'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'service_role_key'
          limit 1
        ),
        'Content-Type', 'application/json'
      )::jsonb,
      body    := '{"sweep":true}'::jsonb,
      timeout_milliseconds := 55000
    )
  $$
);

comment on column public.shoots.google_calendar_event_id is
  'Id of this shoot''s event on the shared Goodo Studios Google Calendar, kept by the shoot-calendar-sync function (US-040). Carried over from the old dashboard, whose events it takes over.';

-- Verify after applying:
--   select jobname, schedule, active from cron.job where jobname = 'shoot-calendar-sync-every-10-minutes';
