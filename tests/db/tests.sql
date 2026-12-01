-- Tests de la base : droits (RLS), règles métier, facturation.
-- Exécuter via tests/db/run.sh — chaque échec interrompt le script.
\set ON_ERROR_STOP on
set client_min_messages = warning;

create schema t;
grant usage on schema t to anon, authenticated;
create table t.results (name text, ok boolean, info text);
grant all on t.results to anon, authenticated;

create function t.ok(name text, cond boolean, info text default null) returns void
language plpgsql as $$
begin
  insert into t.results values (name, coalesce(cond,false), info);
  if not coalesce(cond,false) then raise exception 'ÉCHEC : % (%)', name, info; end if;
end $$;

create function t.throws(name text, stmt text, pattern text default null) returns void
language plpgsql as $$
declare msg text;
begin
  begin
    execute stmt;
  exception when others then
    msg := sqlerrm;
    if pattern is null or msg ilike '%' || pattern || '%' then
      insert into t.results values (name, true, msg);
      return;
    end if;
    insert into t.results values (name, false, msg);
    raise exception 'ÉCHEC : % — erreur inattendue : %', name, msg;
  end;
  insert into t.results values (name, false, 'aucune erreur');
  raise exception 'ÉCHEC : % — une erreur était attendue', name;
end $$;
grant execute on all functions in schema t to anon, authenticated;

create function t.as_user(u uuid) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(u::text,''), false); end $$;
grant execute on function t.as_user(uuid) to anon, authenticated;

-- Comptes de test
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-00000000000d','karim@test.fr','{"role":"driver","first_name":"Karim","last_name":"Benali","phone":"0600000001"}'),
 ('00000000-0000-0000-0000-00000000000e','sophie@test.fr','{"role":"driver","first_name":"Sophie","last_name":"Laurent"}'),
 ('00000000-0000-0000-0000-00000000000a','lea@test.fr','{"role":"client","first_name":"Léa","last_name":"Martin","phone":"0600000002"}'),
 ('00000000-0000-0000-0000-00000000000b','tom@test.fr','{"role":"client","first_name":"Tom","last_name":"Petit"}'),
 ('00000000-0000-0000-0000-00000000000c','pirate@test.fr','{"role":"admin","first_name":"X"}');

\set KARIM  '''00000000-0000-0000-0000-00000000000d'''
\set SOPHIE '''00000000-0000-0000-0000-00000000000e'''
\set LEA    '''00000000-0000-0000-0000-00000000000a'''
\set TOM    '''00000000-0000-0000-0000-00000000000b'''

select t.ok('inscription : profil chauffeur créé', (select role from profiles where id = :KARIM) = 'driver');
select t.ok('inscription : fiche chauffeur + code public', (select char_length(public_code) = 7 from drivers where id = :KARIM));
select t.ok('inscription : rôle inconnu → client', (select role from profiles where id = '00000000-0000-0000-0000-00000000000c') = 'client');
select t.ok('inscription : client sans fiche chauffeur', not exists (select 1 from drivers where id = :LEA));
select t.ok('journal statut initial', (select count(*) = 1 from driver_status_log where driver_id = :KARIM));

-- ---------- Visiteur anonyme ----------
create temp table codes as select id, public_code from drivers;
grant select on codes to anon, authenticated;
set role anon;
select t.ok('anonyme : carte chauffeur via code', (select first_name from get_driver_card((select public_code from codes where id = :KARIM))) = 'Karim');
select t.ok('anonyme : nom de famille réduit à l''initiale', (select last_initial from get_driver_card((select public_code from codes where id = :KARIM))) = 'B');
select t.throws('anonyme : aucun accès aux profils', $$select count(*) from profiles$$, 'permission');
select t.throws('anonyme : aucun accès aux chauffeurs', $$select count(*) from drivers$$, 'permission');
select t.throws('anonyme : aucun accès aux factures', $$select count(*) from invoices$$, 'permission');
select t.throws('anonyme : ajout contact interdit', $$select add_driver_by_code('ABC')$$, 'permission');

