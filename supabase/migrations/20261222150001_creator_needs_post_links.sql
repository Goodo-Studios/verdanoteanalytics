-- The monthly creator-needs Slack post (US-048) is built by the creator-needs-post function, so a
-- Zapier step can fetch fresh text on the third Monday. This is its one database read: every active
-- client that does creators, with their no-login form link (made now when a client has none yet).
-- Service role only; no signed-in user can call it.
--
-- No explicit transaction: the Verdanote migration runner handles that.

create or replace function public.creator_needs_post_links()
returns table (client_slug text, client_name text, token text)
language plpgsql
volatile
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  c record;
  v_token text;
begin
  for c in
    select cl.slug, cl.name from public.clients cl
     where cl.active and cl.does_creators
     order by lower(cl.name), cl.slug
  loop
    select l.token into v_token from public.creator_needs_links l where l.client_slug = c.slug;
    if v_token is null then
      v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      insert into public.creator_needs_links (client_slug, token, token_hash)
      values (c.slug, v_token, public.public_link_hash(v_token))
      on conflict (client_slug) do nothing;
      select l.token into v_token from public.creator_needs_links l where l.client_slug = c.slug;
    end if;
    return query select c.slug, c.name, v_token;
  end loop;
end;
$$;
revoke all on function public.creator_needs_post_links() from public, anon, authenticated;
grant execute on function public.creator_needs_post_links() to service_role;
