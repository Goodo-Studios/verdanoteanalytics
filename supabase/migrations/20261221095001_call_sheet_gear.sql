-- US-016: Ricky's gear checklist per call sheet, drafted from the shot list by the
-- generate-gear-list edge function (Anthropic, key server side) and owned by people.
--
-- call_sheet_gear: item, quantity, a short category and a "packed" check. Rows the model drafts
-- (origin 'ai') arrive unpacked; a person's change marks a drafted row edited. Staff (Ricky and
-- every builder or employee) read, add, edit, pack and delete rows under the staff row rules.
-- call_sheet_gear_reviews: one row when someone marks the list reviewed ("Reviewed by Ricky").
-- Regenerating asks before replacing a reviewed or edited list (the edge function answers 409).
--
-- Battery count comes from the day's length (schedule blocks), computed in the edge function, not
-- guessed by the model.
--
-- A daily job (production only; staging-lockdown removes cron jobs) calls the function with
-- {"auto": true} at 14:00 UTC. It drafts a list for each live call sheet whose shoot is two days
-- out, has shots and has no gear rows yet. It never replaces an existing list.
-- Rollback: select cron.unschedule('generate-gear-lists-daily');
--
-- public_call_sheet_gear gives the shared call sheet the list read only (service role, through
-- the public-link function), with the reviewer's name.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create table if not exists public.call_sheet_gear (
  id            uuid        not null default gen_random_uuid() primary key,
  call_sheet_id uuid        not null references public.call_sheets(id) on delete cascade,
  item          text        not null check (char_length(btrim(item)) between 1 and 300),
  quantity      integer     not null default 1 check (quantity between 1 and 999),
  category      text        check (category is null or char_length(category) <= 60),
  packed        boolean     not null default false,
  origin        text        not null default 'staff' check (origin in ('ai', 'staff')),
  edited        boolean     not null default false,
  position      integer     not null default 0 check (position >= 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid        default auth.uid() references auth.users(id) on delete set null
);
create index if not exists call_sheet_gear_sheet_idx on public.call_sheet_gear (call_sheet_id, position);
comment on table public.call_sheet_gear is
  'US-016: gear checklist of a call sheet. Drafted from the shot list by generate-gear-list (origin ai), owned by staff; packed is set by people only.';

create table if not exists public.call_sheet_gear_reviews (
  call_sheet_id uuid        not null primary key references public.call_sheets(id) on delete cascade,
  reviewed_by   uuid        default auth.uid() references auth.users(id) on delete set null,
  reviewed_at   timestamptz not null default now()
);
comment on table public.call_sheet_gear_reviews is 'US-016: the gear list was reviewed (by Ricky). Deleted when the list is regenerated.';

create or replace function public.call_sheet_gear_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' and new.origin = 'ai' and new.packed then
    raise exception 'A drafted gear item arrives unpacked; a person packs it.' using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' then
    if new.origin is distinct from old.origin then
      raise exception 'A gear item''s origin cannot change.' using errcode = '22023';
    end if;
    if old.origin = 'ai' and (new.item is distinct from old.item or new.quantity is distinct from old.quantity
        or new.category is distinct from old.category) then
      new.edited := true;
    end if;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
revoke all on function public.call_sheet_gear_stamp() from public, anon, authenticated;
drop trigger if exists call_sheet_gear_stamp on public.call_sheet_gear;
create trigger call_sheet_gear_stamp before insert or update on public.call_sheet_gear
  for each row execute function public.call_sheet_gear_stamp();

-- A review always records the person who marked it.
create or replace function public.call_sheet_gear_reviews_stamp()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.reviewed_by := auth.uid();
  new.reviewed_at := now();
  return new;
end;
$$;
revoke all on function public.call_sheet_gear_reviews_stamp() from public, anon, authenticated;
drop trigger if exists call_sheet_gear_reviews_stamp on public.call_sheet_gear_reviews;
create trigger call_sheet_gear_reviews_stamp before insert or update on public.call_sheet_gear_reviews
  for each row execute function public.call_sheet_gear_reviews_stamp();

do $$
declare t text;
begin
  foreach t in array array['call_sheet_gear', 'call_sheet_gear_reviews'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_all', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
      with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))$p$,
      t || '_staff_all', t);
  end loop;
end;
$$;

-- The shared call sheet's read-only gear list. Service role only (the public-link function).
create or replace function public.public_call_sheet_gear(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.public_link_registry%rowtype;
  cs public.call_sheets%rowtype;
  v_reviewer text;
  v_reviewed_at timestamptz;
begin
  if p_token_hash is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into r from public.public_link_registry where link_type = 'call_sheet' and token_hash = p_token_hash;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select * into cs from public.call_sheets where id = r.link_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if cs.revoked then
    return jsonb_build_object('status', 'revoked');
  end if;
  select split_part(coalesce(u.name, ''), ' ', 1), g.reviewed_at into v_reviewer, v_reviewed_at
    from public.call_sheet_gear_reviews g left join public.app_users u on u.auth_user_id = g.reviewed_by
   where g.call_sheet_id = cs.id;
  return jsonb_build_object(
    'status', 'ok',
    'gear', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'item', x.item, 'quantity', x.quantity, 'category', x.category, 'packed', x.packed)
        order by x.position, x.created_at, x.id)
      from public.call_sheet_gear x where x.call_sheet_id = cs.id
    ), '[]'::jsonb),
    'reviewed', v_reviewed_at is not null,
    'reviewed_by', nullif(v_reviewer, '')
  );
end;
$$;
revoke all on function public.public_call_sheet_gear(text) from public, anon, authenticated;
grant execute on function public.public_call_sheet_gear(text) to service_role;

-- The daily draft two days before each shoot (production only).
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
declare
  j record;
begin
  for j in select jobid from cron.job where jobname = 'generate-gear-lists-daily' loop
    perform cron.unschedule(j.jobid);
  end loop;
end;
$$;

select cron.schedule(
  'generate-gear-lists-daily',
  '0 14 * * *',
  $$
    select net.http_post(
      url     := public.edge_function_url('generate-gear-list'),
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
      body    := '{"auto":true}'::jsonb,
      timeout_milliseconds := 55000
    )
  $$
);

-- Verify after applying:
--   select jobname, schedule, active from cron.job where jobname = 'generate-gear-lists-daily';
