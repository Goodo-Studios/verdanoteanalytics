-- Crew applications: add the gear and previous experience fields Chloe asked for (both optional).
--   gear             Any gear the applicant owns (camera bodies, lenses, lights, audio, grip).
--   experience       Previous experience / résumé as text.
--   experience_link  One link to a portfolio, résumé, IMDb page or reel. Only http(s) links are
--                    stored, so the staff list can show it as a link without a javascript: or
--                    data: URL getting in.
-- Same submit function as 20261217040001 apart from the three new fields. Access is unchanged:
-- the table stays staff read only and the function stays service only.
-- Tests: supabase/tests/crew_applications_test.sql.

alter table public.crew_applications
  add column gear text,
  add column experience text,
  add column experience_link text;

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
  v_link text;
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
  if v_name is null then return 'invalid:name'; end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' then return 'invalid:email'; end if;
  if v_phone is null or length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then return 'invalid:phone'; end if;
  if v_city is null then return 'invalid:city'; end if;
  if array_length(v_positions, 1) is null then return 'invalid:positions'; end if;
  if v_rates is null then return 'invalid:rates'; end if;
  if v_link is not null and (length(v_link) > 500 or v_link !~* '^https?://[^[:space:]]+\.[^[:space:]]+$') then
    return 'invalid:experience_link';
  end if;

  -- Mark the draft used first: a second submit with the same draft writes nothing.
  update public.public_application_drafts set submitted_at = now() where id = d.id;
  insert into public.crew_applications (id, name, email, phone, city, positions, rates, notes,
                                        gear, experience, experience_link, submitter_ip_hash)
  values (d.id, v_name, v_email, v_phone, v_city, v_positions, v_rates,
          public.public_application_text(p_payload ->> 'notes', 2000),
          public.public_application_text(p_payload ->> 'gear', 2000),
          public.public_application_text(p_payload ->> 'experience', 4000),
          v_link, p_ip_hash);
  return 'ok';
end;
$$;
revoke all on function public.public_crew_application_submit(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.public_crew_application_submit(uuid, text, jsonb) to service_role;