-- ---------- Client Léa ----------
set role authenticated;
select t.as_user(:LEA);
select t.ok('client : voit son profil seulement', (select count(*) from profiles) = 1);
select t.ok('client : ne voit pas Karim avant ajout', (select count(*) from drivers) = 0);
select t.throws('client : code inconnu', $$select add_driver_by_code('ZZZZZZZ')$$, 'inconnu');
select add_driver_by_code((select lower(public_code) from codes where id = :KARIM));
select t.ok('client : Karim ajouté (code insensible à la casse)', (select count(*) from contacts) = 1);
select t.ok('client : voit maintenant Karim', (select count(*) from drivers) = 1);
select t.ok('client : voit le profil de Karim', (select count(*) from profiles) = 2);
select t.ok('client : infos réglementaires invisibles', (select count(*) from driver_private) = 0);
select t.throws('client : ne peut pas changer de rôle', $$update profiles set role='driver' where id = auth.uid()$$, 'rôle');
update drivers set bio = 'piraté' where id = :KARIM;
select t.ok('client : modification fiche chauffeur sans effet', (select bio is null from drivers where id = :KARIM));
select t.throws('client : favori réservé au chauffeur', $$update contacts set driver_favorite = true$$, 'chauffeur');
update contacts set client_favorite = true;
select t.ok('client : met Karim en favori', (select client_favorite from contacts where driver_id = :KARIM));

-- Réservation
select t.throws('client : réservation chez un chauffeur non contact',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at)
    values (auth.uid(), '00000000-0000-0000-0000-00000000000e', '12 rue de Rivoli', 'Gare de Lyon', now() + interval '1 day')$$, 'contacts');
select t.throws('client : réservation au nom d''un autre',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at)
    values ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000d', '12 rue de Rivoli', 'Gare de Lyon', now() + interval '1 day')$$);
select t.throws('client : date passée refusée',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at)
    values (auth.uid(), '00000000-0000-0000-0000-00000000000d', '12 rue de Rivoli', 'Gare de Lyon', now() - interval '1 day')$$, 'dépassée');
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, passengers, status)
values (:LEA, :KARIM, '12 rue de Rivoli, Paris 4e', 'Gare de Lyon, Paris 12e', now() + interval '2 hours', 2, 'completed');
select t.ok('client : réservation créée en attente (statut forcé)', (select status from bookings limit 1) = 'pending');
select t.throws('client : ne peut pas s''accepter lui-même', $$update bookings set status = 'accepted'$$, 'client');
select t.throws('client : ne fixe pas le prix', $$update bookings set price = 1$$, 'prix');
update bookings set passengers = 3;
select t.ok('client : modifie sa demande en attente', (select passengers from bookings limit 1) = 3);

