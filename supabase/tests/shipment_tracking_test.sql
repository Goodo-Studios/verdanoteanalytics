-- US-021: shipment tracking in one place (shipment_tracking). Staff only; a creator shipment
-- linked to a creator tracking row writes that row's product (or prop) tracking, ETA and stage;
-- "Creator confirmed received" needs no tracking number and dates the delivery today.
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up):
--   builder, employee   staff
--   client A            linked to ad account act_t21_a, which belongs to client t21-alpha
--   client B            member of client t21-alpha

BEGIN;
SELECT plan(22);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('7c210000-0000-4000-8000-000000000001', 't21-builder@example.test'),
  ('7c210000-0000-4000-8000-000000000002', 't21-employee@example.test'),
  ('7c210000-0000-4000-8000-000000000003', 't21-client-a@example.test'),
  ('7c210000-0000-4000-8000-000000000004', 't21-client-b@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('7c210000-0000-4000-8000-000000000001', 'builder'),
  ('7c210000-0000-4000-8000-000000000002', 'employee'),
  ('7c210000-0000-4000-8000-000000000003', 'client'),
  ('7c210000-0000-4000-8000-000000000004', 'client');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_t21_a', 'T21 Alpha');
INSERT INTO public.user_accounts (user_id, account_id) VALUES ('7c210000-0000-4000-8000-000000000003', 'act_t21_a');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('t21-alpha', 'T21 Alpha', 'active', 'manual', true, true);
INSERT INTO public.client_ad_accounts (account_id, client_slug) VALUES ('act_t21_a', 't21-alpha');
INSERT INTO public.client_members (user_id, client_slug) VALUES ('7c210000-0000-4000-8000-000000000004', 't21-alpha');
INSERT INTO public.creator_productions (id, month, client_slug, creator_name) VALUES
  ('7c210000-0000-4000-8000-0000000000f1', '2026-12', 't21-alpha', 'T21 Creator');
INSERT INTO public.studio_shipments (id, client_slug, description) VALUES
  ('7c210000-0000-4000-8000-0000000000d1', 't21-alpha', 'T21 props for the shoot');

-- ---------------------------------------------------------------- staff: creator lane
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c210000-0000-4000-8000-000000000002', true);
SELECT lives_ok($$INSERT INTO public.shipment_tracking (id, lane, client_slug, creator_production_id, item) VALUES ('7c210000-0000-4000-8000-0000000000a1', 'creator', 't21-alpha', '7c210000-0000-4000-8000-0000000000f1', 'product')$$, 'employee adds a creator shipment linked to a tracking row, with no tracking yet');
SELECT is((SELECT status FROM public.shipment_tracking WHERE id = '7c210000-0000-4000-8000-0000000000a1'), 'No tracking yet', 'a new shipment starts at No tracking yet');
SELECT is((SELECT product_stage FROM public.creator_productions WHERE id = '7c210000-0000-4000-8000-0000000000f1'), 'Product Requested', 'the tracking row reads Product Requested from the shipment');

SELECT lives_ok($$UPDATE public.shipment_tracking SET status = 'Creator confirmed received' WHERE id = '7c210000-0000-4000-8000-0000000000a1'$$, 'Creator confirmed received is set by hand without a tracking number');
SELECT is((SELECT delivered_at FROM public.shipment_tracking WHERE id = '7c210000-0000-4000-8000-0000000000a1'), (now() AT TIME ZONE 'America/Los_Angeles')::date, 'and dates the delivery today');
SELECT is((SELECT product_stage FROM public.creator_productions WHERE id = '7c210000-0000-4000-8000-0000000000f1'), 'Delivered', 'the linked tracking row shows product stage Delivered');

SELECT lives_ok($$UPDATE public.shipment_tracking SET status = 'In transit', carrier = 'UPS', tracking_number = ' 1Z999 ', eta = '2026-12-20', delivered_at = NULL WHERE id = '7c210000-0000-4000-8000-0000000000a1'$$, 'tracking, carrier and ETA are saved');
SELECT is(
  (SELECT row(product_tracking, product_eta, product_stage)::text FROM public.creator_productions WHERE id = '7c210000-0000-4000-8000-0000000000f1'),
  row('UPS 1Z999', '2026-12-20'::date, 'In transit')::text,
  'product tracking, ETA and product stage on the row come from the shipment');
SELECT lives_ok($$INSERT INTO public.shipment_tracking (lane, client_slug, creator_production_id, item, carrier, tracking_number, status) VALUES ('creator', 't21-alpha', '7c210000-0000-4000-8000-0000000000f1', 'prop', 'USPS', '9400', 'In transit')$$, 'a prop shipment links to the same row');
SELECT is((SELECT prop_tracking FROM public.creator_productions WHERE id = '7c210000-0000-4000-8000-0000000000f1'), 'USPS 9400', 'prop tracking comes from the prop shipment');
SELECT throws_ok($$INSERT INTO public.shipment_tracking (lane, client_slug, creator_production_id, item) VALUES ('creator', 't21-alpha', '7c210000-0000-4000-8000-0000000000f1', 'product')$$, '23505', NULL, 'one product shipment per tracking row');
SELECT throws_ok($$UPDATE public.shipment_tracking SET carrier = 'Pigeon Post' WHERE id = '7c210000-0000-4000-8000-0000000000a1'$$, '23514', NULL, 'a carrier outside the list is refused');
SELECT throws_ok($$UPDATE public.shipment_tracking SET status = 'Lost' WHERE id = '7c210000-0000-4000-8000-0000000000a1'$$, '23514', NULL, 'a status outside the list is refused');

-- ---------------------------------------------------------------- staff: studio lane
SELECT lives_ok($$INSERT INTO public.shipment_tracking (id, lane, client_slug, studio_shipment_id, carrier, tracking_number, status, eta) VALUES ('7c210000-0000-4000-8000-0000000000a2', 'studio', 't21-alpha', '7c210000-0000-4000-8000-0000000000d1', 'FedEx', '7777', 'Out for delivery', current_date)$$, 'a studio shipment carries the same fields');
SELECT throws_ok($$UPDATE public.shipment_tracking SET status = 'Creator confirmed received' WHERE id = '7c210000-0000-4000-8000-0000000000a2'$$, '23514', NULL, 'Creator confirmed received is for creator shipments only');
SELECT lives_ok($$UPDATE public.shipment_tracking SET status = 'Delivered' WHERE id = '7c210000-0000-4000-8000-0000000000a2'$$, 'a studio shipment is marked delivered');
SELECT isnt((SELECT delivered_at FROM public.shipment_tracking WHERE id = '7c210000-0000-4000-8000-0000000000a2'), NULL, 'and gets a delivered date');

-- ---------------------------------------------------------------- client wall
SELECT set_config('request.jwt.claim.sub', '7c210000-0000-4000-8000-000000000003', true);
SELECT is((SELECT count(*)::int FROM public.shipment_tracking), 0, 'client A reads no shipments');
SELECT throws_ok($$INSERT INTO public.shipment_tracking (lane, client_slug) VALUES ('creator', 't21-alpha')$$, '42501', NULL, 'client A cannot add a shipment');
SELECT set_config('request.jwt.claim.sub', '7c210000-0000-4000-8000-000000000004', true);
SELECT is((SELECT count(*)::int FROM public.shipment_tracking), 0, 'client B (member of the client) reads no shipments');
SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.shipment_tracking$$, '42501', NULL, 'a signed-out visitor cannot read shipments');

-- ---------------------------------------------------------------- builder
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', '7c210000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.shipment_tracking), 3, 'builder reads every shipment');

SELECT * FROM finish();
ROLLBACK;
