-- Crew application form (migrations 20261217040001, 20261217050001 and 20261220090001). Run with the local stack:
-- supabase test db. Everything is made up. now() does not move inside a transaction, so the tests set a draft's
-- created_at back by hand when the three second minimum fill time should have passed.

BEGIN;
SELECT plan(40);

INSERT INTO auth.users (id, email) VALUES
  ('c4e00000-0000-4000-8000-000000000001', 'crew-client@example.test'),
  ('c4e00000-0000-4000-8000-000000000002', 'crew-employee@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('c4e00000-0000-4000-8000-000000000001', 'client'),
  ('c4e00000-0000-4000-8000-000000000002', 'employee');

-- begin
CREATE TEMP TABLE ids AS SELECT public.public_application_begin('crew', 'crew-ip-a') AS d;
GRANT SELECT ON ids TO PUBLIC;
SELECT isnt((SELECT d FROM ids), NULL, 'begin makes a crew draft');
SELECT is((SELECT kind FROM public.public_application_drafts WHERE id = (SELECT d FROM ids)), 'crew', 'the draft is a crew draft');
SELECT is(public.public_application_begin('creator', 'crew-ip-x') IS NOT NULL, true, 'creator drafts still start');

CREATE TEMP TABLE p AS SELECT jsonb_build_object(
  'name', ' Casey Crew ', 'email', 'CASEY@Example.test', 'phone', '(555) 010-2000', 'city', 'Austin, TX',
  'positions', jsonb_build_array('Gaffer', 'Camera operator', 'Gaffer', '  '), 'rates', '$650 / 10 hr day', 'notes', 'Own a grip truck',
  'gear', 'Aputure 600d, two C-stands', 'experience', '5 years gaffing commercials', 'experience_link', ' https://example.test/reel ') AS good;
GRANT SELECT ON p TO PUBLIC;

SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good FROM p)), 'too_fast', 'a submit within three seconds of opening is dropped');
UPDATE public.public_application_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT d FROM ids);

-- validation
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good - 'name' FROM p)), 'invalid:name', 'a name is required');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"email":"nope"}'::jsonb FROM p)), 'invalid:email', 'a bad email is refused');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"phone":"12"}'::jsonb FROM p)), 'invalid:phone', 'a phone needs at least seven digits');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good - 'city' FROM p)), 'invalid:city', 'a city is required');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"positions":[]}'::jsonb FROM p)), 'invalid:positions', 'at least one position is required');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"positions":"Gaffer"}'::jsonb FROM p)), 'invalid:positions', 'positions must be a list');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"rates":"  "}'::jsonb FROM p)), 'invalid:rates', 'rates are required');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"experience_link":"javascript:alert(1)"}'::jsonb FROM p)), 'invalid:experience_link', 'a javascript: link is refused');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good || '{"experience_link":"my reel"}'::jsonb FROM p)), 'invalid:experience_link', 'a link must be an http(s) URL');
SELECT is((SELECT count(*)::int FROM public.crew_applications), 0, 'refused submits wrote nothing');

-- a good submit
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good FROM p)), 'ok', 'a good crew application is accepted');
SELECT is((SELECT name || '|' || email || '|' || city FROM public.crew_applications WHERE id = (SELECT d FROM ids)), 'Casey Crew|casey@example.test|Austin, TX', 'name trimmed, email lowercased');
SELECT is((SELECT array_length(positions, 1) FROM public.crew_applications WHERE id = (SELECT d FROM ids)), 2, 'duplicate and blank positions are dropped');
SELECT is((SELECT gear || '|' || experience || '|' || experience_link FROM public.crew_applications WHERE id = (SELECT d FROM ids)),
  'Aputure 600d, two C-stands|5 years gaffing commercials|https://example.test/reel', 'gear, experience and the trimmed link are stored');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids), 'crew-ip-a', (SELECT good FROM p)), 'used', 'the same draft cannot submit twice');

-- kinds do not cross
CREATE TEMP TABLE ids2 AS SELECT public.public_application_begin('actor', 'crew-ip-b') AS actor_draft;
GRANT SELECT ON ids2 TO PUBLIC;
UPDATE public.public_application_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT actor_draft FROM ids2);
SELECT is(public.public_crew_application_submit((SELECT actor_draft FROM ids2), 'crew-ip-b', (SELECT good FROM p)), 'not_found', 'an actor draft cannot submit a crew application');
SELECT is(public.public_application_submit('actor', (SELECT d FROM ids), 'crew-ip-a', '{}'::jsonb), 'not_found', 'a crew draft cannot submit an actor application');

