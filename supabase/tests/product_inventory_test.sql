-- Studio inventory (migration 20261212144702, US-026): bins, the per-client product list, client
-- products at the studio, and the new prop columns.
--
-- Run with the local stack (requires Docker):  supabase test db
--
-- Who is who (all made up): a client login, an employee and a builder. Nothing here is for
-- clients: what Goodo holds and where is staff-only, so no client reads any of it.

BEGIN;
SELECT plan(44);

-- ---------------------------------------------------------------- fixtures
INSERT INTO auth.users (id, email) VALUES
  ('a2600000-0000-4000-8000-000000000001', 'inv26-client@example.test'),
  ('a2600000-0000-4000-8000-000000000002', 'inv26-employee@example.test'),
  ('a2600000-0000-4000-8000-000000000003', 'inv26-builder@example.test');
INSERT INTO public.user_roles (user_id, role) VALUES
  ('a2600000-0000-4000-8000-000000000001', 'client'),
  ('a2600000-0000-4000-8000-000000000002', 'employee'),
  ('a2600000-0000-4000-8000-000000000003', 'builder');
INSERT INTO public.clients (slug, name, status, origin, does_creators, does_production) VALUES
  ('a26-bear', 'A26 Bear', 'active', 'manual', true, true);
INSERT INTO public.client_members (user_id, client_slug) VALUES ('a2600000-0000-4000-8000-000000000001', 'a26-bear');
INSERT INTO public.storage_bins (id, code) VALUES ('a2600000-0000-4000-8000-0000000000b1', 'A26-B1');
INSERT INTO public.client_products (id, client_slug, name) VALUES ('a2600000-0000-4000-8000-0000000000c1', 'a26-bear', 'A26 Velvet');
INSERT INTO public.product_inventory (id, client_product_id, bin_id, quantity) VALUES
  ('a2600000-0000-4000-8000-0000000000d1', 'a2600000-0000-4000-8000-0000000000c1', 'a2600000-0000-4000-8000-0000000000b1', 2);
INSERT INTO public.props (id, name, at_studio) VALUES ('a2600000-0000-4000-8000-0000000000e1', 'A26 Lamp', true);

-- ---------------------------------------------------------------- shape (1-6)
SELECT has_table('public', 'storage_bins', 'storage_bins exists');
SELECT has_table('public', 'client_products', 'client_products exists');
SELECT has_table('public', 'product_inventory', 'product_inventory exists');
SELECT columns_are('public', 'client_products', ARRAY['id', 'client_slug', 'name', 'active', 'created_at', 'updated_at'], 'client_products has the shape US-004 reuses');
SELECT is((SELECT quantity FROM public.props WHERE id = 'a2600000-0000-4000-8000-0000000000e1'), 1, 'an existing prop gets quantity 1');
SELECT is((SELECT public FROM storage.buckets WHERE id = 'inventory-photos'), false, 'the inventory photo bucket is private');

-- ---------------------------------------------------------------- anon (7-9)
SET LOCAL role anon;
SELECT throws_ok($$SELECT count(*) FROM public.storage_bins$$, '42501', NULL, 'anon cannot read bins');
SELECT throws_ok($$SELECT count(*) FROM public.product_inventory$$, '42501', NULL, 'anon cannot read product inventory');
SELECT throws_ok($$SELECT public.save_storage_bin(NULL, 'X1')$$, '42501', NULL, 'anon cannot call save_storage_bin');
RESET role;

-- ---------------------------------------------------------------- client wall (10-20)
SET LOCAL role authenticated;
SELECT set_config('request.jwt.claim.sub', 'a2600000-0000-4000-8000-000000000001', true);
SELECT is((SELECT count(*)::int FROM public.storage_bins), 0, 'a client reads no bins');
SELECT is((SELECT count(*)::int FROM public.client_products), 0, 'a client reads no client products, not even its own');
SELECT is((SELECT count(*)::int FROM public.product_inventory), 0, 'a client reads no product inventory');
SELECT throws_ok($$INSERT INTO public.storage_bins (code) VALUES ('CLIENT')$$, '42501', NULL, 'a client cannot write bins directly');
SELECT throws_ok($$UPDATE public.product_inventory SET quantity = 0$$, '42501', NULL, 'a client cannot change inventory directly');
SELECT throws_ok($$SELECT public.save_storage_bin(NULL, 'X1')$$, '42501', NULL, 'a client is refused save_storage_bin');
SELECT throws_ok($$SELECT public.save_client_product(NULL, 'a26-bear', 'Mine')$$, '42501', NULL, 'a client is refused save_client_product');
SELECT throws_ok($$SELECT public.save_product_inventory(NULL, 'a2600000-0000-4000-8000-0000000000c1')$$, '42501', NULL, 'a client is refused save_product_inventory');
SELECT throws_ok($$SELECT public.mark_inventory_item('product', 'a2600000-0000-4000-8000-0000000000d1', 'Kept')$$, '42501', NULL, 'a client is refused mark_inventory_item');
SELECT throws_ok($$SELECT public.move_inventory_item('prop', 'a2600000-0000-4000-8000-0000000000e1', NULL)$$, '42501', NULL, 'a client is refused move_inventory_item');
SELECT throws_ok($$SELECT public.set_prop_inventory('a2600000-0000-4000-8000-0000000000e1', 3)$$, '42501', NULL, 'a client is refused set_prop_inventory');

