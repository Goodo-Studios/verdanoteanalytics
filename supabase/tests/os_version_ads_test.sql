begin;
select plan(25);
insert into auth.users(id, email) values
 ('ad000000-0000-4000-8000-000000000001','adstaff@example.test'),
 ('ad000000-0000-4000-8000-000000000002','adclient@example.test');
insert into public.user_roles(user_id,role) values
 ('ad000000-0000-4000-8000-000000000001','employee'),
 ('ad000000-0000-4000-8000-000000000002','client');
insert into public.clients(slug,name,status) values ('va-one','One','active'),('va-two','Two','active');
insert into public.ad_accounts(id,name) values ('act_va1','VA1'),('act_va2','VA2');
insert into public.client_ad_accounts(account_id,client_slug) values ('act_va1','va-one'),('act_va2','va-two');
insert into public.creatives(ad_id,account_id,ad_name,unique_code) values
 ('va-live','act_va1','Final cut','VA222'),
 ('va-ad1','act_va1','Cut one','VA111'),('va-ad2','act_va1','Cut two','VA111'),('va-ad3','act_va2','Other','VA111');
insert into public.os_tasks(id,client_slug,title,status) values
 ('aa000000-0000-4000-8000-000000000002','va-one','Second task','client review'),
 ('aa000000-0000-4000-8000-000000000003','va-one','Legacy task','client review'),
 ('aa000000-0000-4000-8000-000000000001','va-one','First task','client review');
insert into public.os_task_versions(id,task_id,version_no,video_url) values
 ('ab000000-0000-4000-8000-000000000003','aa000000-0000-4000-8000-000000000002',1,'https://air.inc/a/three'),
 ('ab000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000001',1,'https://air.inc/a/one'),
 ('ab000000-0000-4000-8000-000000000002','aa000000-0000-4000-8000-000000000001',2,'https://air.inc/a/two');
insert into public.os_task_client_decisions(id,task_id,client_slug,decision,decided_by,decided_by_label,approved_version_id)
 values ('ac000000-0000-4000-8000-000000000001','aa000000-0000-4000-8000-000000000001','va-one','approved',
 'ad000000-0000-4000-8000-000000000002','Test client','ab000000-0000-4000-8000-000000000001');

insert into public.client_members(user_id,client_slug) values ('ad000000-0000-4000-8000-000000000002','va-one');
set local role authenticated;
select set_config('request.jwt.claim.sub','ad000000-0000-4000-8000-000000000002',true);
select throws_ok($$select public.os_client_decide_version('aa000000-0000-4000-8000-000000000002','approved',null,'ab000000-0000-4000-8000-000000000001')$$,'22023',null,'reject version of another task');
select is(public.os_client_decide_version('aa000000-0000-4000-8000-000000000002','approved',null,'ab000000-0000-4000-8000-000000000003')->>'status','recorded','client approves specific cut');
select is(public.os_client_decide_version('aa000000-0000-4000-8000-000000000002','approved',null,'ab000000-0000-4000-8000-000000000003')->>'status','unchanged','approval retry');
select is((select c->'decision'->>'approved_version_no' from public.os_client_task_cards() c where c->>'id'='aa000000-0000-4000-8000-000000000002'),'1','version survives client reload');
select is(public.os_client_decide('aa000000-0000-4000-8000-000000000003','approved',null)->>'status','recorded','legacy approval works');
select set_config('request.jwt.claim.sub','ad000000-0000-4000-8000-000000000001',true);
select is((public.os_version_ad_review('ab000000-0000-4000-8000-000000000003')->>'decision')::uuid,
  (select id from public.os_task_client_decisions where task_id='aa000000-0000-4000-8000-000000000002'),
  'the approval reaches staff on the exact cut');
select lives_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000003',
  (public.os_version_ad_review('ab000000-0000-4000-8000-000000000003')->>'decision')::uuid,'va-live')$$,
  'confirm an ad for the cut just approved by the client');
select is(public.os_version_ad_review('ab000000-0000-4000-8000-000000000003')#>>'{links,0,id}',
  'va-live','the correct ad survives a reload');
select is(public.os_ad_version('act_va1','va-live')->>'url','https://air.inc/a/three','ad leads back to approved cut');
select is(public.os_ad_version('act_va1','va-live')->>'task','Second task','reverse link shows the source task');
select is(public.os_ad_version('act_va2','va-live'),null::jsonb,'wrong account cannot resolve the ad');
select throws_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001',
  'ac000000-0000-4000-8000-000000000001','va-live')$$,'23505',null,'another cut cannot silently claim that ad');
select is(public.os_version_ad_review('ab000000-0000-4000-8000-000000000001')->'links','[]'::jsonb,'unlinked approval');
select is(jsonb_array_length(public.os_version_ad_review('ab000000-0000-4000-8000-000000000001','VA111')->'matches'),2,'only own client matches');
select throws_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000002','ac000000-0000-4000-8000-000000000001','va-ad1')$$,'22023',null,'wrong cut refused');
select throws_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000001','va-ad3')$$,'22023',null,'other account refused');
select throws_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000001','missing')$$,'22023',null,'missing ad refused');
select lives_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000001','va-ad1')$$,'first link');
select lives_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000001','va-ad1')$$,'safe retry');
select lives_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000001','va-ad2')$$,'second link');
select is(jsonb_array_length(public.os_version_ad_review('ab000000-0000-4000-8000-000000000001')->'links'),2,'two linked ads');
select set_config('request.jwt.claim.sub','ad000000-0000-4000-8000-000000000002',true);
select throws_ok($$select public.os_version_ad_review('ab000000-0000-4000-8000-000000000001')$$,'42501',null,'client cannot search ads');
select throws_ok($$select public.os_confirm_version_ad('ab000000-0000-4000-8000-000000000001','ac000000-0000-4000-8000-000000000001','va-ad1')$$,'42501',null,'client cannot confirm');
select throws_ok($$select * from public.os_version_ads$$,'42501',null,'client cannot read links');
select throws_ok($$select public.os_ad_version('act_va1','va-live')$$,'42501',null,'client cannot resolve private links');
select * from finish();
rollback;
