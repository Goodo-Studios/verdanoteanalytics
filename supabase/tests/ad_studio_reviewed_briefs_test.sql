BEGIN;
SELECT plan(6);

INSERT INTO auth.users (id, email)
VALUES ('ef140000-0000-4000-8000-000000000001', 'studio-review@example.test');
INSERT INTO public.ad_accounts (id, name) VALUES ('act_studio_review_fixture', 'Studio Review Fixture');
INSERT INTO public.inspiration_items (id, user_id, title)
VALUES ('ef140000-0000-4000-8000-000000000002', 'ef140000-0000-4000-8000-000000000001', 'Vault source');
INSERT INTO public.briefs (id, account_id, name, vault_item_id, ad_studio_reference_ids, content)
VALUES (
  'ef140000-0000-4000-8000-000000000003', 'act_studio_review_fixture', 'Reviewed draft',
  'ef140000-0000-4000-8000-000000000002', ARRAY['ef140000-0000-4000-8000-000000000004'::uuid],
  '{"brief":"Edited copy"}'
);

SELECT is((SELECT cardinality(ad_studio_reference_ids) FROM public.briefs
  WHERE id = 'ef140000-0000-4000-8000-000000000003'), 1, 'draft saves the selected client reference IDs');
SELECT lives_ok($$
  INSERT INTO public.ad_studio_generations (account_id, user_id, kind, model, success)
  VALUES ('act_studio_review_fixture', 'ef140000-0000-4000-8000-000000000001', 'rewrite', 'fixture-model', true)
$$, 'a brief rewrite can be logged');

INSERT INTO public.ad_studio_generations (account_id, user_id, kind, model, success, brief_id)
VALUES (
  'act_studio_review_fixture', 'ef140000-0000-4000-8000-000000000001', 'generate', 'fixture-model', true,
  'ef140000-0000-4000-8000-000000000003'
);

SELECT is((SELECT b.content ->> 'brief' FROM public.ad_studio_generations g
  JOIN public.briefs b ON b.id = g.brief_id WHERE g.account_id = 'act_studio_review_fixture'),
  'Edited copy', 'generation links to the saved brief');
UPDATE public.briefs SET is_shared = true WHERE id = 'ef140000-0000-4000-8000-000000000003';
SELECT ok((SELECT shared.vault_item_id IS NULL AND shared.ad_studio_reference_ids IS NULL
  FROM public.briefs b CROSS JOIN LATERAL public.get_shared_brief(b.share_token) shared
  WHERE b.id = 'ef140000-0000-4000-8000-000000000003'),
  'shared brief omits private Vault and product reference IDs');
DELETE FROM public.inspiration_items WHERE id = 'ef140000-0000-4000-8000-000000000002';
SELECT ok((SELECT vault_item_id IS NULL FROM public.briefs WHERE id = 'ef140000-0000-4000-8000-000000000003'),
  'deleting the Vault source preserves the draft');
DELETE FROM public.briefs WHERE id = 'ef140000-0000-4000-8000-000000000003';
SELECT ok((SELECT brief_id IS NULL FROM public.ad_studio_generations WHERE account_id = 'act_studio_review_fixture' AND kind = 'generate'),
  'deleting the brief preserves the generation record');

SELECT * FROM finish();
ROLLBACK;
