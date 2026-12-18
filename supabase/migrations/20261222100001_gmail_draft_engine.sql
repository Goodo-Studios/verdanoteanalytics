-- US-054: the Gmail draft engine. A staff member connects their own Gmail (gmail.compose, the
-- narrowest scope Google offers for making drafts) and the gmail-drafts edge function makes one
-- draft per person from a template. Verdanote never sends: the function has no send call.
--
-- gmail_connections: one row per staff user. The refresh token is stored encrypted (AES-GCM, key in
-- the GMAIL_TOKEN_KEY function secret), and the table has no grants for signed-in users at all, so
-- only the service role (the function) can read it. The app learns "connected as x@y" from the
-- function, never from this table.
-- email_templates: reusable subject and body with {{merge_fields}}. Staff read and edit.
-- email_draft_log: one row per draft made (who asked, which template, the Gmail draft id and
-- thread id). Staff read; only the function writes.
-- actor_availability_asks: "availability asked" for one actor on one shoot (or a tentative date
-- before the shoot exists). Staff read; only the function writes.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.gmail_connections (
  user_id           uuid        primary key references auth.users(id) on delete cascade,
  email             text        not null,
  refresh_token_enc text        not null,
  connected_at      timestamptz not null default now()
);
comment on table public.gmail_connections is
  'US-054: a staff user''s own Gmail connection for drafts. refresh_token_enc is AES-GCM encrypted by the gmail-drafts function; no signed-in user can read this table.';

create table if not exists public.email_templates (
  id         uuid        not null default gen_random_uuid() primary key,
  kind       text        not null check (kind in ('availability', 'talent_call_sheet', 'creator_outreach', 'other')),
  name       text        not null check (char_length(btrim(name)) between 1 and 120),
  subject    text        not null check (char_length(subject) between 1 and 300),
  body       text        not null check (char_length(body) between 1 and 8000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists email_templates_kind_name_idx on public.email_templates (kind, lower(name));
comment on table public.email_templates is 'US-054: draft templates with {{merge_fields}}. Shared by actor availability, talent call sheet and creator emails.';

create table if not exists public.email_draft_log (
  id             uuid        not null default gen_random_uuid() primary key,
  created_by     uuid        references auth.users(id) on delete set null,
  template_id    uuid        references public.email_templates(id) on delete set null,
  kind           text        not null,
  person_type    text        not null check (person_type in ('actor', 'creator', 'talent')),
  person_id      uuid        not null,
  shoot_id       uuid        references public.shoots(id) on delete set null,
  to_email       text        not null,
  subject        text        not null,
  gmail_draft_id text        not null,
  gmail_thread_id text,
  created_at     timestamptz not null default now()
);
create index if not exists email_draft_log_person_idx on public.email_draft_log (person_type, person_id, created_at desc);
create index if not exists email_draft_log_shoot_idx on public.email_draft_log (shoot_id) where shoot_id is not null;
comment on table public.email_draft_log is 'US-054: every draft Verdanote made. A draft is not a sent email; there is no sent state.';

create table if not exists public.actor_availability_asks (
  id             uuid        not null default gen_random_uuid() primary key,
  actor_id       uuid        not null references public.actors(id) on delete cascade,
  shoot_id       uuid        references public.shoots(id) on delete set null,
  client_slug    text,
  tentative_date date,
  draft_log_id   uuid        references public.email_draft_log(id) on delete set null,
  asked_by       uuid        references auth.users(id) on delete set null,
  asked_at       timestamptz not null default now()
);
create index if not exists actor_availability_asks_actor_idx on public.actor_availability_asks (actor_id, asked_at desc);
create index if not exists actor_availability_asks_shoot_idx on public.actor_availability_asks (shoot_id) where shoot_id is not null;
comment on table public.actor_availability_asks is 'US-054: "availability asked" for an actor on a shoot (or a tentative date). Logged when the draft is made, not when anyone sends it.';

-- Row rules.
alter table public.gmail_connections enable row level security;
revoke all on table public.gmail_connections from public, anon, authenticated;
grant all on table public.gmail_connections to service_role;

do $$
declare t text;
begin
  foreach t in array array['email_templates', 'email_draft_log', 'actor_availability_asks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))$p$,
      t || '_staff_select', t);
  end loop;
end;
$$;

-- Staff edit templates directly.
grant insert, update, delete on table public.email_templates to authenticated;
drop policy if exists email_templates_staff_write on public.email_templates;
create policy email_templates_staff_write on public.email_templates for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- Starting templates. Chloe edits the wording in the app.
insert into public.email_templates (kind, name, subject, body) values
  ('availability', 'Availability check',
   'Availability for a {{client}} shoot on {{tentative_date}}',
   E'Hi {{first_name}},\n\nWe have a {{client}} shoot coming up around {{tentative_date}} and think you would be a great fit. Are you available? The call window would be {{call_window}}.\n\n{{filters}}\n\nLet me know either way and I will send details.\n\nThanks,\n{{sender_name}}'),
  ('talent_call_sheet', 'Talent call sheet',
   'You are booked: {{client}} shoot on {{shoot_date}}',
   E'Hi {{first_name}},\n\nYou are confirmed for the {{client}} shoot on {{shoot_date}}. Your call time, location, parking and wardrobe are on your page:\n\n{{talent_link}}\n\nIt stays up to date if anything changes.\n\nThanks,\n{{sender_name}}')
on conflict do nothing;
