-- US-046 follow-up: a creator a strategist approved reaches the client's approval page.
--
-- US-018 listed Strategist approved creators on client boards. The never-expire migration dropped
-- them by accident. This keeps them there: the client sees them, can vote on them, and their
-- photos open. Creators who are not yet at the client step stay off the page.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(7);

INSERT INTO public.clients (slug, name, status, origin) VALUES ('cb-alpha', 'CB Alpha', 'active', 'manual');
INSERT INTO public.dashboard_creators (id, name) VALUES
  ('cb600000-0000-4000-8000-0000000000c1', 'CB One'),
  ('cb600000-0000-4000-8000-0000000000c2', 'CB Two'),
  ('cb600000-0000-4000-8000-0000000000c3', 'CB Three');
INSERT INTO public.creator_assignments (id, creator_id, client_slug, stage) VALUES
  ('cb600000-0000-4000-8000-0000000000d1', 'cb600000-0000-4000-8000-0000000000c1', 'cb-alpha', 'strategist_approved'),
  ('cb600000-0000-4000-8000-0000000000d2', 'cb600000-0000-4000-8000-0000000000c2', 'cb-alpha', 'shortlisted'),
  ('cb600000-0000-4000-8000-0000000000d3', 'cb600000-0000-4000-8000-0000000000c3', 'cb-alpha', 'interested');
INSERT INTO public.approval_boards (client_slug, board_type, reviewer, token) VALUES ('cb-alpha', 'creators', 'client', 'CB-CLIENT-TOKEN');
INSERT INTO public.creator_photos (id, creator_id, category, storage_path) VALUES
  ('cb600000-0000-4000-8000-0000000000e1', 'cb600000-0000-4000-8000-0000000000c1', 'pet', 'cb/p1.jpg');

SELECT is(jsonb_array_length(public.public_board_get(public.public_link_hash('CB-CLIENT-TOKEN'), 'creators', false) -> 'people'), 2,
  'the client page lists the strategist approved and the shortlisted creator');
SELECT is((SELECT count(*) FROM jsonb_array_elements(public.public_board_get(public.public_link_hash('CB-CLIENT-TOKEN'), 'creators', false) -> 'people') p
            WHERE p ->> 'name' = 'CB Three'), 0::bigint, 'and not a creator who has not been shortlisted');
SELECT is(public.public_board_vote(public.public_link_hash('CB-CLIENT-TOKEN'), 'creators', 'cb600000-0000-4000-8000-0000000000d1', 'up', 'Pat'), 'ok',
  'the client can vote on a strategist approved creator');
SELECT is(public.public_board_vote(public.public_link_hash('CB-CLIENT-TOKEN'), 'creators', 'cb600000-0000-4000-8000-0000000000d3', 'up', NULL), 'invalid',
  'but not on one who is not on the page');
SELECT is((SELECT count(*) FROM public.approval_votes WHERE assignment_id = 'cb600000-0000-4000-8000-0000000000d1'), 1::bigint, 'the client decision is recorded as a client vote');
SELECT is(public.public_board_media(public.public_link_hash('CB-CLIENT-TOKEN'), 'creators', 'photo', 'cb600000-0000-4000-8000-0000000000e1') ->> 'status', 'ok',
  'a strategist approved creator''s photo opens');
SELECT is((SELECT stage FROM public.creator_assignments WHERE id = 'cb600000-0000-4000-8000-0000000000d1'), 'strategist_approved',
  'a client vote does not move the stage by itself (staff apply it)');

SELECT * FROM finish();
ROLLBACK;
