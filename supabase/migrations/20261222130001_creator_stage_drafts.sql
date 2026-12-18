-- US-052: creator stage changes create the next Gmail draft.
--
-- When a Tracking row reaches a stage, the gmail-drafts function (US-054) makes the next email as
-- a Gmail draft in the signed-in staff member's own account, for them to review and send. Nothing
-- sends automatically and nothing here can send.
--
-- Stages (stage_key):
--   approved         the row exists (a creator was client approved): "you're approved" + SignWell link
--   product_request  contract stage is Contracted and the creator has a product: draft to the client
--   ready            the asset's ClickUp status is "ready for creator": brief link, Rolka link, disclosures
--   tracking         a product tracking number was added: tracking, ETA and footage due
--   footage_3d / footage_1d / footage_today
--                    footage due in 3 days, in 1 day, today, and the reminder box is not already ticked
--
-- creator_draft_events is the log on the tracking row: one row per row and stage, "drafted" (a draft
-- was made, linked to email_draft_log) or "skipped" (history from before this went live, or an older
-- reminder passed over). Only the function writes it; staff read it.
--
-- creator_stages_reached(today) and creator_draft_context(ids) are for the function only (service
-- role). The function drops the stages already logged, so a stage is drafted once.
--
-- Also here: Contracted flags a new creator "Need to send to Gusto" (a trigger, no email), the
-- creator email templates (staff edit the wording in the app), and the client contact for product
-- requests (clients is a copied table, so the email lives in its own small table).
--
-- Additive. No explicit transaction: the Verdanote migration runner handles that.

-- ---------------------------------------------------------------- templates
alter table public.email_templates add column if not exists stage_key text
  check (stage_key is null or stage_key in ('approved', 'product_request', 'ready', 'tracking', 'footage_3d', 'footage_1d', 'footage_today'));
create unique index if not exists email_templates_stage_key_idx on public.email_templates (stage_key) where stage_key is not null;

insert into public.email_templates (kind, stage_key, name, subject, body) values
  ('creator_outreach', 'approved', 'Creator: approved',
   'You are approved for {{client}}',
   E'Hi {{first_name}},\n\nGreat news: {{client}} approved you. Next step is the contract. Please sign it here:\n\n{{contract_link}}\n\nOnce it is signed I will send the product and the brief.\n\nThanks,\n{{sender_name}}'),
  ('creator_outreach', 'product_request', 'Creator: product request to client',
   'Product for {{client}} creator {{creator_name}}',
   E'Hi {{client_contact_name}},\n\n{{creator_name}} is contracted for {{client}}. Could you ship them {{product}}?\n\nShip to:\n{{shipping_address}}\n\nPlease send me the tracking number when it goes out.\n\nThanks,\n{{sender_name}}'),
  ('creator_outreach', 'ready', 'Creator: brief and upload link',
   'Your {{client}} brief and upload link',
   E'Hi {{first_name}},\n\nYour brief for {{asset_name}} is ready. No login needed:\n\n{{brief_link}}\n\nUpload your footage here when you are done:\n\n{{upload_link}}\n\nBefore you shoot, please tell me:\n{{disclosure_questions}}\n\nThanks,\n{{sender_name}}'),
  ('creator_outreach', 'tracking', 'Creator: tracking added',
   'Your {{client}} product is on its way',
   E'Hi {{first_name}},\n\nYour product shipped. Tracking: {{tracking}}. It should arrive around {{eta}}.\n\nYour footage is due {{footage_due}}.\n\nThanks,\n{{sender_name}}'),
  ('creator_outreach', 'footage_3d', 'Creator: footage due in 3 days',
   'Footage due {{footage_due}} for {{client}}',
   E'Hi {{first_name}},\n\nA quick reminder that your {{client}} footage is due {{footage_due}}, three days from now. Upload it here:\n\n{{upload_link}}\n\nTell me if anything is in the way.\n\nThanks,\n{{sender_name}}'),
  ('creator_outreach', 'footage_1d', 'Creator: footage due tomorrow',
   'Footage due tomorrow for {{client}}',
   E'Hi {{first_name}},\n\nYour {{client}} footage is due tomorrow, {{footage_due}}. Upload it here:\n\n{{upload_link}}\n\nThanks,\n{{sender_name}}'),
  ('creator_outreach', 'footage_today', 'Creator: footage due today',
   'Footage due today for {{client}}',
   E'Hi {{first_name}},\n\nYour {{client}} footage is due today. Upload it here:\n\n{{upload_link}}\n\nIf you need more time, tell me now.\n\nThanks,\n{{sender_name}}')
