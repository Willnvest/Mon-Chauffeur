-- Tests des outils professionnels (migration 010)
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
\set KARIM  '''00000000-0000-0000-0000-00000000000d'''
\set SOPHIE '''00000000-0000-0000-0000-00000000000e'''
\set LEA    '''00000000-0000-0000-0000-00000000000a'''
\set TOM    '''00000000-0000-0000-0000-00000000000b'''
\set ADMIN  '''00000000-0000-0000-0000-0000000000ad'''
set role authenticated;
select t.as_user(:ADMIN);
update platform_services set enabled = true, billing_enabled = false where key in ('pricing_grid','quotes','pro_page','loyalty','automations','einvoicing');
update entitlements set revoked_at = now() where user_id = :SOPHIE and revoked_at is null;

-- ---------- Grille tarifaire
select t.as_user(:KARIM);
insert into driver_pricing (driver_id, base_fare, per_km, per_min, minimum_fare, night_pct) values (auth.uid(), 5, 1.8, 0.4, 15, 20);
insert into driver_flat_rates (driver_id, label, price, position) values (auth.uid(), 'Gare Saint-Charles → Aéroport', 60, 1), (auth.uid(), 'Marseille → Aix-en-Provence', 75, 2);
select t.ok('grille : tarifs et forfaits enregistrés', (select count(*) = 2 from driver_flat_rates) and (select per_km = 1.8 from driver_pricing));
select t.throws('grille : valeurs aberrantes refusées', $$update driver_pricing set per_km = 500$$, 'check');
select t.as_user(:LEA);
select t.ok('grille : privée (le client ne lit pas la table)', (select count(*) = 0 from driver_flat_rates));
-- service payant sans formule : écriture bloquée
select t.as_user(:ADMIN);
update platform_services set billing_enabled = true where key = 'pricing_grid';
select t.as_user(:SOPHIE);
select t.throws('grille : service payant sans formule → refusé',
  $$insert into driver_flat_rates (driver_id, label, price) values (auth.uid(), 'Test', 10)$$, 'row-level security');
select t.as_user(:ADMIN);
select admin_grant(array['00000000-0000-0000-0000-00000000000e']::uuid[], 'premium', 30, 'trial', 'essai');
insert into plan_services (plan_key, service_key) values ('premium', 'pricing_grid') on conflict do nothing;
select t.as_user(:SOPHIE);
insert into driver_flat_rates (driver_id, label, price) values (auth.uid(), 'Essai PREMIUM', 10);
select t.ok('grille : accessible avec un essai PREMIUM offert', (select count(*) = 1 from driver_flat_rates));
select t.as_user(:ADMIN);
update platform_services set billing_enabled = false where key = 'pricing_grid';

-- ---------- Devis
select t.as_user(:KARIM);
insert into quotes (driver_id, client_id, pickup_address, dropoff_address, pickup_at, passengers, amount_ttc, valid_until, details)
values (auth.uid(), :LEA, 'Hôtel Intercontinental', 'Aéroport Marseille Provence', now() + interval '12 days', 3, 85, current_date + 15, 'Accueil pancarte, 3 valises');
select t.throws('devis : impossible pour une personne hors contacts',
  format('insert into quotes (driver_id, client_id, pickup_address, dropoff_address, pickup_at, amount_ttc, valid_until) values (auth.uid(), %L, %L, %L, now() + interval %L, 10, current_date + 5)', :SOPHIE, 'Gare', 'Port', '1 day'), 'row-level security');