-- ---------------------------------------------------------------- employee (21-43)
SELECT set_config('request.jwt.claim.sub', 'a2600000-0000-4000-8000-000000000002', true);
SELECT is((SELECT count(*)::int FROM public.product_inventory WHERE id = 'a2600000-0000-4000-8000-0000000000d1'), 1, 'staff read product inventory, and nothing the client tried was saved');

-- bins
SELECT is((public.save_storage_bin(NULL, ' a26-b2 ', 'shelf', ' Back room '))->>'code', 'A26-B2', 'staff add a bin; the label is trimmed and upper case');
SELECT throws_ok($$SELECT public.save_storage_bin(NULL, 'a26-b2')$$, '23505', NULL, 'a second bin with the same label (any case) is refused');
SELECT throws_ok($$SELECT public.save_storage_bin(NULL, '   ')$$, '22023', NULL, 'a blank label is refused');
SELECT throws_ok($$SELECT public.save_storage_bin(NULL, 'A26-B3', 'drawer')$$, '22023', NULL, 'an unknown bin type is refused');

-- client products
SELECT is((public.save_client_product(NULL, 'a26-bear', ' A26 Napper '))->>'name', 'A26 Napper', 'staff add a product to a client''s list');
SELECT is((public.save_client_product(NULL, 'a26-bear', 'a26 velvet'))->>'id', 'a2600000-0000-4000-8000-0000000000c1', 'adding a name the client already has returns that product');
SELECT lives_ok($$SELECT public.save_client_product('a2600000-0000-4000-8000-0000000000c1', 'a26-bear', 'A26 Velvet', false)$$, 'staff retire a product');
SELECT is((public.save_client_product(NULL, 'a26-bear', 'A26 VELVET'))->>'active', 'true', 'adding a retired product''s name brings it back');
SELECT throws_ok($$SELECT public.save_client_product(NULL, 'no-such-client', 'X')$$, 'P0002', NULL, 'a product for an unknown client is refused');

-- product inventory
SELECT is((public.save_product_inventory(NULL, 'a2600000-0000-4000-8000-0000000000c1', 'a2600000-0000-4000-8000-0000000000b1', 3, 'New'))->>'received_on', current_date::text, 'a new stock line is received today unless a date is given');
SELECT throws_ok($$SELECT public.save_product_inventory(NULL, 'a2600000-0000-4000-8000-0000000000c1', NULL, -1)$$, '22023', NULL, 'a negative quantity is refused');
SELECT throws_ok($$SELECT public.save_product_inventory(NULL, 'a2600000-0000-4000-8000-0000000000c1', NULL, 1, 'Broken')$$, '22023', NULL, 'an unknown condition is refused');
SELECT is((public.mark_inventory_item('product', 'a2600000-0000-4000-8000-0000000000d1', 'Used up'))->>'outcome', 'Used up', 'a product can be marked Used up');
SELECT is((public.mark_inventory_item('product', 'a2600000-0000-4000-8000-0000000000d1', 'here'))->>'outcome', NULL, 'here clears the outcome');
SELECT isnt((SELECT checked_at FROM public.product_inventory WHERE id = 'a2600000-0000-4000-8000-0000000000d1'), NULL, 'marking records when it was checked');

-- props: bin text and bin link stay in step
SELECT is((public.create_prop('A26 Vase', p_bin_number => ' a26-b9 ', p_at_studio => true))->>'bin_number', 'A26-B9', 'typing a new bin number on a prop makes that bin');
SELECT is((SELECT b.code FROM public.props p JOIN public.storage_bins b ON b.id = p.bin_id WHERE p.name = 'A26 Vase'), 'A26-B9', 'the prop is linked to the bin it named');
SELECT is((public.move_inventory_item('prop', 'a2600000-0000-4000-8000-0000000000e1', 'a2600000-0000-4000-8000-0000000000b1'))->>'bin_number', 'A26-B1', 'moving a prop into a bin sets its bin number');
SELECT throws_ok($$SELECT public.mark_inventory_item('prop', 'a2600000-0000-4000-8000-0000000000e1', 'Used up')$$, '22023', NULL, 'Used up is for products, not props');
SELECT is((public.mark_inventory_item('prop', 'a2600000-0000-4000-8000-0000000000e1', 'Thrown away'))->>'at_studio', 'false', 'a prop marked gone is no longer at the studio');
SELECT is((public.set_prop_inventory('a2600000-0000-4000-8000-0000000000e1', 4, 'Worn'))->>'quantity', '4', 'staff set a prop''s quantity and condition');

-- builder can rename a bin and the props follow
SELECT set_config('request.jwt.claim.sub', 'a2600000-0000-4000-8000-000000000003', true);
SELECT lives_ok($$SELECT public.save_storage_bin('a2600000-0000-4000-8000-0000000000b1', 'A26-B1X')$$, 'a builder renames a bin');
RESET role;

SELECT is((SELECT bin_number FROM public.props WHERE id = 'a2600000-0000-4000-8000-0000000000e1'), 'A26-B1X', 'renaming a bin updates the bin number on its props');

SELECT * FROM finish();
ROLLBACK;
