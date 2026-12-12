begin;
select plan(8);
insert into auth.users (id, email) values ('fc000000-0000-4000-8000-000000000001', 'review@example.test');
insert into public.user_roles (user_id, role) values ('fc000000-0000-4000-8000-000000000001', 'client');
insert into public.clients (slug, name, status) values ('delivery-review', 'Review', 'active');
insert into public.client_members (user_id, client_slug) values ('fc000000-0000-4000-8000-000000000001', 'delivery-review');
insert into public.os_tasks (id, client_slug, title, status, clickup_task_id, clickup_list_id, is_asset)
values ('fc000000-0000-4000-8000-000000000002', 'delivery-review', 'Review cut', 'client review', 'review-clickup', 'review-list', true);
insert into public.os_task_versions (id, task_id, version_no, video_url)
values ('fc000000-0000-4000-8000-000000000003','fc000000-0000-4000-8000-000000000002',3,'https://example.test/v3');
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','fc000000-0000-4000-8000-000000000001',true);
select is(public.os_client_decide_version('fc000000-0000-4000-8000-000000000002','approved',null,
  'fc000000-0000-4000-8000-000000000003')->>'status','recorded','approval saved');
select is(public.os_client_decide_version('fc000000-0000-4000-8000-000000000002','approved',null,
  'fc000000-0000-4000-8000-000000000003')->>'status','unchanged','same approval remains idempotent');
select is((select count(*)::int from public.os_clickup_outbox where clickup_task_id='review-clickup' and kind='status'),1,
  'exactly one independent status update');
select is((select count(*)::int from public.os_clickup_outbox where clickup_task_id='review-clickup' and kind='decision'),1,
  'one decision delivery after approval retry');
select is((select payload from public.os_clickup_outbox where clickup_task_id='review-clickup' and kind='decision'),
  '{"review":true,"decision":"approved","version":3}'::jsonb,'no client identity or video URL in the payload');
select set_config('app.sync_source','clickup',true);
update public.os_tasks set status='client review' where clickup_task_id='review-clickup';
select set_config('app.sync_source','',true);
select is(public.os_client_decide('fc000000-0000-4000-8000-000000000002','changes_requested','Private feedback')->>'status',
  'recorded','subsequent change request saved');
select is((select count(*)::int from public.os_clickup_outbox where clickup_task_id='review-clickup' and kind='decision'
  and state='skipped'),1,'superseded delivery cancelled');
select is((select payload from public.os_clickup_outbox where clickup_task_id='review-clickup' and kind='decision' and state='queued'),
  '{"review":true,"decision":"changes_requested","version":null}'::jsonb,'request omits private feedback');
select * from finish();
rollback;
