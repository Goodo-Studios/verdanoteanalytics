-- US-058: on-set check with the strategist.
-- Someone on set taps "Check with strategist" on a shot of the public call sheet, types a question and
-- can attach a photo. The shot-check function posts it to a Slack channel; the strategist's reply in
-- the Slack thread is saved against the shot and written to the call sheet notes, linked to the
-- shot's asset (US-020 style). A check nobody answered stays open and says so.
--
-- Everything the public page can reach goes through the service-only functions below, each scoped to
-- the call sheet behind the link token. Staff can read the table; nobody writes it directly.

create table if not exists public.shot_checks (
  -- Made on the phone before sending, so a retry on a weak signal cannot make two checks.
  id            uuid        not null primary key,
  call_sheet_id uuid        not null references public.call_sheets(id) on delete cascade,
  shot_id       uuid        not null references public.call_sheet_shots(id) on delete cascade,
  question      text        not null check (char_length(btrim(question)) between 1 and 500),
  photo_path    text        check (photo_path is null or char_length(photo_path) <= 300),
  slack_state   text        not null default 'pending'
                            check (slack_state in ('pending', 'posted', 'failed', 'not_configured')),
  slack_channel text        check (slack_channel is null or char_length(slack_channel) <= 64),
  slack_ts      text        check (slack_ts is null or char_length(slack_ts) <= 64),
  status        text        not null default 'open' check (status in ('open', 'answered')),
  reply         text        check (reply is null or char_length(reply) <= 2000),
  replied_at    timestamptz,
  polled_at     timestamptz,
  note_id       uuid,
  created_at    timestamptz not null default now()
);
create index if not exists shot_checks_sheet_idx on public.shot_checks (call_sheet_id, created_at desc);
create index if not exists shot_checks_shot_idx on public.shot_checks (shot_id);
comment on table public.shot_checks is 'US-058: questions asked from set about one shot, sent to Slack, with the strategist reply. Written only by the shot-check function.';

alter table public.shot_checks enable row level security;
revoke all on public.shot_checks from public, anon, authenticated;
grant select on public.shot_checks to authenticated;
drop policy if exists shot_checks_staff_read on public.shot_checks;
create policy shot_checks_staff_read on public.shot_checks for select to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role)) or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

-- The photos taken on set. Private: only a short-lived signed address leaves the server.
insert into storage.buckets (id, name, public)
values ('shot-checks', 'shot-checks', false)
on conflict (id) do nothing;

