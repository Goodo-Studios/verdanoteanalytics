-- US-022: the shipment watcher's database side. The service-only functions record a checked
-- status, one event per status change, and carrier errors; they never touch "Creator confirmed
-- received", shipments with no tracking number, or delivered shipments. Staff read the events;
-- clients and signed-out visitors read nothing and cannot call the functions.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(23);

INSERT INTO auth.users (id, email) VALUES
  ('7c220000-0000-4000-8000-000000000001', 't22-employee@example.test'),
  ('7c220000-0000-4000-8000-000000000002', 't22-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('7c220000-0000-4000-8000-000000000001', 'employee'),
  ('7c220000-0000-4000-8000-000000000002', 'client');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('t22-alpha', 'T22 Alpha', 'active', 'manual', true, true);
INSERT INTO public.creator_productions (id, month, client_slug, creator_name, asset_name) VALUES
  ('7c220000-0000-4000-8000-0000000000f1', '2026-12', 't22-alpha', 'T22 Creator', 'T22 serum kit');
INSERT INTO public.studio_shipments (id, client_slug, description) VALUES
  ('7c220000-0000-4000-8000-0000000000d1', 't22-alpha', 'T22 props');
INSERT INTO public.shipment_tracking (id, lane, client_slug, creator_production_id, item, carrier, tracking_number, status) VALUES
  ('7c220000-0000-4000-8000-0000000000a1', 'creator', 't22-alpha', '7c220000-0000-4000-8000-0000000000f1', 'product', 'UPS', '1Z999', 'In transit');
INSERT INTO public.shipment_tracking (id, lane, client_slug, item, status) VALUES
  ('7c220000-0000-4000-8000-0000000000a2', 'creator', 't22-alpha', 'prop', 'No tracking yet');
INSERT INTO public.shipment_tracking (id, lane, client_slug, creator_production_id, item, tracking_number, status) VALUES
  ('7c220000-0000-4000-8000-0000000000a3', 'creator', 't22-alpha', NULL, 'product', '5555', 'Creator confirmed received');
INSERT INTO public.shipment_tracking (id, lane, client_slug, studio_shipment_id, tracking_number, status) VALUES
  ('7c220000-0000-4000-8000-0000000000a4', 'studio', 't22-alpha', '7c220000-0000-4000-8000-0000000000d1', '7777', 'In transit');

-- ---------------------------------------------------------------- the watcher (service role)
SET LOCAL role service_role;

SELECT is(public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a1', 'In transit', '2026-12-22', NULL)->>'reason', 'no_change', 'same status: nothing changes');
SELECT is((SELECT count(*)::int FROM public.shipment_status_events), 0, 'and no event is written');
SELECT is((SELECT eta FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a1'), '2026-12-22'::date, 'but a new ETA is kept');
SELECT isnt((SELECT carrier_checked_at FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a1'), NULL::timestamptz, 'and the check time is noted');

SELECT is((public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a1', 'Delivered', NULL, '2026-12-20')->>'changed')::boolean, true, 'a status change is reported');
SELECT is((SELECT status || '/' || delivered_at FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a1'), 'Delivered/2026-12-20', 'status and the carrier delivered date are saved');
SELECT is((SELECT product_stage FROM public.creator_productions WHERE id = '7c220000-0000-4000-8000-0000000000f1'), 'Delivered', 'the linked creator tracking row follows');
SELECT is(
  (SELECT row(client_name, contents, recipient, old_status, new_status)::text FROM public.shipment_status_events),
  row('T22 Alpha', 'product: T22 serum kit', 'T22 Creator', 'In transit', 'Delivered')::text,
  'one event names the client, contents, old and new status');
SELECT is((SELECT slack_state FROM public.shipment_status_events), 'pending', 'its Slack alert starts pending');

SELECT is(public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a1', 'In transit', NULL, NULL)->>'reason', 'final', 'a delivered shipment is final');
SELECT is(public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a3', 'Delivered', NULL, NULL)->>'reason', 'final', 'Creator confirmed received is never overwritten');
SELECT is((SELECT status FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a3'), 'Creator confirmed received', 'and it still stands');
SELECT is(public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a2', 'In transit', NULL, NULL)->>'reason', 'no_tracking', 'a shipment with no tracking number is skipped');
SELECT is((SELECT status FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a2'), 'No tracking yet', 'and stays No tracking yet');

SELECT is(public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a4', NULL, NULL, NULL)->>'reason', 'no_change', 'the carrier having no status yet changes nothing');
SELECT throws_ok($$SELECT public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a4', 'Creator confirmed received', NULL, NULL)$$, 'P0001', NULL, 'the watcher cannot set Creator confirmed received');
SELECT is((public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a4', 'Exception', NULL, NULL)->>'changed')::boolean, true, 'a studio shipment change works the same way');

SELECT lives_ok($$SELECT public.shipment_watch_record_error('7c220000-0000-4000-8000-0000000000a4', 'Carrier service did not answer')$$, 'a carrier error is logged on the shipment');
SELECT is((SELECT carrier_check_error FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a4'), 'Carrier service did not answer', 'and kept');
SELECT public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a4', 'In transit', NULL, NULL);
SELECT is((SELECT carrier_check_error FROM public.shipment_tracking WHERE id = '7c220000-0000-4000-8000-0000000000a4'), NULL, 'the next good check clears it');

-- ---------------------------------------------------------------- who can read and call
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c220000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.shipment_status_events), 3, 'staff read the events');
SELECT throws_ok($$SELECT public.shipment_watch_apply('7c220000-0000-4000-8000-0000000000a4', 'Delivered', NULL, NULL)$$, '42501', NULL, 'staff cannot call the watcher function from the browser');
SELECT set_config('request.jwt.claim.sub', '7c220000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.shipment_status_events), 0, 'a client login reads no events');

SELECT * FROM finish();
ROLLBACK;
