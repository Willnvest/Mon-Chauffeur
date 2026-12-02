-- Tests du paiement (migration 012) : prix calculés côté serveur, droits accordés par événement Stripe vérifié
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
grant usage on schema t to service_role; grant execute on all functions in schema t to service_role;
grant select, insert, update on all tables in schema t to service_role;
\set SOPHIE '''00000000-0000-0000-0000-00000000000e'''
\set TOM    '''00000000-0000-0000-0000-00000000000b'''
\set ADMIN  '''00000000-0000-0000-0000-0000000000ad'''
set role authenticated;
select t.as_user(:ADMIN);
update plans set billing_enabled = true, active = true where key in ('pro', 'premium', 'activation');
insert into promotions (code, name, plan_key, kind, value, max_uses) values ('BIENVENUE50', 'Lancement', 'pro', 'percent', 50, 2), ('ESSAI30', 'Essai', null, 'free_days', 30, null);
select t.as_user(:SOPHIE);
select t.ok('paiement : formules affichées avec leurs prix', (select jsonb_array_length(public_plans()) >= 3 and public_plans()->1->>'month' is not null));
select t.throws('paiement : un utilisateur ne peut pas calculer un prix lui-même', format('select checkout_quote(%L, %L, %L)', :SOPHIE, 'pro', 'month'), 'permission');
select t.throws('paiement : un utilisateur ne peut pas s''accorder un droit', $$select stripe_apply('{"type":"checkout.session.completed"}')$$, 'permission');

reset role;
select price_month_cents as pro_month from plans where key = 'pro' \gset
select price_once_cents as act_once from plans where key = 'activation' \gset
set role service_role;
select t.ok('paiement : prix PRO mensuel = celui du centre de tarification', (select (q->>'amount_cents')::int = :pro_month and q->>'mode' = 'subscription' from checkout_quote(:SOPHIE, 'pro', 'month') q));
select t.ok('paiement : code promotion -50 %', (select (q->>'percent_off')::int = 50 from checkout_quote(:SOPHIE, 'pro', 'month', 'bienvenue50') q));
select t.ok('paiement : code 30 jours offerts → période d''essai', (select (q->>'trial_days')::int = 30 from checkout_quote(:SOPHIE, 'premium', 'year', 'ESSAI30') q));
select t.throws('paiement : code inconnu refusé', format('select checkout_quote(%L, %L, %L, %L)', :SOPHIE, 'pro', 'month', 'FAUX'), 'invalide');
select t.throws('paiement : période incohérente refusée', format('select checkout_quote(%L, %L, %L)', :SOPHIE, 'activation', 'month'), 'invalide');
select t.ok('paiement : activation payée une seule fois', (select (q->>'amount_cents')::int = :act_once and q->>'mode' = 'payment' from checkout_quote(:SOPHIE, 'activation', 'once') q));

-- Événement Stripe : paiement d'un abonnement PRO
\set EVT '''{"type":"checkout.session.completed","data":{"object":{"id":"cs_test_1","payment_status":"paid","amount_total":495,"customer":"cus_1","subscription":"sub_1","metadata":{"user_id":"00000000-0000-0000-0000-00000000000e","plan":"pro","period":"month","trial_days":"0","promotion_id":""}}}}'''
select t.ok('paiement : droit PRO accordé après paiement', stripe_apply(:EVT::jsonb) = 'droit accordé');
select t.ok('paiement : événement rejoué → aucun doublon', stripe_apply(:EVT::jsonb) = 'déjà traité' and (select count(*) = 1 from entitlements where stripe_subscription_id = 'sub_1'));
select t.ok('paiement : droit valable environ 1 mois', (select ends_at between now() + interval '30 days' and now() + interval '34 days' from entitlements where stripe_subscription_id = 'sub_1'));
reset role;
select t.ok('paiement : l''outil payant devient accessible', service_ok('pricing_grid', :SOPHIE) or not exists (select 1 from plan_services where plan_key = 'pro' and service_key = 'pricing_grid'));
set role service_role;
select t.ok('paiement : renouvellement mensuel prolonge le droit',
  stripe_apply(format('{"type":"invoice.paid","data":{"object":{"id":"in_2","subscription":"sub_1","billing_reason":"subscription_cycle","amount_paid":990,"lines":{"data":[{"period":{"end":%s}}]}}}}', extract(epoch from now() + interval '62 days')::bigint)::jsonb) = 'abonnement prolongé');
select t.ok('paiement : date de fin repoussée après renouvellement', (select ends_at > now() + interval '60 days' from entitlements where stripe_subscription_id = 'sub_1'));
select t.ok('paiement : résiliation → droit terminé',
  stripe_apply('{"type":"customer.subscription.deleted","data":{"object":{"id":"sub_1"}}}'::jsonb) = 'abonnement terminé');
select t.ok('paiement : plus d''accès après résiliation', (select ends_at <= now() + interval '1 minute' from entitlements where stripe_subscription_id = 'sub_1'));
select t.ok('paiement : paiement non abouti → aucun droit',
  stripe_apply('{"type":"checkout.session.completed","data":{"object":{"id":"cs_2","payment_status":"unpaid","metadata":{"user_id":"00000000-0000-0000-0000-00000000000b","plan":"premium","period":"month"}}}}'::jsonb) = 'en attente de paiement');
reset role;
set role authenticated;
select t.as_user(:SOPHIE);
select t.ok('paiement : chacun voit ses paiements', (select count(*) = 2 from payments));
select t.as_user(:TOM);
select t.ok('paiement : paiements des autres invisibles', (select count(*) = 0 from payments));
select t.throws('paiement : identifiants Stripe inaccessibles', 'select * from stripe_customers', 'permission');
reset role;
-- remise en état
update plans set billing_enabled = true where key in ('pro', 'premium', 'activation');