update quotes set amount_ttc = 80 where pickup_address = 'Hôtel Intercontinental';
select t.as_user(:LEA);
select t.ok('devis : brouillon invisible pour le client', (select count(*) = 0 from quotes));
select t.as_user(:KARIM);
select send_quote((select id from quotes where pickup_address = 'Hôtel Intercontinental')) as qnum \gset
select t.ok('devis : numéroté à l''envoi (D-année-0001)', :'qnum' ~ '^D-20[0-9]{2}-0001$');
update quotes set amount_ttc = 10 where pickup_address = 'Hôtel Intercontinental';
select t.ok('devis : non modifiable après envoi', (select amount_ttc = 80 from quotes where pickup_address = 'Hôtel Intercontinental'));
select t.throws('devis : envoi unique', $$select send_quote((select id from quotes where pickup_address = 'Hôtel Intercontinental'))$$, 'déjà');
select t.as_user(:TOM);
select t.ok('devis : invisible pour un autre client', (select count(*) = 0 from quotes));
select t.as_user(:LEA);
select t.ok('devis : reçu par le client avec son nom', (select client_name like 'Léa%' and status = 'sent' and amount_ttc = 80 from quotes));
select answer_quote((select id from quotes where pickup_address = 'Hôtel Intercontinental'), true, '0600000002') as bk \gset
select t.ok('devis accepté → demande de course créée au prix du devis',
  (select status = 'pending' and price = 80 and passengers = 3 and notes like 'Devis D-%accepté%' from bookings where id = :'bk'));
select t.ok('devis : statut accepté et lié à la course', (select status = 'accepted' and booking_id = :'bk' from quotes where pickup_address = 'Hôtel Intercontinental'));
select t.throws('devis : réponse unique', $$select answer_quote((select id from quotes where pickup_address = 'Hôtel Intercontinental'), false)$$, 'n''attend plus');
-- devis expiré
select t.as_user(:KARIM);
insert into quotes (driver_id, client_id, pickup_address, dropoff_address, pickup_at, amount_ttc, valid_until) values (auth.uid(), :LEA, 'Vieux-Port', 'Cassis', now() + interval '20 days', 70, current_date + 1);
select send_quote((select id from quotes where pickup_address = 'Vieux-Port'));
reset role;
set session_replication_role = replica; update quotes set valid_until = current_date - 1 where pickup_address = 'Vieux-Port'; set session_replication_role = origin;
set role authenticated;
select t.as_user(:LEA);
select t.throws('devis : expiré, ne peut plus être accepté', $$select answer_quote((select id from quotes where pickup_address = 'Vieux-Port'), true, '0600000002')$$, 'expiré');
select answer_quote((select id from quotes where pickup_address = 'Vieux-Port'), false, null, 'Trop cher');
select t.ok('devis : refus avec motif', (select status = 'refused' and refusal_reason = 'Trop cher' from quotes where pickup_address = 'Vieux-Port'));

-- ---------- Fidélité
select t.as_user(:KARIM);
insert into loyalty_programs (driver_id, enabled, rides_required, reward_type, reward_value) values (auth.uid(), true, 2, 'percent', 10);
select t.throws('fidélité : pourcentage limité à 100 %', $$update loyalty_programs set reward_value = 150$$, 'check');
reset role;
select count(*) as lea_done from bookings where driver_id = :KARIM and client_id = :LEA and status = 'completed' \gset
set role authenticated;
select t.as_user(:LEA);
select t.ok('fidélité : progression visible par le client',
  (select (s->>'enabled')::boolean and (s->>'rides_required')::int = 2 and (s->>'progress')::int = least(:lea_done, 2) from loyalty_status(:KARIM, auth.uid()) s));