on conflict do nothing;

-- ---------------------------------------------------------------- client contact for product requests
create table if not exists public.creator_client_contacts (
  client_slug   text        primary key references public.clients(slug) on update cascade on delete cascade,
  contact_name  text        check (contact_name is null or char_length(contact_name) <= 200),
  contact_email text        check (contact_email is null or (char_length(contact_email) <= 320 and contact_email ~ '^[^[:space:]@,;<>]+@[^[:space:]@,;<>]+\.[^[:space:]@,;<>]+$')),
  updated_at    timestamptz not null default now()
);
comment on table public.creator_client_contacts is 'US-052: who at the client gets the product request draft. Staff only. clients is a copied table, so this lives apart.';

alter table public.creator_client_contacts enable row level security;
revoke all on table public.creator_client_contacts from public, anon, authenticated;
grant all on table public.creator_client_contacts to service_role;
grant select, insert, update, delete on table public.creator_client_contacts to authenticated;
drop policy if exists creator_client_contacts_staff_all on public.creator_client_contacts;
create policy creator_client_contacts_staff_all on public.creator_client_contacts for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- ---------------------------------------------------------------- the log on the tracking row
create table if not exists public.creator_draft_events (
  id           uuid        not null default gen_random_uuid() primary key,
  production_id uuid       not null references public.creator_productions(id) on delete cascade,
  stage_key    text        not null check (stage_key in ('approved', 'product_request', 'ready', 'tracking', 'footage_3d', 'footage_1d', 'footage_today')),
  status       text        not null check (status in ('drafted', 'skipped')),
  draft_log_id uuid        references public.email_draft_log(id) on delete set null,
  note         text        check (note is null or char_length(note) <= 300),
  created_at   timestamptz not null default now(),
  unique (production_id, stage_key)
);
comment on table public.creator_draft_events is 'US-052: the draft log on a tracking row. drafted = a Gmail draft was made (never sent by Verdanote); skipped = history before go-live or an older reminder passed over.';

alter table public.creator_draft_events enable row level security;
revoke all on table public.creator_draft_events from public, anon, authenticated;
grant all on table public.creator_draft_events to service_role;
grant select on table public.creator_draft_events to authenticated;
drop policy if exists creator_draft_events_staff_select on public.creator_draft_events;
create policy creator_draft_events_staff_select on public.creator_draft_events for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- ---------------------------------------------------------------- Contracted flags a new creator for Gusto
-- A new creator is one with no other tracking row that has a Gusto status. Only fills a blank.
create or replace function public.creator_productions_flag_gusto()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.contract_stage = 'Contracted'
     and (tg_op = 'INSERT' or old.contract_stage is distinct from 'Contracted')
     and new.gusto_status is null
     and not exists (
       select 1 from public.creator_productions o
        where o.id <> new.id and o.gusto_status is not null
          and ((new.creator_id is not null and o.creator_id = new.creator_id)
            or (nullif(btrim(new.creator_email), '') is not null and lower(btrim(o.creator_email)) = lower(btrim(new.creator_email))))
     ) then
    new.gusto_status := 'Need to send to Gusto';
  end if;
  return new;
end;
$$;
revoke all on function public.creator_productions_flag_gusto() from public, anon, authenticated;

