-- Crew applications: a public form freelance crew fill in (name, email, phone, city, positions,
-- rates), and a staff list of what came in under Production > Crew applications.
--
-- The form is the same kind of public form as the creator and actor forms (20261118080001), so it
-- uses the same protection: the public-apply edge function starts a draft (kind 'crew'), and the
-- submit needs that draft id, which expires after two hours and works once. Limits per address,
-- the hidden field and the three second minimum fill time all apply. Crew forms have no files, so
-- a crew draft never reserves a file slot (public-apply refuses upload_url for crew before any
-- database call) and the cleanup function marks an abandoned crew draft cleaned without touching
-- storage.
--
-- crew_applications is staff read only. The browser never writes it: anon and authenticated get
-- no insert, update or delete, and the only writer is the service-only function below. Applicants
-- cannot read anything back, including their own row. A repeat application from the same email is
-- stored as a new row (people update their rates), so the form says the same thing every time and
-- cannot be used to find out who has applied. Nothing is emailed.
-- Tests: supabase/tests/crew_applications_test.sql.

create table public.crew_applications (
  id uuid primary key,
  name text not null,
  email text not null,
  phone text not null,
  city text not null,
  positions text[] not null default '{}'::text[],
  rates text not null,
  notes text,
  submitter_ip_hash text,
  submitted_at timestamptz not null default now()
);
create index crew_applications_submitted_idx on public.crew_applications (submitted_at desc);
alter table public.crew_applications enable row level security;
revoke all on table public.crew_applications from public, anon, authenticated;
grant select on table public.crew_applications to authenticated;
create policy "Staff read crew_applications" on public.crew_applications
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- Drafts may now be crew drafts.
alter table public.public_application_drafts drop constraint if exists public_application_drafts_kind_check;
alter table public.public_application_drafts
  add constraint public_application_drafts_kind_check check (kind in ('creator', 'actor', 'crew'));

-- Starts a draft. Same as 20261208100003 except that 'crew' is a known kind.
create or replace function public.public_application_begin(p_kind text, p_ip_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_kind not in ('creator', 'actor', 'crew') or p_ip_hash is null or length(p_ip_hash) > 128 then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtext('public_application_drafts'), hashtext(p_ip_hash));
  if (select count(*) from public.public_application_drafts where ip_hash = p_ip_hash and created_at > now() - interval '1 hour') >= 10 then
    return null;
  end if;
  insert into public.public_application_drafts (kind, ip_hash) values (p_kind, p_ip_hash) returning id into v_id;
  delete from public.public_application_drafts
   where created_at < now() - interval '2 days'
     and (cleaned_at is not null or (submitted_at is not null and discarded_at is null));
  return v_id;
end;
$$;
revoke all on function public.public_application_begin(text, text) from public, anon, authenticated;
grant execute on function public.public_application_begin(text, text) to service_role;

-- Final submit of a crew application. Returns ok, not_found, expired, used, too_fast, too_many
-- (this address) or invalid:<field>.
create or replace function public.public_crew_application_submit(
  p_draft_id uuid,
  p_ip_hash text,
  p_payload jsonb
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.public_application_drafts%rowtype;
  v_name text;
  v_email text;
  v_phone text;
  v_city text;
  v_rates text;
  v_positions text[];
begin
  select * into d from public.public_application_drafts where id = p_draft_id and kind = 'crew' for update;
  if not found then return 'not_found'; end if;
  if d.submitted_at is not null then return 'used'; end if;
  if now() > d.expires_at then return 'expired'; end if;
  -- Nobody fills in the form in under three seconds from opening it.
  if now() - d.created_at < interval '3 seconds' then return 'too_fast'; end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then return 'invalid:payload'; end if;

  perform pg_advisory_xact_lock(hashtext('public_application_submit'), hashtext(p_ip_hash));
  if (select count(*) from public.public_application_drafts where ip_hash = p_ip_hash and submitted_at > now() - interval '1 hour') >= 3 then
    return 'too_many';
  end if;

  v_name := public.public_application_text(p_payload ->> 'name', 200);
  v_email := lower(public.public_application_text(p_payload ->> 'email', 254));
  v_phone := public.public_application_text(p_payload ->> 'phone', 40);
  v_city := public.public_application_text(p_payload ->> 'city', 200);
  v_rates := public.public_application_text(p_payload ->> 'rates', 1000);
  v_positions := case when jsonb_typeof(p_payload -> 'positions') = 'array'
                      then array(select distinct left(btrim(regexp_replace(value, '[[:cntrl:]]+', ' ', 'g')), 60)
                                   from jsonb_array_elements_text(p_payload -> 'positions') as t(value)
                                  where btrim(value) <> '' limit 20)
                      else '{}'::text[] end;
  if v_name is null then return 'invalid:name'; end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then return 'invalid:email'; end if;
  if v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then return 'invalid:phone'; end if;
  if v_city is null then return 'invalid:city'; end if;
  if array_length(v_positions, 1) is null then return 'invalid:positions'; end if;
  if v_rates is null then return 'invalid:rates'; end if;

  -- Mark the draft used first: a second submit with the same draft writes nothing.
  update public.public_application_drafts set submitted_at = now() where id = d.id;
  insert into public.crew_applications (id, name, email, phone, city, positions, rates, notes, submitter_ip_hash)
  values (d.id, v_name, v_email, v_phone, v_city, v_positions, v_rates,
          public.public_application_text(p_payload ->> 'notes', 2000), p_ip_hash);
  return 'ok';
end;
$$;
revoke all on function public.public_crew_application_submit(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.public_crew_application_submit(uuid, text, jsonb) to service_role;