-- ---------------------------------------------------------------- start a check
-- Resolves the token, makes sure the shot is on this sheet, and records the check once. A repeat of
-- the same id answers 'exists' with what is already known, so a retry is safe.
create or replace function public.public_shot_check_begin(p_token_hash text, p_shot_id uuid, p_check_id uuid, p_question text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.public_link_registry%rowtype;
  cs public.call_sheets%rowtype;
  sh public.call_sheet_shots%rowtype;
  ex public.shot_checks%rowtype;
  v_asset text;
  v_client text;
  v_date date;
  v_q text := btrim(coalesce(p_question, ''));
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
  if p_shot_id is null or p_check_id is null or char_length(v_q) not between 1 and 500 then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into sh from public.call_sheet_shots where id = p_shot_id and call_sheet_id = cs.id;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  select a.asset_name into v_asset from public.shoot_assets a where a.id = sh.shoot_asset_id;
  select s.shoot_date, c.name into v_date, v_client
    from public.shoots s left join public.clients c on c.slug = s.client_slug where s.id = cs.shoot_id;

  select * into ex from public.shot_checks where id = p_check_id;
  if found then
    if ex.call_sheet_id <> cs.id or ex.shot_id <> sh.id then
      return jsonb_build_object('status', 'invalid');
    end if;
    return jsonb_build_object('status', 'exists', 'check_id', ex.id, 'slack_state', ex.slack_state,
      'photo_path', ex.photo_path, 'shot_text', sh.description, 'asset_name', v_asset, 'client_name', v_client, 'shoot_date', v_date);
  end if;

  insert into public.shot_checks (id, call_sheet_id, shot_id, question) values (p_check_id, cs.id, sh.id, v_q);
  return jsonb_build_object('status', 'ok', 'check_id', p_check_id, 'call_sheet_id', cs.id,
    'shot_text', sh.description, 'asset_name', v_asset, 'client_name', v_client, 'shoot_date', v_date);
end;
$$;
revoke all on function public.public_shot_check_begin(text, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.public_shot_check_begin(text, uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------- what happened with Slack
create or replace function public.shot_check_set_slack(p_check_id uuid, p_state text, p_channel text, p_ts text, p_photo_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_state not in ('pending', 'posted', 'failed', 'not_configured') then
    raise exception 'bad state';
  end if;
  update public.shot_checks
     set slack_state = p_state,
         slack_channel = coalesce(p_channel, slack_channel),
         slack_ts = coalesce(p_ts, slack_ts),
         photo_path = coalesce(p_photo_path, photo_path)
   where id = p_check_id;
end;
$$;
revoke all on function public.shot_check_set_slack(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.shot_check_set_slack(uuid, text, text, text, text) to service_role;

-- ---------------------------------------------------------------- the list for the phone
create or replace function public.public_shot_check_list(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.public_link_registry%rowtype;
  cs public.call_sheets%rowtype;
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
  return jsonb_build_object('status', 'ok', 'checks', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'shot_id', c.shot_id, 'question', c.question, 'status', c.status, 'reply', c.reply,
      'slack_state', c.slack_state, 'slack_channel', c.slack_channel, 'slack_ts', c.slack_ts,
      'polled_at', c.polled_at, 'created_at', c.created_at) order by c.created_at desc)
    from public.shot_checks c where c.call_sheet_id = cs.id), '[]'::jsonb));
end;
$$;
revoke all on function public.public_shot_check_list(text) from public, anon, authenticated;
grant execute on function public.public_shot_check_list(text) to service_role;

-- ---------------------------------------------------------------- note a poll
create or replace function public.shot_check_touch_poll(p_check_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  update public.shot_checks set polled_at = now() where id = p_check_id;
$$;
revoke all on function public.shot_check_touch_poll(uuid) from public, anon, authenticated;
grant execute on function public.shot_check_touch_poll(uuid) to service_role;

-- ---------------------------------------------------------------- the reply lands
-- Saves the strategist's reply on the check, and writes it to the call sheet notes linked to the
-- shot's asset. Does nothing for a check that is already answered, so a repeat poll is harmless.
create or replace function public.shot_check_record_reply(p_check_id uuid, p_reply text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.shot_checks%rowtype;
  v_asset uuid;
  v_note uuid;
  v_reply text := btrim(coalesce(p_reply, ''));
begin
  select * into c from public.shot_checks where id = p_check_id for update;
  if not found then
    return 'not_found';
  end if;
  if c.status = 'answered' then
    return 'already';
  end if;
  if char_length(v_reply) = 0 then
    return 'invalid';
  end if;
  v_reply := left(v_reply, 2000);
  select shoot_asset_id into v_asset from public.call_sheet_shots where id = c.shot_id;

  insert into public.call_sheet_notes (call_sheet_id, body, kind, author)
  values (c.call_sheet_id, left('Shot check: ' || c.question || E'\nStrategist: ' || v_reply, 2000), 'note', null)
  returning id into v_note;
  if v_asset is not null then
    insert into public.call_sheet_note_assets (note_id, call_sheet_id, shoot_asset_id)
    values (v_note, c.call_sheet_id, v_asset)
    on conflict do nothing;
  end if;

  update public.shot_checks
     set status = 'answered', reply = v_reply, replied_at = now(), note_id = v_note
   where id = c.id;
  return 'ok';
end;
$$;
revoke all on function public.shot_check_record_reply(uuid, text) from public, anon, authenticated;
grant execute on function public.shot_check_record_reply(uuid, text) to service_role;
