-- US-048: the monthly creator-needs request.
--
-- On the third Monday of each month Ellie asks strategists what creators they need next month.
-- Each client gets one permanent no-login form link (links never expire). The strategist answers
-- how many creators, what type, must-haves and the disclosure questions (kids on camera,
-- alcohol and similar). Answers are saved per client and month and show on the Creators page.
-- The monthly Slack post itself goes through Zapier, not cron.
--
-- 1. creator_needs_links: one secret per client; creator_needs_link() makes it on first use.
-- 2. creator_needs: one row per client and month (answering again updates it).
-- 3. public_creator_needs_get / public_creator_needs_set: called only by the public-link edge
--    function (service role). The page sees the client name, the month and its own saved answers.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table public.creator_needs_links (
  client_slug text primary key references public.clients(slug) on update cascade on delete cascade,
  token text not null unique,
  token_hash text not null unique,
  created_at timestamptz not null default now()
);
alter table public.creator_needs_links enable row level security;
revoke all on table public.creator_needs_links from public, anon, authenticated;
grant select on table public.creator_needs_links to authenticated;
create policy "Staff read creator_needs_links" on public.creator_needs_links
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

create table public.creator_needs (
  id uuid primary key default gen_random_uuid(),
  client_slug text not null references public.clients(slug) on update cascade on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  creators_count integer not null check (creators_count between 0 and 50),
  creator_type text check (creator_type is null or char_length(creator_type) <= 300),
  must_haves text check (must_haves is null or char_length(must_haves) <= 2000),
  kids_on_camera boolean not null default false,
  alcohol boolean not null default false,
  other_disclosures text check (other_disclosures is null or char_length(other_disclosures) <= 1000),
  answered_by text check (answered_by is null or char_length(answered_by) <= 40),
  answered_at timestamptz not null default now(),
  unique (client_slug, month)
);
alter table public.creator_needs enable row level security;
revoke all on table public.creator_needs from public, anon, authenticated;
grant select on table public.creator_needs to authenticated;
create policy "Staff read creator_needs" on public.creator_needs
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
         or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- ---------------------------------------------------------------- staff: ask for a client's link
create or replace function public.creator_needs_link(p_client_slug text, p_renew boolean default false)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if not (public.has_role(auth.uid(), 'builder'::public.app_role) or public.has_role(auth.uid(), 'employee'::public.app_role)) then
    raise exception 'Only staff can make a creator needs link.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.clients where slug = p_client_slug) then
    raise exception 'That client does not exist.' using errcode = 'P0002';
  end if;
  select token into v_token from public.creator_needs_links where client_slug = p_client_slug;
  if v_token is null or p_renew then
    v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    insert into public.creator_needs_links (client_slug, token, token_hash)
    values (p_client_slug, v_token, public.public_link_hash(v_token))
    on conflict (client_slug) do update set token = excluded.token, token_hash = excluded.token_hash;
  end if;
  return v_token;
end;
$$;
revoke all on function public.creator_needs_link(text, boolean) from public, anon;
grant execute on function public.creator_needs_link(text, boolean) to authenticated;

-- ---------------------------------------------------------------- public: read and save
create or replace function public.public_creator_needs_get(p_token_hash text, p_month text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.creator_needs_links%rowtype;
  n public.creator_needs%rowtype;
  v_name text;
begin
  if p_token_hash is null or p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into l from public.creator_needs_links where token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select name into v_name from public.clients where slug = l.client_slug;
  select * into n from public.creator_needs where client_slug = l.client_slug and month = p_month;
  return jsonb_build_object(
    'status', 'ok',
    'client_name', coalesce(v_name, ''),
    'month', p_month,
    'answered', found,
    'creators_count', n.creators_count,
    'creator_type', n.creator_type,
    'must_haves', n.must_haves,
    'kids_on_camera', coalesce(n.kids_on_camera, false),
    'alcohol', coalesce(n.alcohol, false),
    'other_disclosures', n.other_disclosures
  );
end;
$$;
revoke all on function public.public_creator_needs_get(text, text) from public, anon, authenticated;
grant execute on function public.public_creator_needs_get(text, text) to service_role;

create or replace function public.public_creator_needs_set(
  p_token_hash text, p_month text, p_creators_count integer, p_creator_type text, p_must_haves text,
  p_kids boolean, p_alcohol boolean, p_other text, p_answered_by text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.creator_needs_links%rowtype;
  v_by text;
begin
  if p_token_hash is null then
    return 'not_found';
  end if;
  select * into l from public.creator_needs_links where token_hash = p_token_hash;
  if not found then
    return 'not_found';
  end if;
  if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$'
     or p_creators_count is null or p_creators_count not between 0 and 50
     or char_length(coalesce(p_creator_type, '')) > 300
     or char_length(coalesce(p_must_haves, '')) > 2000
     or char_length(coalesce(p_other, '')) > 1000 then
    return 'invalid';
  end if;
  v_by := left(nullif(btrim(regexp_replace(
    regexp_replace(coalesce(p_answered_by, ''), '[[:cntrl:]]+', ' ', 'g'), '\s+', ' ', 'g')), ''), 40);
  insert into public.creator_needs (client_slug, month, creators_count, creator_type, must_haves, kids_on_camera, alcohol, other_disclosures, answered_by, answered_at)
  values (l.client_slug, p_month, p_creators_count, nullif(btrim(p_creator_type), ''), nullif(btrim(p_must_haves), ''),
          coalesce(p_kids, false), coalesce(p_alcohol, false), nullif(btrim(p_other), ''), v_by, now())
  on conflict (client_slug, month) do update set
    creators_count = excluded.creators_count, creator_type = excluded.creator_type, must_haves = excluded.must_haves,
    kids_on_camera = excluded.kids_on_camera, alcohol = excluded.alcohol, other_disclosures = excluded.other_disclosures,
    answered_by = excluded.answered_by, answered_at = now();
  return 'ok';
end;
$$;
revoke all on function public.public_creator_needs_set(text, text, integer, text, text, boolean, boolean, text, text) from public, anon, authenticated;
grant execute on function public.public_creator_needs_set(text, text, integer, text, text, boolean, boolean, text, text) to service_role;