drop trigger if exists creator_productions_flag_gusto on public.creator_productions;
create trigger creator_productions_flag_gusto before insert or update of contract_stage on public.creator_productions
  for each row execute function public.creator_productions_flag_gusto();

-- ---------------------------------------------------------------- stages reached (function only)
create or replace function public.creator_stages_reached(p_today date)
returns table (production_id uuid, stage_key text)
language sql
stable
security definer
set search_path = public
as $$
  with r as (select * from public.creator_productions cp where not cp.completed),
  e as (select * from r where nullif(btrim(r.creator_email), '') is not null)
  select e.id, 'approved'::text from e
  union all
  select r.id, 'product_request'::text from r
   where r.contract_stage = 'Contracted' and nullif(btrim(r.product), '') is not null
  union all
  select e.id, 'ready'::text from e
   where e.clickup_task_id is not null
     and exists (select 1 from public.os_tasks o where o.clickup_task_id = e.clickup_task_id and lower(btrim(o.status)) = 'ready for creator')
  union all
  select e.id, 'tracking'::text from e where nullif(btrim(e.product_tracking), '') is not null
  union all
  select e.id, 'footage_3d'::text from e
   where e.footage_due is not null and e.footage_received is null and p_today >= e.footage_due - 3 and e.reminder_3d is not true
  union all
  select e.id, 'footage_1d'::text from e
   where e.footage_due is not null and e.footage_received is null and p_today >= e.footage_due - 1 and e.reminder_1d is not true
  union all
  select e.id, 'footage_today'::text from e
   where e.footage_due is not null and e.footage_received is null and p_today >= e.footage_due and e.reminder_today is not true;
$$;
revoke all on function public.creator_stages_reached(date) from public, anon, authenticated;
grant execute on function public.creator_stages_reached(date) to service_role;

-- ---------------------------------------------------------------- merge data (function only)
create or replace function public.creator_draft_context(p_ids uuid[])
returns table (
  production_id uuid, client_slug text, client_name text, month text, asset_name text,
  creator_name text, creator_email text, shipping_address text, contract_link text, product text,
  product_tracking text, product_eta date, footage_due date, brief_token text, upload_link text,
  contact_name text, contact_email text,
  kids_on_camera boolean, alcohol boolean, other_disclosures text, needs_answered boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.client_slug, c.name, r.month, r.asset_name,
         r.creator_name, r.creator_email, r.shipping_address, r.contract_link, r.product,
         r.product_tracking, r.product_eta, r.footage_due,
         (select l.token from public.asset_brief_links l where l.creator_production_id = r.id and not l.revoked limit 1),
         coalesce(nullif(btrim(r.upload_link), ''), (select u.upload_link from public.asset_upload_links u where u.clickup_task_id = r.clickup_task_id)),
         k.contact_name, k.contact_email,
         n.kids_on_camera, n.alcohol, n.other_disclosures, (n.answered_at is not null)
    from public.creator_productions r
    left join public.clients c on c.slug = r.client_slug
    left join public.creator_client_contacts k on k.client_slug = r.client_slug
    left join public.creator_needs n on n.client_slug = r.client_slug and n.month = r.month
   where r.id = any (p_ids);
$$;
revoke all on function public.creator_draft_context(uuid[]) from public, anon, authenticated;
grant execute on function public.creator_draft_context(uuid[]) to service_role;

-- ---------------------------------------------------------------- history before go-live
-- Stages already reached are marked skipped so only stages reached from now on make drafts.
-- Reminders follow the due dates, so they are not seeded.
insert into public.creator_draft_events (production_id, stage_key, status, note)
select s.production_id, s.stage_key, 'skipped', 'before drafts went live'
  from public.creator_stages_reached((now() at time zone 'America/Los_Angeles')::date) s
 where s.stage_key in ('approved', 'product_request', 'ready', 'tracking')
on conflict (production_id, stage_key) do nothing;
