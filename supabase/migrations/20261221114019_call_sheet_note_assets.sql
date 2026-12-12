-- US-020: staff can tag a call-sheet note to assets linked to its shoot.
-- Runs after 20261221073001_live_call_sheet.sql.
alter table public.call_sheet_notes add constraint call_sheet_notes_id_sheet_key unique (id, call_sheet_id);

create table public.call_sheet_note_assets (
  note_id uuid not null,
  call_sheet_id uuid not null,
  shoot_asset_id uuid not null references public.shoot_assets(id) on delete cascade,
  primary key (note_id, shoot_asset_id),
  foreign key (note_id, call_sheet_id) references public.call_sheet_notes(id, call_sheet_id) on delete cascade
);
create index call_sheet_note_assets_asset_idx on public.call_sheet_note_assets (shoot_asset_id);
alter table public.call_sheet_note_assets enable row level security;
revoke all on public.call_sheet_note_assets from public, anon, authenticated;
grant select, insert on public.call_sheet_note_assets to authenticated;
grant all on public.call_sheet_note_assets to service_role;
create policy call_sheet_note_assets_staff on public.call_sheet_note_assets for all to authenticated
  using ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
      or (select public.has_role((select auth.uid()), 'employee'::public.app_role)))
  with check ((select public.has_role((select auth.uid()), 'builder'::public.app_role))
      or (select public.has_role((select auth.uid()), 'employee'::public.app_role)));

create trigger call_sheet_note_assets_asset_check before insert or update on public.call_sheet_note_assets
  for each row execute function public.call_sheet_asset_matches_shoot();

create function public.add_call_sheet_note(p_sheet_id uuid, p_body text, p_kind text, p_asset_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_note_id uuid;
begin
  insert into public.call_sheet_notes (call_sheet_id, body, kind)
    values (p_sheet_id, btrim(p_body), p_kind)
    returning id into v_note_id;

  insert into public.call_sheet_note_assets (note_id, call_sheet_id, shoot_asset_id)
    select distinct v_note_id, p_sheet_id, asset_id from unnest(p_asset_ids) as asset_id;
end;
$$;
revoke all on function public.add_call_sheet_note(uuid, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.add_call_sheet_note(uuid, text, text, uuid[]) to authenticated;

create function public.list_task_shoot_notes(p_task_id uuid)
returns table (id uuid, body text, kind text, author_name text, created_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select n.id, n.body, n.kind, u.name, n.created_at
  from public.os_tasks t
  join public.shoot_assets a on a.clickup_task_id = t.clickup_task_id and a.client_slug = t.client_slug
  join public.call_sheet_note_assets tag on tag.shoot_asset_id = a.id
  join public.call_sheet_notes n on n.id = tag.note_id
  join public.call_sheets s on s.id = n.call_sheet_id and s.shoot_id = a.shoot_id
  left join public.app_users u on u.auth_user_id = n.author
  where t.id = p_task_id
  order by n.created_at desc, n.id;
$$;
revoke all on function public.list_task_shoot_notes(uuid) from public, anon, authenticated;
grant execute on function public.list_task_shoot_notes(uuid) to authenticated;
