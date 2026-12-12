-- Bind a verified ClickUp account to the Verdanote login that connected it.
-- Store the credential only in Vault. Browser roles have no table or RPC access.
create table public.os_clickup_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  secret_id uuid not null unique,
  clickup_user_id text not null,
  clickup_username text not null,
  connected_at timestamptz not null default now()
);

alter table public.os_clickup_connections enable row level security;
revoke all on public.os_clickup_connections from public, anon, authenticated, service_role;
grant select on public.os_clickup_connections to service_role;

create function public.os_clickup_connect(
  p_user_id uuid, p_token text, p_clickup_user_id text, p_clickup_username text
)
returns table (clickup_user_id text, clickup_username text, connected_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret_id uuid;
begin
  -- Serialize first connect, replacement, and disconnect for this login.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('os_clickup_connection:' || p_user_id::text, 0));
  select c.secret_id into v_secret_id from public.os_clickup_connections c where c.user_id = p_user_id;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(p_token);
    insert into public.os_clickup_connections (user_id, secret_id, clickup_user_id, clickup_username)
      values (p_user_id, v_secret_id, p_clickup_user_id, p_clickup_username);
  else
    perform vault.update_secret(v_secret_id, p_token);
    update public.os_clickup_connections c
      set clickup_user_id = p_clickup_user_id, clickup_username = p_clickup_username, connected_at = now()
      where c.user_id = p_user_id;
  end if;

  return query
    select c.clickup_user_id, c.clickup_username, c.connected_at
    from public.os_clickup_connections c where c.user_id = p_user_id;
end;
$$;

create function public.os_clickup_disconnect(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('os_clickup_connection:' || p_user_id::text, 0));
  delete from public.os_clickup_connections where user_id = p_user_id;
end;
$$;

create function public.os_clickup_delete_connection_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.secret_id;
  return null;
end;
$$;

create trigger os_clickup_delete_connection_secret
  after delete on public.os_clickup_connections for each row
  execute function public.os_clickup_delete_connection_secret();

create function public.os_clickup_token_for_actor(p_user_id uuid)
returns table (token text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.decrypted_secret
  from public.os_clickup_connections c
  left join vault.decrypted_secrets s on s.id = c.secret_id
  where c.user_id = p_user_id;
$$;

revoke all on function public.os_clickup_connect(uuid, text, text, text) from public, anon, authenticated, service_role;
revoke all on function public.os_clickup_disconnect(uuid) from public, anon, authenticated, service_role;
revoke all on function public.os_clickup_delete_connection_secret() from public, anon, authenticated, service_role;
revoke all on function public.os_clickup_token_for_actor(uuid) from public, anon, authenticated, service_role;
grant execute on function public.os_clickup_connect(uuid, text, text, text) to service_role;
grant execute on function public.os_clickup_disconnect(uuid) to service_role;
grant execute on function public.os_clickup_delete_connection_secret() to service_role;
grant execute on function public.os_clickup_token_for_actor(uuid) to service_role;