-- a second application from the same email is stored too (people update their rates)
CREATE TEMP TABLE ids3 AS SELECT public.public_application_begin('crew', 'crew-ip-c') AS d;
GRANT SELECT ON ids3 TO PUBLIC;
UPDATE public.public_application_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT d FROM ids3);
SELECT is(public.public_crew_application_submit((SELECT d FROM ids3), 'crew-ip-c', (SELECT good - 'gear' - 'experience' || '{"rates":"$700 / day", "experience_link":""}'::jsonb FROM p)), 'ok', 'a repeat email says ok, and the new fields are optional');
SELECT is((SELECT (gear IS NULL AND experience IS NULL AND experience_link IS NULL) FROM public.crew_applications WHERE id = (SELECT d FROM ids3)), true, 'left-out gear, experience and link are stored empty');
SELECT is((SELECT count(*)::int FROM public.crew_applications WHERE email = 'casey@example.test'), 2, 'and is stored');

-- a resume (20261220090001)
CREATE TEMP TABLE ids5 AS SELECT public.public_application_begin('crew', 'crew-ip-e') AS d;
GRANT SELECT ON ids5 TO PUBLIC;
UPDATE public.public_application_drafts SET created_at = now() - interval '1 minute' WHERE id = (SELECT d FROM ids5);
SELECT is(public.public_crew_application_reserve_resume((SELECT d FROM ids5), 1000, 'image/png') ->> 'status', 'bad_type', 'a resume must be a PDF or Word file');
SELECT is(public.public_crew_application_reserve_resume((SELECT d FROM ids5), 10485761, 'application/pdf') ->> 'status', 'too_large', 'a resume is at most 10 MB');
SELECT is(public.public_crew_application_reserve_resume((SELECT d FROM ids5), 1000, 'application/pdf'), '{"status": "ok", "bucket": "crew-application-resumes"}'::jsonb, 'a PDF resume gets a slot in the resume bucket');
DO $$ BEGIN PERFORM public.public_crew_application_reserve_resume((SELECT d FROM ids5), 1000, 'application/msword') FROM generate_series(1, 4); END $$;
SELECT is(public.public_crew_application_reserve_resume((SELECT d FROM ids5), 1000, 'application/pdf') ->> 'status', 'too_many', 'a draft gets at most five resume slots');
SELECT is(public.public_crew_application_reserve_resume((SELECT actor_draft FROM ids2), 1000, 'application/pdf') ->> 'status', 'not_found', 'an actor draft cannot reserve a resume');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids5), 'crew-ip-e', (SELECT good || jsonb_build_object('resume_path', 'applications/' || (SELECT d FROM ids3) || '/resume/a.pdf') FROM p)), 'invalid:resume', 'a resume in another draft''s folder is refused');
SELECT is(public.public_crew_application_submit((SELECT d FROM ids5), 'crew-ip-e', (SELECT good || jsonb_build_object('resume_path', 'applications/' || (SELECT d FROM ids5) || '/resume/abc123.pdf', 'resume_name', ' Casey CV.pdf ') FROM p)), 'ok', 'an application with its own resume is accepted');
SELECT is((SELECT resume_path || '|' || resume_name FROM public.crew_applications WHERE id = (SELECT d FROM ids5)), 'applications/' || (SELECT d FROM ids5) || '/resume/abc123.pdf|Casey CV.pdf', 'the resume path and name are stored');
SELECT is(public.public_application_folder_in_use((SELECT d FROM ids5)), true, 'a crew application keeps its folder, so the cleanup never deletes its resume');

-- expiry
CREATE TEMP TABLE ids4 AS SELECT public.public_application_begin('crew', 'crew-ip-d') AS d;
UPDATE public.public_application_drafts SET created_at = now() - interval '3 hours', expires_at = now() - interval '1 hour' WHERE id = (SELECT d FROM ids4);
SELECT is(public.public_crew_application_submit((SELECT d FROM ids4), 'crew-ip-d', (SELECT good FROM p)), 'expired', 'an old draft is expired');

-- the wall
SET LOCAL role anon;
SELECT throws_ok($$SELECT * FROM public.crew_applications$$, '42501', NULL, 'anon cannot read crew applications');
SELECT throws_ok($$INSERT INTO public.crew_applications (id, name, email, phone, city, rates) VALUES (gen_random_uuid(), 'x', 'x@x.x', '5550102000', 'x', 'x')$$, '42501', NULL, 'anon cannot insert directly');
SELECT throws_ok($$SELECT public.public_crew_application_submit(gen_random_uuid(), 'x', '{}'::jsonb)$$, '42501', NULL, 'anon cannot submit through the database');
SELECT throws_ok($$SELECT public.public_crew_application_reserve_resume(gen_random_uuid(), 1, 'application/pdf')$$, '42501', NULL, 'anon cannot reserve a resume through the database');

SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'c4e00000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.crew_applications), 0, 'a client login reads no crew applications');

SELECT set_config('request.jwt.claim.sub', 'c4e00000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.crew_applications), 3, 'staff read crew applications');

SELECT * FROM finish();
ROLLBACK;