-- Messages
insert into messages (client_id, driver_id, sender_id, body) values (:LEA, :KARIM, :LEA, 'Bonjour Karim, à 14h ?');
select t.throws('client : usurpation d''expéditeur',
  $$insert into messages (client_id, driver_id, sender_id, body) values ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-00000000000d','faux')$$);
select t.throws('client : message vers non-contact',
  $$insert into messages (client_id, driver_id, sender_id, body) values (auth.uid(),'00000000-0000-0000-0000-00000000000e',auth.uid(),'hello')$$, 'lien');
update messages set body = 'modifié';
select t.ok('client : message envoyé non modifiable', (select body from messages limit 1) = 'Bonjour Karim, à 14h ?');
select t.ok('client : finances invisibles', (select count(*) from expenses) = 0);
select t.throws('client : statistiques réservées', $$select * from driver_stats(current_date, current_date)$$, 'chauffeurs');

-- ---------- Tom (client sans lien) ----------
select t.as_user(:TOM);
select t.ok('autre client : ne voit pas la réservation de Léa', (select count(*) from bookings) = 0);
select t.ok('autre client : ne voit pas les messages de Léa', (select count(*) from messages) = 0);
select t.ok('autre client : ne voit pas Léa', (select count(*) from profiles) = 1);

-- ---------- Sophie (autre chauffeur) ----------
select t.as_user(:SOPHIE);
select t.ok('autre chauffeur : ne voit pas la réservation', (select count(*) from bookings) = 0);
select t.ok('autre chauffeur : ne voit pas Léa', (select count(*) from profiles where id = :LEA) = 0);
select t.throws('chauffeur : ne peut pas ajouter un chauffeur', $$select add_driver_by_code('XXXX')$$, 'client');

-- ---------- Karim (chauffeur) ----------
select t.as_user(:KARIM);
select t.ok('chauffeur : voit sa cliente', (select count(*) from profiles where id = :LEA) = 1);
select t.ok('chauffeur : voit la demande', (select count(*) from bookings) = 1);
select t.ok('chauffeur : message reçu', (select count(*) from messages where read_at is null) = 1);
select t.ok('chauffeur : marque la conversation lue', mark_conversation_read(:LEA, :KARIM) = 1);
select t.throws('chauffeur : ne modifie pas l''adresse du client', $$update bookings set pickup_address = 'ailleurs'$$, 'client');
select t.throws('chauffeur : transition invalide', $$update bookings set status = 'completed'$$, 'impossible');
update bookings set status = 'accepted', price = 14.00, driver_message = 'Je serai là';
select t.ok('chauffeur : accepte la course', (select status from bookings limit 1) = 'accepted');
update drivers set status = 'busy';
select t.ok('chauffeur : statut occupé journalisé', (select count(*) = 2 from driver_status_log where driver_id = auth.uid()));
select t.throws('chauffeur : code public figé', $$update drivers set public_code = 'AAAAAAA'$$, 'code public');
update bookings set status = 'in_progress';
update bookings set status = 'completed';
select t.ok('chauffeur : course terminée et horodatée', (select completed_at is not null and started_at is not null from bookings limit 1));
update contacts set driver_favorite = true, driver_note = 'Préfère le silence';
select t.ok('chauffeur : note et favori client', (select driver_favorite from contacts limit 1));
select t.throws('chauffeur : ne touche pas aux favoris du client', $$update contacts set client_favorite = false$$, 'client');
select t.ok('chauffeur : voit ses infos privées', (select count(*) from driver_private) = 1);

insert into expenses (driver_id, spent_on, category, amount_ttc) values (:KARIM, current_date, 'carburant', 4.00);
insert into revenues (driver_id, earned_on, source, amount_ttc, rides_count, hours) values (:KARIM, current_date, 'Uber', 100, 5, 3);
select t.ok('stats : courses (1 app + 5 hors app)', (select rides from driver_stats(current_date, current_date)) = 6);
select t.ok('stats : CA total 114', (select revenue_total from driver_stats(current_date, current_date)) = 114);
select t.ok('stats : bénéfice 110', (select profit from driver_stats(current_date, current_date)) = 110);

-- ---------- Facturation ----------
insert into invoices (driver_id, client_profile_id, client_name, vat_regime)
values (:KARIM, :LEA, 'Léa Martin', 'franchise');
select t.throws('facture : brouillon sans ligne', $$select issue_invoice((select id from invoices limit 1))$$, 'aucune ligne');
insert into invoice_lines (invoice_id, description, quantity, unit_price_ht, vat_rate)
select id, 'Course 12 rue de Rivoli → Gare de Lyon', 1, 14.00, 10 from invoices;
select t.throws('facture : infos légales manquantes', $$select issue_invoice((select id from invoices limit 1))$$, 'informations légales');
update driver_private set legal_name = 'Karim Benali EI', siret = '12345678900012', siren = '123456789',
  address_line = '5 rue de Paris', postal_code = '75011', city = 'Paris';
select t.throws('facture : création directe en émise interdite',
  $$insert into invoices (driver_id, client_name, status, number, issue_date) values (auth.uid(), 'X', 'issued', 'F-1', current_date)$$, 'brouillon');
select t.throws('facture : passage en émise hors fonction', $$update invoices set status = 'issued', number = 'F-9', issue_date = current_date$$, 'émission');
select t.throws('facture : date future', $$select issue_invoice((select id from invoices limit 1), current_date + 1)$$, 'futur');
select issue_invoice((select id from invoices limit 1));
select t.ok('facture : numéro F-AAAA-0001', (select number from invoices limit 1) = 'F-' || extract(year from current_date) || '-0001');
select t.ok('facture : franchise → TVA 0, TTC 14', (select total_vat = 0 and total_ttc = 14 from invoices limit 1));
select t.ok('facture : instantané vendeur', (select seller->>'siret' from invoices limit 1) = '12345678900012');
update driver_private set siret = '99999999900099';
select t.ok('facture : instantané inchangé après modif profil', (select seller->>'siret' from invoices limit 1) = '12345678900012');
select t.throws('facture émise : montant non modifiable', $$update invoices set total_ttc = 1$$, 'définitive');
select t.throws('facture émise : client non modifiable', $$update invoices set client_name = 'Autre'$$, 'définitive');
select t.throws('facture émise : lignes non modifiables', $$update invoice_lines set unit_price_ht = 1$$, 'émise');
select t.throws('facture émise : ajout de ligne interdit', $$insert into invoice_lines (invoice_id, description, unit_price_ht) select id, 'x', 1 from invoices$$, 'émise');
delete from invoices;
select t.ok('facture émise : suppression impossible', (select count(*) from invoices) = 1);
update invoices set paid_at = now(), payment_method = 'carte';
select t.ok('facture émise : paiement enregistré', (select paid_at is not null from invoices limit 1));

-- 2e facture (TVA) → numéro 0002, sans trou
insert into invoices (driver_id, client_name, vat_regime, client_is_business) values (:KARIM, 'Société ABC', 'tva', true);
insert into invoice_lines (invoice_id, description, quantity, unit_price_ht, vat_rate)
select id, 'Transfert aéroport', 2, 50.00, 10 from invoices where client_name = 'Société ABC';
select t.throws('facture pro : SIREN client obligatoire', $$select issue_invoice((select id from invoices where client_name = 'Société ABC'))$$, 'SIREN');
update invoices set client_siren = '987654321' where client_name = 'Société ABC';
select issue_invoice((select id from invoices where client_name = 'Société ABC'));
select t.ok('facture TVA : HT 100, TVA 10, TTC 110', (select total_ht = 100 and total_vat = 10 and total_ttc = 110 from invoices where client_name = 'Société ABC'));
select t.ok('facture : numérotation continue', (select number from invoices where client_name = 'Société ABC') like '%-0002');
-- Un brouillon supprimé ne consomme pas de numéro
insert into invoices (driver_id, client_name) values (:KARIM, 'Brouillon jeté');
delete from invoices where client_name = 'Brouillon jeté';
select t.ok('brouillon : supprimable', not exists (select 1 from invoices where client_name = 'Brouillon jeté'));

-- Avoir
select create_credit_note((select id from invoices where number like '%-0001'));
select t.ok('avoir : brouillon créé avec lignes négatives',
  (select sum(quantity) = -1 from invoice_lines l join invoices i on i.id = l.invoice_id where i.kind = 'credit_note'));
select issue_invoice((select id from invoices where kind = 'credit_note'));
select t.ok('avoir : numéroté AV-AAAA-0001', (select number from invoices where kind = 'credit_note') like 'AV-%-0001');
select t.ok('avoir : total -14', (select total_ttc from invoices where kind = 'credit_note') = -14);
select t.throws('avoir : sur un avoir interdit', $$select create_credit_note((select id from invoices where kind = 'credit_note'))$$, 'facture émise');
select t.ok('journal facturation alimenté', (select count(*) >= 4 from invoice_events));
delete from invoice_events;
select t.ok('journal facturation : suppression sans effet (utilisateur)', (select count(*) >= 4 from invoice_events));
reset role;
select t.throws('journal facturation inaltérable (même administrateur)', $$delete from invoice_events$$, 'inaltérable');
select t.throws('facture émise : suppression interdite (même administrateur)', $$delete from invoices where status = 'issued'$$, 'avoir');
set role authenticated;

-- ---------- Cloisonnement des factures ----------
select t.as_user(:SOPHIE);
select t.ok('autre chauffeur : aucune facture visible', (select count(*) from invoices) = 0);
select t.throws('autre chauffeur : ne peut émettre la facture de Karim', $$select issue_invoice((select id from public.invoices limit 1))$$);
select t.throws('facture : client hors contacts refusé',
  $$insert into invoices (driver_id, client_profile_id, client_name) values (auth.uid(), '00000000-0000-0000-0000-00000000000a', 'Léa')$$, 'contacts');
select t.as_user(:LEA);
select t.ok('cliente : voit sa facture et son avoir émis', (select count(*) from invoices) = 2);
select t.ok('cliente : voit les lignes de sa facture', (select count(*) from invoice_lines) = 2);
select t.throws('cliente : ne peut pas émettre', $$select issue_invoice((select id from invoices limit 1))$$, 'introuvable');

-- Retrait d'un chauffeur par le client (historique conservé)
update contacts set hidden_by_client = true;
select t.ok('cliente : retrait du chauffeur, historique conservé', (select count(*) from bookings) = 1);

reset role;
select count(*) filter (where ok) as reussis, count(*) filter (where not ok) as echecs from t.results;
