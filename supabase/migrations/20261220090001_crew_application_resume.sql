-- Crew applications: an optional resume file (PDF or Word, up to 10 MB). PRD US-027.
--
-- The file goes straight from the browser to a private bucket on a signed upload address that
-- public-apply makes inside applications/<draft id>/resume/, the same way the creator and actor
-- forms send their headshots and videos. Staff read it through a signed link on the Crew
-- applications page.
--
--   crew-application-resumes                  new private bucket, 10 MB, PDF and Word types only.
--                                             Staff (builder, employee) read; nobody else.
--   public_application_drafts.resumes         how many resume slots a draft reserved (cap 5, a
--                                             person may pick a different file a few times).
--   crew_applications.resume_path / _name     the stored file and the name the applicant gave it.
--   public_crew_application_reserve_resume    checks size and type and reserves a slot. Service only.
--   public_crew_application_submit            same as 20261217050001 plus resume_path and resume_name.
--   public_application_folder_in_use          also true for a crew application, so the cleanup job
--                                             never deletes a submitted applicant's resume.
--
-- Only new columns, a new bucket and replaced functions. No existing column or constraint changes.
-- Tests: supabase/tests/crew_applications_test.sql.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('crew-application-resumes', 'crew-application-resumes', false, 10485760,
        array['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do nothing;

drop policy if exists "Dashboard staff read crew-application-resumes" on storage.objects;
create policy "Dashboard staff read crew-application-resumes" on storage.objects
  for select to authenticated
  using (bucket_id = 'crew-application-resumes' and (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)));

alter table public.public_application_drafts
  add column if not exists resumes integer not null default 0;

alter table public.crew_applications
  add column if not exists resume_path text,
  add column if not exists resume_name text;

-- Reserves one resume slot on a crew draft. Status: ok (with bucket), not_found, expired, used,
-- too_many, too_large, quota (this address's bytes in 24 hours), bad_type.
create or replace function public.public_crew_application_reserve_resume(
  p_draft_id uuid,
  p_size bigint,
  p_mime text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.public_application_drafts%rowtype;
  v_address_cap constant bigint := 3221225472;
begin
  select * into d from public.public_application_drafts where id = p_draft_id and kind = 'crew' for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if d.submitted_at is not null then return jsonb_build_object('status', 'used'); end if;
  if now() > d.expires_at then return jsonb_build_object('status', 'expired'); end if;
  if p_mime is null or p_mime not in ('application/pdf', 'application/msword',
                                      'application/vnd.openxmlformats-officedocument.wordprocessingml.document') then
    return jsonb_build_object('status', 'bad_type');
  end if;
  if p_size is null or p_size < 1 or p_size > 10485760 then return jsonb_build_object('status', 'too_large'); end if;
  if d.resumes >= 5 then return jsonb_build_object('status', 'too_many'); end if;
  perform pg_advisory_xact_lock(hashtext('public_application_bytes'), hashtext(d.ip_hash));
  if (select coalesce(sum(x.reserved_bytes), 0)
        from public.public_application_drafts x
       where x.ip_hash = d.ip_hash and x.created_at > now() - interval '24 hours') + p_size > v_address_cap then
    return jsonb_build_object('status', 'quota');
  end if;
  update public.public_application_drafts
     set resumes = resumes + 1, reserved_bytes = reserved_bytes + p_size
   where id = d.id;
  return jsonb_build_object('status', 'ok', 'bucket', 'crew-application-resumes');
end;
$$;
revoke all on function public.public_crew_application_reserve_resume(uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.public_crew_application_reserve_resume(uuid, bigint, text) to service_role;

-- Final submit of a crew application. Returns ok, not_found, expired, used, too_fast, too_many
-- (this address) or invalid:<field>. A resume_path must sit in this draft's own resume folder.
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
  v_link text;
  v_resume text;
  v_shape text := '[a-zA-Z0-9]([a-zA-Z0-9._-]*[a-zA-Z0-9])?';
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
  v_link := btrim(p_payload ->> 'experience_link');
  if v_link = '' then v_link := null; end if;
  v_resume := public.public_application_text(p_payload ->> 'resume_path', 300);
  if v_name is null then return 'invalid:name'; end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then return 'invalid:email'; end if;
  if v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then return 'invalid:phone'; end if;
  if v_city is null then return 'invalid:city'; end if;
  if array_length(v_positions, 1) is null then return 'invalid:positions'; end if;
  if v_rates is null then return 'invalid:rates'; end if;
  if v_link is not null and (length(v_link) > 500 or v_link !~* '^https?://[^[:space:]]+\.[^[:space:]]+$') then
    return 'invalid:experience_link';
  end if;
  if v_resume is not null and v_resume !~ ('^applications/' || d.id::text || '/resume/' || v_shape || '$') then
    return 'invalid:resume';
  end if;

  -- Mark the draft used first: a second submit with the same draft writes nothing.
  update public.public_application_drafts set submitted_at = now() where id = d.id;
  insert into public.crew_applications (id, name, email, phone, city, positions, rates, notes,
                                        gear, experience, experience_link, resume_path, resume_name,
                                        submitter_ip_hash)
  values (d.id, v_name, v_email, v_phone, v_city, v_positions, v_rates,
          public.public_application_text(p_payload ->> 'notes', 2000),
          public.public_application_text(p_payload ->> 'gear', 2000),
          public.public_application_text(p_payload ->> 'experience', 4000),
          v_link, v_resume,
          case when v_resume is not null then public.public_application_text(p_payload ->> 'resume_name', 200) end,
          p_ip_hash);
  return 'ok';
end;
$$;
revoke all on function public.public_crew_application_submit(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.public_crew_application_submit(uuid, text, jsonb) to service_role;

-- True when anything keeps the folder of draft p_id. Same as 20261208100003 plus crew applications.
create or replace function public.public_application_folder_in_use(p_id uuid)
returns boolean
language sql
stable
set search_path = public
as $$
  select exists (select 1 from public.creator_applications where id = p_id)
      or exists (select 1 from public.actor_applications where id = p_id)
      or exists (select 1 from public.crew_applications where id = p_id)
      or exists (select 1 from public.application_videos
                  where storage_path like 'applications/' || p_id::text || '/%'
                     or thumbnail_path like 'applications/' || p_id::text || '/%')
      or exists (select 1 from public.actor_application_videos
                  where storage_path like 'applications/' || p_id::text || '/%'
                     or thumbnail_path like 'applications/' || p_id::text || '/%')
      or exists (select 1 from public.creator_applications where headshot_path like 'applications/' || p_id::text || '/%')
      or exists (select 1 from public.actor_applications where headshot_path like 'applications/' || p_id::text || '/%');
$$;
revoke all on function public.public_application_folder_in_use(uuid) from public, anon, authenticated;
grant execute on function public.public_application_folder_in_use(uuid) to service_role;
