BEGIN;
SELECT plan(12);

INSERT INTO auth.users (id, email) VALUES
  ('e7180000-0000-4000-8000-000000000001', 'clickup-one@example.test'),
  ('e7180000-0000-4000-8000-000000000002', 'clickup-two@example.test');

SELECT ok(
  NOT has_table_privilege('anon', 'public.os_clickup_connections', 'SELECT')
  AND NOT has_table_privilege('authenticated', 'public.os_clickup_connections', 'SELECT'),
  'browser roles cannot read connection records');
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.os_clickup_connect(uuid,text,text,text)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.os_clickup_connect(uuid,text,text,text)', 'EXECUTE'),
  'browser roles cannot create or replace a connection');
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.os_clickup_disconnect(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.os_clickup_disconnect(uuid)', 'EXECUTE'),
  'browser roles cannot disconnect an account');
SELECT ok(
  NOT has_function_privilege('authenticated', 'public.os_clickup_token_for_actor(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.os_clickup_token_for_actor(uuid)', 'EXECUTE'),
  'browser roles cannot request a Vault credential');

SET LOCAL ROLE service_role;
SELECT is((SELECT clickup_username FROM public.os_clickup_connect(
  'e7180000-0000-4000-8000-000000000001', 'fixture-first', '101', 'Ada')),
  'Ada', 'connect returns the verified account metadata');
SELECT ok((SELECT token = 'fixture-first' FROM public.os_clickup_token_for_actor(
  'e7180000-0000-4000-8000-000000000001')), 'worker can load the actor credential');
SELECT is((SELECT count(*)::int FROM public.os_clickup_token_for_actor(
  'e7180000-0000-4000-8000-000000000002')), 0, 'unconnected actor has no credential');
CREATE TEMP TABLE original_secret AS SELECT secret_id FROM public.os_clickup_connections
  WHERE user_id = 'e7180000-0000-4000-8000-000000000001';
SELECT is((SELECT clickup_user_id FROM public.os_clickup_connect(
  'e7180000-0000-4000-8000-000000000001', 'fixture-replacement', '999', 'Eve')),
  '999', 'replacement updates the verified account metadata');
SELECT ok((SELECT token = 'fixture-replacement' FROM public.os_clickup_token_for_actor(
  'e7180000-0000-4000-8000-000000000001')), 'worker receives the replacement credential');
SELECT is((SELECT secret_id FROM public.os_clickup_connections
  WHERE user_id = 'e7180000-0000-4000-8000-000000000001'),
  (SELECT secret_id FROM original_secret), 'replacement reuses the Vault row');
SELECT public.os_clickup_disconnect('e7180000-0000-4000-8000-000000000001');
SELECT is((SELECT count(*)::int FROM public.os_clickup_token_for_actor(
  'e7180000-0000-4000-8000-000000000001')), 0, 'disconnect removes the credential from worker access');
RESET ROLE;
SELECT is((SELECT count(*)::int FROM vault.secrets WHERE id = (SELECT secret_id FROM original_secret)),
  0, 'disconnect deletes the encrypted Vault row');

SELECT * FROM finish();
ROLLBACK;
