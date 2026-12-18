-- US-048: the monthly creator needs form.
--
-- Staff ask for a client's permanent form link (made once). The service role (the public-link edge
-- function) reads and saves through two functions: the page sees the client name, the month and its
-- own answers, answering again replaces them, and bad input is refused. Staff read the answers; a
-- client login and anon cannot.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(20);

INSERT INTO auth.users (id, email) VALUES
  ('b4800000-0000-4000-8000-000000000001', 'cn-employee@example.test'),
  ('b4800000-0000-4000-8000-000000000002', 'cn-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('b4800000-0000-4000-8000-000000000001', 'employee'),
  ('b4800000-0000-4000-8000-000000000002', 'client');
INSERT INTO public.clients (slug, name, status, origin) VALUES ('cn-alpha', 'CN Alpha', 'active', 'manual'), ('cn-beta', 'CN Beta', 'active', 'manual');

SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b4800000-0000-4000-8000-000000000001","role":"authenticated"}';
CREATE TEMP TABLE cn_tok AS SELECT public.creator_needs_link('cn-alpha') AS t;
GRANT SELECT ON cn_tok TO PUBLIC;
SELECT is((SELECT char_length(t) FROM cn_tok), 64, 'staff get a 64 character link secret');
SELECT is(public.creator_needs_link('cn-alpha'), (SELECT t FROM cn_tok), 'asking again returns the same link');
SELECT isnt(public.creator_needs_link('cn-beta'), (SELECT t FROM cn_tok), 'each client has their own');
SELECT throws_ok($$SELECT public.creator_needs_link('nope')$$, 'P0002', NULL, 'an unknown client has none');
SELECT is((SELECT count(*) FROM public.creator_needs_links), 2::bigint, 'staff read the links');
SET LOCAL request.jwt.claims = '{"sub":"b4800000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok($$SELECT public.creator_needs_link('cn-alpha')$$, '42501', NULL, 'a client login cannot make one');
SELECT is((SELECT count(*) FROM public.creator_needs_links), 0::bigint, 'and reads none');
RESET ROLE;
SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.public_creator_needs_get('x', '2027-01')$$, '42501', NULL, 'anon cannot call the public read');
RESET ROLE;

-- ---------------------------------------------------------------- the page reads
SELECT is(public.public_creator_needs_get(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01') ->> 'status', 'ok', 'the token opens the form');
SELECT is(public.public_creator_needs_get(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01') ->> 'client_name', 'CN Alpha', 'with the client''s name');
SELECT is((public.public_creator_needs_get(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01') ->> 'answered')::boolean, false, 'nothing answered yet');
SELECT is(public.public_creator_needs_get(public.public_link_hash('wrong'), '2027-01') ->> 'status', 'not_found', 'a wrong token does not open it');
SELECT is(public.public_creator_needs_get(public.public_link_hash((SELECT t FROM cn_tok)), 'January') ->> 'status', 'not_found', 'nor does a bad month');

-- ---------------------------------------------------------------- the strategist answers
SELECT is(public.public_creator_needs_set(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01', 3, 'moms', 'must film at home', true, false, ' wine in one shot ', '  Sam  '), 'ok', 'an answer is saved');
SELECT is((SELECT creators_count || '/' || kids_on_camera || '/' || alcohol || '/' || other_disclosures || '/' || answered_by FROM public.creator_needs WHERE client_slug = 'cn-alpha' AND month = '2027-01'),
  '3/true/false/wine in one shot/Sam', 'it is saved for that client and month, trimmed');
SELECT is(public.public_creator_needs_set(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01', 5, NULL, NULL, false, true, NULL, NULL), 'ok', 'answering again replaces it');
SELECT is((SELECT count(*) FROM public.creator_needs WHERE client_slug = 'cn-alpha'), 1::bigint, 'with one row per client and month');
SELECT is((public.public_creator_needs_get(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01') ->> 'creators_count')::int, 5, 'and the form shows the latest answer');
SELECT is(public.public_creator_needs_set(public.public_link_hash((SELECT t FROM cn_tok)), '2027-01', 51, NULL, NULL, false, false, NULL, NULL), 'invalid', 'too many creators is refused');
SELECT is(public.public_creator_needs_set(public.public_link_hash('wrong'), '2027-01', 1, NULL, NULL, false, false, NULL, NULL), 'not_found', 'a wrong token cannot save');

SELECT * FROM finish();
ROLLBACK;
