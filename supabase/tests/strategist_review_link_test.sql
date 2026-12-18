-- US-046: the strategist review link.
--
-- A strategist link records Strategist approved or Passed on the creator and never writes a
-- client decision (approval_votes). The client board functions only open client boards and the
-- strategist functions only open strategist boards. With the client setting off, a strategist
-- yes goes straight to Client approved. Links never expire; revoke stops them.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(24);

INSERT INTO public.clients (slug, name, status, origin) VALUES
  ('s46-alpha', 'S46 Alpha', 'active', 'manual'),
  ('s46-beta', 'S46 Beta', 'active', 'manual');
INSERT INTO public.dashboard_creators (id, name) VALUES
  ('b4600000-0000-4000-8000-0000000000c1', 'S46 One'),
  ('b4600000-0000-4000-8000-0000000000c2', 'S46 Two'),
  ('b4600000-0000-4000-8000-0000000000c3', 'S46 Three'),
  ('b4600000-0000-4000-8000-0000000000c4', 'S46 Four');
INSERT INTO public.creator_assignments (id, creator_id, client_slug, stage) VALUES
  ('b4600000-0000-4000-8000-0000000000d1', 'b4600000-0000-4000-8000-0000000000c1', 's46-alpha', 'shortlisted'),
  ('b4600000-0000-4000-8000-0000000000d2', 'b4600000-0000-4000-8000-0000000000c2', 's46-alpha', 'shortlisted'),
  ('b4600000-0000-4000-8000-0000000000d3', 'b4600000-0000-4000-8000-0000000000c3', 's46-alpha', 'details_collected'),
  ('b4600000-0000-4000-8000-0000000000d4', 'b4600000-0000-4000-8000-0000000000c4', 's46-beta', 'shortlisted');
INSERT INTO public.approval_boards (client_slug, board_type, reviewer, token) VALUES
  ('s46-alpha', 'creators', 'strategist', 'S46-STRATEGIST-TOKEN'),
  ('s46-alpha', 'creators', 'client', 'S46-CLIENT-TOKEN');

-- ---------------------------------------------------------------- defaults
SELECT is((SELECT client_approves_creators FROM public.clients WHERE slug = 's46-alpha'), true, 'a client approves creators by default');
SELECT is((SELECT reviewer FROM public.approval_boards WHERE token = 'S46-CLIENT-TOKEN'), 'client', 'a board is a client board unless it says otherwise');
SELECT throws_ok($$INSERT INTO public.approval_boards (client_slug, board_type, reviewer, token) VALUES ('s46-alpha', 'creators', 'nobody', 'S46-BAD')$$,
  '23514', NULL, 'the reviewer is client or strategist');

-- ---------------------------------------------------------------- each token opens only its own page
SELECT is(public.public_strategist_board_get(public.public_link_hash('S46-STRATEGIST-TOKEN'), false) ->> 'status', 'ok', 'the strategist token opens the strategist page');
SELECT is(public.public_strategist_board_get(public.public_link_hash('S46-CLIENT-TOKEN'), false) ->> 'status', 'not_found', 'a client token never opens the strategist page');
SELECT is(public.public_board_get(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'creators', false) ->> 'status', 'not_found', 'a strategist token never opens the client page');
SELECT is(public.public_board_get(public.public_link_hash('S46-CLIENT-TOKEN'), 'creators', false) ->> 'status', 'ok', 'the client token still opens the client page');
SELECT is(jsonb_array_length(public.public_strategist_board_get(public.public_link_hash('S46-STRATEGIST-TOKEN'), false) -> 'people'), 2,
  'the strategist page lists the creators at the strategist step, not later ones and not other clients');

-- ---------------------------------------------------------------- votes
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'b4600000-0000-4000-8000-0000000000d1', 'up', 'Sam'), 'ok', 'a strategist yes is accepted');
SELECT is((SELECT stage FROM public.creator_assignments WHERE id = 'b4600000-0000-4000-8000-0000000000d1'), 'strategist_approved', 'a strategist yes sets Strategist approved');
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'b4600000-0000-4000-8000-0000000000d2', 'down', NULL), 'ok', 'a strategist no is accepted');
SELECT is((SELECT stage FROM public.creator_assignments WHERE id = 'b4600000-0000-4000-8000-0000000000d2'), 'passed', 'a strategist no sets Passed, not Declined');
SELECT is((SELECT count(*) FROM public.approval_votes WHERE assignment_id::text LIKE 'b4600000-%'), 0::bigint, 'a strategist vote never writes a client decision');
SELECT is((SELECT count(*) FROM public.strategist_votes), 2::bigint, 'both strategist votes are recorded');
SELECT is((SELECT voted_by FROM public.strategist_votes WHERE assignment_id = 'b4600000-0000-4000-8000-0000000000d1'), 'Sam', 'the typed first name is kept');
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'b4600000-0000-4000-8000-0000000000d3', 'up', NULL), 'invalid', 'a creator already past the strategist step cannot be moved');
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'b4600000-0000-4000-8000-0000000000d4', 'up', NULL), 'invalid', 'a creator of another client cannot be moved');
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-CLIENT-TOKEN'), 'b4600000-0000-4000-8000-0000000000d1', 'up', NULL), 'not_found', 'a client token cannot cast a strategist vote');
SELECT is(public.public_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'creators', 'b4600000-0000-4000-8000-0000000000d1', 'up', NULL), 'not_found', 'a strategist token cannot cast a client vote');

-- ---------------------------------------------------------------- the client does not approve
UPDATE public.clients SET client_approves_creators = false WHERE slug = 's46-alpha';
UPDATE public.creator_assignments SET stage = 'shortlisted' WHERE id = 'b4600000-0000-4000-8000-0000000000d2';
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'b4600000-0000-4000-8000-0000000000d2', 'up', NULL), 'ok', 'a strategist yes is accepted when the client does not approve');
SELECT is((SELECT stage FROM public.creator_assignments WHERE id = 'b4600000-0000-4000-8000-0000000000d2'), 'client_approved', 'then it goes straight to Client approved');

-- ---------------------------------------------------------------- revoke is the only way a link stops
UPDATE public.approval_boards SET revoked = true WHERE token = 'S46-STRATEGIST-TOKEN';
SELECT is(public.public_strategist_board_vote(public.public_link_hash('S46-STRATEGIST-TOKEN'), 'b4600000-0000-4000-8000-0000000000d1', 'up', NULL), 'revoked', 'a revoked strategist link refuses votes');
SELECT is(public.public_strategist_board_get(public.public_link_hash('S46-STRATEGIST-TOKEN'), false) ->> 'status', 'revoked', 'and does not open');

-- ---------------------------------------------------------------- only the edge function can call these
SELECT ok(NOT has_function_privilege('anon', 'public.public_strategist_board_get(text, boolean)', 'execute')
  AND NOT has_function_privilege('authenticated', 'public.public_strategist_board_vote(text, uuid, text, text)', 'execute')
  AND has_function_privilege('service_role', 'public.public_strategist_board_media(text, text, uuid)', 'execute'),
  'the strategist functions are for the service role only');

SELECT * FROM finish();
ROLLBACK;
