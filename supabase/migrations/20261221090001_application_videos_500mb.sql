-- Public creator and actor application videos: up to 500 MB each instead of 250 MB (PRD US-032,
-- Matthew's call on 2026-12-12 so a long phone video can go up in one piece).
--
--   creator-application-videos, actor-application-videos   bucket limit 524288000 (500 MB).
--   public_application_reserve_file                        same as 20261208100003 except the caps:
--       one video        500 MB (was 250 MB)
--       one draft        4000 MB in total, room for eight 500 MB videos (was 1 GiB)
--       one address      12000 MB in any 24 hours, three full drafts (was 3 GiB)
--
-- The project-wide storage upload limit was raised to 500 MB at the same time (Management API,
-- not a migration). Headshot, resume and every other bucket keep their limits. No column or
-- constraint changes. Tests: supabase/tests/public_applications_test.sql and
-- supabase/tests/public_application_cleanup_test.sql.

update storage.buckets
   set file_size_limit = 524288000
 where id in ('creator-application-videos', 'actor-application-videos');

-- Reserves one file slot on a draft and says which bucket it goes in. Status: ok, not_found,
-- expired, used, too_many, too_large (a file, or the draft's total bytes), quota (this address's
-- bytes in 24 hours), bad_type.
create or replace function public.public_application_reserve_file(
  p_draft_id uuid,
  p_kind text,
  p_file_kind text,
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
  v_bucket text;
  v_max bigint;
  v_ok_mime text[];
  v_draft_cap constant bigint := 4194304000;
  v_address_cap constant bigint := 12582912000;
begin
  select * into d from public.public_application_drafts where id = p_draft_id and kind = p_kind for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if d.submitted_at is not null then
    return jsonb_build_object('status', 'used');
  end if;
  if now() > d.expires_at then
    return jsonb_build_object('status', 'expired');
  end if;
  if p_size is null or p_size < 1 then
    return jsonb_build_object('status', 'too_large');
  end if;
  if p_file_kind = 'headshot' then
    v_bucket := case p_kind when 'creator' then 'creator-application-headshots' else 'actor-application-headshots' end;
    v_max := 5242880;
    v_ok_mime := array['image/jpeg', 'image/png', 'image/webp'];
    if d.headshots >= 9 then return jsonb_build_object('status', 'too_many'); end if;
  elsif p_file_kind = 'video' then
    v_bucket := case p_kind when 'creator' then 'creator-application-videos' else 'actor-application-videos' end;
    v_max := 524288000;
    v_ok_mime := array['video/mp4', 'video/quicktime', 'video/webm'];
    if d.videos >= 8 then return jsonb_build_object('status', 'too_many'); end if;
  else
    return jsonb_build_object('status', 'bad_type');
  end if;
  if p_mime is null or not (p_mime = any (v_ok_mime)) then
    return jsonb_build_object('status', 'bad_type');
  end if;
  if p_size > v_max then
    return jsonb_build_object('status', 'too_large');
  end if;
  if d.reserved_bytes + p_size > v_draft_cap then
    return jsonb_build_object('status', 'too_large');
  end if;
  -- One address at a time, so two drafts from the same address cannot both pass the check.
  perform pg_advisory_xact_lock(hashtext('public_application_bytes'), hashtext(d.ip_hash));
  if (select coalesce(sum(x.reserved_bytes), 0)
        from public.public_application_drafts x
       where x.ip_hash = d.ip_hash and x.created_at > now() - interval '24 hours') + p_size > v_address_cap then
    return jsonb_build_object('status', 'quota');
  end if;
  update public.public_application_drafts
     set headshots = headshots + (case when p_file_kind = 'headshot' then 1 else 0 end),
         videos = videos + (case when p_file_kind = 'video' then 1 else 0 end),
         reserved_bytes = reserved_bytes + p_size
   where id = d.id;
  return jsonb_build_object('status', 'ok', 'bucket', v_bucket);
end;
$$;
revoke all on function public.public_application_reserve_file(uuid, text, text, bigint, text) from public, anon, authenticated;
grant execute on function public.public_application_reserve_file(uuid, text, text, bigint, text) to service_role;