select t.as_user(:SOPHIE);
select t.throws('fidélité : progression d''un autre client inaccessible', format('select loyalty_status(%L, %L)', :KARIM, :LEA), 'Permission');
-- 2 courses terminées pour Tom → récompense
select t.as_user(:KARIM);
select t.as_user(:TOM);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
select auth.uid(), :KARIM, 'Fidèle ' || g, 'Gare', now() + g * interval '1 day' + interval '30 days', '0611111111' from generate_series(1, 3) g;
select t.as_user(:KARIM);
update bookings set status = 'accepted', price = 40 where pickup_address like 'Fidèle %';
update bookings set status = 'completed' where pickup_address in ('Fidèle 1', 'Fidèle 2');
reset role;
select count(*) as tom_done from bookings where driver_id = :KARIM and client_id = :TOM and status = 'completed' \gset
set role authenticated;
select t.as_user(:KARIM);
select t.ok('fidélité : récompense disponible après 2 courses', (select (loyalty_status(auth.uid(), :TOM)->>'reward_available')::boolean));
select redeem_loyalty((select id from bookings where pickup_address = 'Fidèle 3')) as disc \gset
select t.ok('fidélité : -10 % appliqué sur la course suivante', :'disc'::numeric = 4 and (select price = 36 and driver_message like '%Récompense fidélité%' from bookings where pickup_address = 'Fidèle 3'));
select t.throws('fidélité : une seule récompense par course', $$select redeem_loyalty((select id from bookings where pickup_address = 'Fidèle 3'))$$, 'déjà');
select t.ok('fidélité : compteur remis à zéro après usage',
  (select (s->>'progress')::int = greatest(:tom_done - 2, 0) and (s->>'rewards_used')::int = 1 from loyalty_status(auth.uid(), :TOM) s));

-- ---------- Page professionnelle
select t.ok('page pro : désactivée par défaut', (select (get_driver_pro_page(public_code)->>'enabled')::boolean = false from drivers where id = auth.uid()));
update drivers set pro_page_enabled = true, pro_show_prices = true, pro_zone = 'Marseille et aéroport' where id = auth.uid();
reset role;
select public_code as kcode from drivers where id = :KARIM \gset
set role anon;
select t.ok('page pro : publique (sans compte) avec forfaits, zone et fidélité',
  (select (p->>'enabled')::boolean and p->>'zone' = 'Marseille et aéroport' and jsonb_array_length(p->'prices'->'flat') = 2
     and (p->'loyalty'->>'rides_required')::int = 2 and p->'prices'->'grid'->>'per_km' = '1.80' from get_driver_pro_page(:'kcode') p),
  (select get_driver_pro_page(:'kcode')::text));
select t.ok('page pro : aucune donnée privée exposée (téléphone, SIRET, adresse)',
  (select p::text !~ '0600000001|siret|address' from get_driver_pro_page(:'kcode') p));
select t.ok('page pro : code inconnu → rien', get_driver_pro_page('ZZZZZZZ') is null);
reset role;

-- ---------- Automatisations
set role authenticated;
select t.as_user(:TOM);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, 'Rappel dans 1 h', 'Gare', now() + interval '60 minutes', '0611111111');
select t.as_user(:KARIM);
update bookings set status = 'accepted', price = 25 where pickup_address = 'Rappel dans 1 h';
reset role;
select t.as_user(null);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone, status)
values (:TOM, :KARIM, 'Oubliée', 'Gare', now() + interval '1 day', '0611111111', 'pending');
update bookings set pickup_at = now() - interval '3 hours' where pickup_address = 'Oubliée';
update drivers set status = 'online' where id = :SOPHIE;
set session_replication_role = replica; update drivers set status_updated_at = now() - interval '13 hours' where id = :SOPHIE; set session_replication_role = origin;
select run_automations() as r1 \gset
select t.ok('automatisations : rappel 1 h avant la course', exists (select 1 from automation_log l join bookings b on b.id::text = l.ref where l.kind = 'reminder' and b.pickup_address = 'Rappel dans 1 h'));
select t.ok('automatisations : demande oubliée clôturée et le client prévenu', (select status = 'refused' and driver_message like '%expirée%' from bookings where pickup_address = 'Oubliée'));
select t.ok('automatisations : statut « en ligne » oublié repassé hors ligne', (select status = 'offline' from drivers where id = :SOPHIE));
select t.ok('automatisations : un rappel n''est jamais envoyé deux fois', (select (run_automations()->>'reminders')::int = 0));
select t.ok('automatisations : réservées au système', not has_function_privilege('authenticated', 'public.run_automations()', 'execute'));
-- remise en état pour les tests suivants
delete from bookings where pickup_address in ('Rappel dans 1 h', 'Oubliée', 'Fidèle 3');
delete from loyalty_redemptions;
