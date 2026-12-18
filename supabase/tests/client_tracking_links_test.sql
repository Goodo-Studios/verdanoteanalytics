-- US-047: the client adds the tracking number through a no-login link.
--
-- Staff ask for a product shipment's link (made once, renewed on request); the service role (the
-- public-link edge function) reads and sets through two functions. The page exposes only the
-- client's name and the shipment's own tracking state. Entering a number moves "No tracking yet"
-- to "In transit", a delivered shipment is closed, and a tracking number plus an ETA sets footage
-- due (ETA plus 5 days) when it is still empty.
--
-- Run with the local stack (requires Docker):  supabase test db

BEGIN;
SELECT plan(24);

INSERT INTO auth.users (id, email) VALUES
  ('b4700000-0000-4000-8000-000000000001', 'ctl-employee@example.test'),
  ('b4700000-0000-4000-8000-000000000002', 'ctl-client@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('b4700000-0000-4000-8000-000000000001', 'employee'),
  ('b4700000-0000-4000-8000-000000000002', 'client');
INSERT INTO public.clients (slug, name, status, origin) VALUES ('ctl-alpha', 'CTL Alpha', 'active', 'manual');
INSERT INTO public.creator_productions (id, month, client_slug, creator_name, asset_name, shipping_address)
VALUES ('b4700000-0000-4000-8000-0000000000a1', '2026-12', 'ctl-alpha', 'Secret Creator', 'December Asset 1', '1 Private Lane');
INSERT INTO public.shipment_tracking (id, lane, client_slug, creator_production_id, item)
VALUES ('b4700000-0000-4000-8000-0000000000b1', 'creator', 'ctl-alpha', 'b4700000-0000-4000-8000-0000000000a1', 'product'),
       ('b4700000-0000-4000-8000-0000000000b2', 'creator', 'ctl-alpha', 'b4700000-0000-4000-8000-0000000000a1', 'prop');

-- ---------------------------------------------------------------- staff make the link
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claims = '{"sub":"b4700000-0000-4000-8000-000000000001","role":"authenticated"}';
CREATE TEMP TABLE ctl_tok AS SELECT public.shipment_tracking_client_link('b4700000-0000-4000-8000-0000000000b1') AS t;
GRANT SELECT ON ctl_tok TO PUBLIC;
SELECT is((SELECT char_length(t) FROM ctl_tok), 64, 'staff get a 64 character link secret');
SELECT is(public.shipment_tracking_client_link('b4700000-0000-4000-8000-0000000000b1'), (SELECT t FROM ctl_tok), 'asking again returns the same link');
SELECT isnt(public.shipment_tracking_client_link('b4700000-0000-4000-8000-0000000000b1', true), (SELECT t FROM ctl_tok), 'renewing makes a new one');
SELECT throws_ok($$SELECT public.shipment_tracking_client_link('b4700000-0000-4000-8000-0000000000b2')$$, 'P0002', NULL, 'a prop shipment has no client link');
SET LOCAL request.jwt.claims = '{"sub":"b4700000-0000-4000-8000-000000000002","role":"authenticated"}';
SELECT throws_ok($$SELECT public.shipment_tracking_client_link('b4700000-0000-4000-8000-0000000000b1')$$, '42501', NULL, 'a client login cannot make one');
RESET ROLE;
-- keep the renewed secret
DROP TABLE ctl_tok;
CREATE TEMP TABLE ctl_tok AS SELECT client_token AS t FROM public.shipment_tracking WHERE id = 'b4700000-0000-4000-8000-0000000000b1';

SET LOCAL ROLE anon;
SELECT throws_ok($$SELECT public.shipment_tracking_client_link('b4700000-0000-4000-8000-0000000000b1')$$, '42501', NULL, 'anon cannot make one');
SELECT throws_ok($$SELECT public.public_shipment_get('x')$$, '42501', NULL, 'anon cannot call the public read');
SELECT throws_ok($$SELECT public.public_shipment_set('x', NULL, 'ABC12345')$$, '42501', NULL, 'or the public write');
RESET ROLE;

-- ---------------------------------------------------------------- the page reads
SELECT is(public.public_shipment_get(public.public_link_hash((SELECT t FROM ctl_tok))) ->> 'status', 'ok', 'the token opens the page');
SELECT is(public.public_shipment_get(public.public_link_hash('not-a-real-token')) ->> 'status', 'not_found', 'a wrong token does not');
SELECT is(public.public_shipment_get(NULL) ->> 'status', 'not_found', 'nor a missing one');
SELECT is((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(public.public_shipment_get(public.public_link_hash((SELECT t FROM ctl_tok)))) k),
  ARRAY['carrier', 'client_name', 'delivered', 'item', 'shipment_status', 'status', 'tracking_number'],
  'the page gets only the client name, item, number, carrier and status');
SELECT is(public.public_shipment_get(public.public_link_hash((SELECT t FROM ctl_tok))) ->> 'client_name', 'CTL Alpha', 'with the client''s name');

-- ---------------------------------------------------------------- the client sets the number
SELECT is(public.public_shipment_set(public.public_link_hash((SELECT t FROM ctl_tok)), 'UPS', 'bad'), 'invalid', 'a too short number is refused');
SELECT is(public.public_shipment_set(public.public_link_hash((SELECT t FROM ctl_tok)), 'UPS', '<script>alert(1)</script>'), 'invalid', 'markup is refused');
SELECT is(public.public_shipment_set(public.public_link_hash((SELECT t FROM ctl_tok)), 'Pigeon', '1Z999AA10123456784'), 'invalid', 'an unknown carrier is refused');
SELECT is(public.public_shipment_set(public.public_link_hash('nope'), 'UPS', '1Z999AA10123456784'), 'not_found', 'a wrong token cannot set');
SELECT is(public.public_shipment_set(public.public_link_hash((SELECT t FROM ctl_tok)), 'UPS', '  1Z999AA10123456784 '), 'ok', 'a good number is accepted');
SELECT is((SELECT status || '/' || tracking_number || '/' || carrier FROM public.shipment_tracking WHERE id = 'b4700000-0000-4000-8000-0000000000b1'),
  'In transit/1Z999AA10123456784/UPS', 'it is saved, trimmed, and No tracking yet becomes In transit');
SELECT isnt((SELECT client_added_at FROM public.shipment_tracking WHERE id = 'b4700000-0000-4000-8000-0000000000b1'), NULL::timestamptz, 'and the shipment notes the client added it');
SELECT is((SELECT product_tracking FROM public.creator_productions WHERE id = 'b4700000-0000-4000-8000-0000000000a1'), 'UPS 1Z999AA10123456784', 'the creator tracking row follows');
SELECT is((SELECT footage_due FROM public.creator_productions WHERE id = 'b4700000-0000-4000-8000-0000000000a1'), NULL::date, 'footage due waits for an ETA');

-- ---------------------------------------------------------------- footage due follows the ETA
UPDATE public.shipment_tracking SET eta = '2026-12-20' WHERE id = 'b4700000-0000-4000-8000-0000000000b1';
SELECT is((SELECT footage_due FROM public.creator_productions WHERE id = 'b4700000-0000-4000-8000-0000000000a1'), '2026-12-25'::date, 'a number and an ETA set footage due to the ETA plus 5 days');
UPDATE public.shipment_tracking SET eta = '2026-12-22' WHERE id = 'b4700000-0000-4000-8000-0000000000b1';
SELECT is((SELECT footage_due FROM public.creator_productions WHERE id = 'b4700000-0000-4000-8000-0000000000a1'), '2026-12-25'::date, 'a later ETA change does not overwrite a footage due date that is already set');

SELECT * FROM finish();
ROLLBACK;
