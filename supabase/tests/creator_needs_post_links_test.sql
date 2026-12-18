-- The creator-needs-post function's one database read: active creator clients with their form link.
-- Service role only. Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(8);

INSERT INTO auth.users (id, email) VALUES ('b5300000-0000-4000-8000-000000000001', 'np-employee@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES ('b5300000-0000-4000-8000-000000000001', 'employee');
INSERT INTO public.clients (slug, name, status, origin, active, does_creators, does_production) VALUES
  ('np-a', 'NP Alpha', 'active', 'manual', true, true, false),
  ('np-b', 'NP Beta', 'active', 'manual', true, false, true),
  ('np-c', 'NP Gamma', 'active', 'manual', false, true, false);

CREATE TEMP TABLE np_rows AS SELECT * FROM public.creator_needs_post_links() WHERE client_slug LIKE 'np-%';
SELECT is((SELECT count(*) FROM np_rows), 1::bigint, 'only active clients that do creators are listed');
SELECT is((SELECT client_slug FROM np_rows), 'np-a', 'that one');
SELECT is((SELECT char_length(token) FROM np_rows), 64, 'with a 64 character link secret');
SELECT is((SELECT count(*) FROM public.creator_needs_links WHERE client_slug = 'np-a'), 1::bigint, 'made once');
SELECT is((SELECT token FROM public.creator_needs_post_links() WHERE client_slug = 'np-a'), (SELECT token FROM np_rows), 'asking again returns the same link');
SELECT is(public.public_creator_needs_get(public.public_link_hash((SELECT token FROM np_rows)), '2027-01') ->> 'client_name', 'NP Alpha', 'and the link opens that client''s form');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b5300000-0000-4000-8000-000000000001","role":"authenticated"}';
SELECT throws_ok($$SELECT * FROM public.creator_needs_post_links()$$, '42501', NULL, 'staff cannot call it');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT * FROM public.creator_needs_post_links()$$, '42501', NULL, 'anon cannot call it');
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
