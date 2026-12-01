-- Tests de la suppression de compte (migration 007) — exécuté en dernier
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
\set KARIM '''00000000-0000-0000-0000-00000000000d'''
\set LEA   '''00000000-0000-0000-0000-00000000000a'''
\set TOM   '''00000000-0000-0000-0000-00000000000b'''
\set ADMIN '''00000000-0000-0000-0000-0000000000ad'''
create temp table before as select
  (select count(*) from invoices where client_profile_id = :LEA and status = 'issued') as lea_inv,
  (select count(*) from invoices where driver_id = :KARIM and status = 'issued') as karim_inv,
  (select count(*) from bookings where client_id = :LEA) as lea_bk,
  (select count(*) from bookings where client_id = :TOM and driver_id = :KARIM) as tom_karim_bk;
grant select on before to authenticated;
select t.ok('suppression : jeu de test cohérent (factures et courses existantes)',
  (select lea_inv > 0 and karim_inv > 0 and lea_bk > 0 and tom_karim_bk > 0 from before), (select row_to_json(before)::text from before));

set role authenticated;
-- Une demande en attente de Léa, et un message
select t.as_user(:LEA);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, '7 cours Julien', 'Joliette', now() + interval '3 days', '0600000002');
insert into messages (client_id, driver_id, sender_id, body) values (auth.uid(), :KARIM, auth.uid(), 'À bientôt');
select t.ok('suppression : aperçu (courses à venir, factures conservées)',
  (select (p->>'upcoming')::int >= 1 and (p->>'invoices_kept')::int >= 1 and not (p->>'is_owner')::boolean from account_deletion_preview() p));
select t.throws('suppression : confirmation obligatoire', $$select delete_my_account('oui')$$, 'SUPPRIMER');

-- L'administrateur principal ne peut pas se supprimer
select t.as_user(:ADMIN);
select t.throws('suppression : administrateur principal protégé', $$select delete_my_account('SUPPRIMER')$$, 'principal');

-- Course en cours : suppression bloquée
select t.as_user(:KARIM);
update bookings set status = 'in_progress' where pickup_address = 'Gare Saint-Charles';
select t.as_user(:TOM);
select t.throws('suppression : impossible pendant une course en cours', $$select delete_my_account('SUPPRIMER')$$, 'en cours');
select t.as_user(:KARIM);
update bookings set status = 'completed' where pickup_address = 'Gare Saint-Charles';

-- Léa supprime son compte
select t.as_user(:LEA);
select delete_my_account('SUPPRIMER');
reset role;
select t.ok('suppression client : compte de connexion effacé', not exists (select 1 from auth.users where id = :LEA));
select t.ok('suppression client : profil effacé', not exists (select 1 from profiles where id = :LEA));
select t.ok('suppression client : messages effacés', not exists (select 1 from messages where body = 'À bientôt'));
select t.ok('suppression client : contacts effacés', not exists (select 1 from contacts where client_id = :LEA));
select t.ok('suppression client : demande à venir annulée',
  (select status = 'cancelled' from bookings where pickup_address = '7 cours Julien'));
select t.ok('suppression client : courses conservées pour le chauffeur, anonymisées',
  (select count(*) = (select lea_bk from before) + 1 and bool_and(client_id is null and client_name = 'Compte supprimé' and client_phone is null)
     from bookings where client_name = 'Compte supprimé'));
select t.ok('suppression client : factures émises conservées (obligation légale 10 ans)',
  (select count(*) from invoices where status = 'issued' and client_profile_id is null and client_name like 'Léa%') >= (select lea_inv from before));
select t.ok('suppression : journal sans donnée personnelle',
  (select details = '{"role": "client"}'::jsonb from audit_log where action = 'account.deleted' order by id desc limit 1));

set role authenticated;
select t.as_user(:KARIM);
select t.ok('suppression client : le chauffeur voit toujours son historique',
  (select count(*) from bookings where client_name = 'Compte supprimé') >= 1);
select t.ok('suppression client : le chauffeur voit toujours ses factures', (select count(*) from invoices where status = 'issued') >= (select karim_inv from before));

-- Karim (chauffeur) supprime son compte
select delete_my_account('SUPPRIMER');
reset role;
select t.ok('suppression chauffeur : compte, profil et fiche chauffeur effacés',
  not exists (select 1 from auth.users where id = :KARIM) and not exists (select 1 from drivers where id = :KARIM));
select t.ok('suppression chauffeur : brouillons supprimés, factures émises archivées avec le vendeur figé',
  not exists (select 1 from invoices where driver_id is null and status = 'draft')
  and (select count(*) from invoices where driver_id is null and status = 'issued' and seller is not null) >= (select karim_inv from before));
select t.ok('suppression chauffeur : dépenses et disponibilités effacées',
  not exists (select 1 from expenses where driver_id = :KARIM) and not exists (select 1 from availability where driver_id = :KARIM));
set role authenticated;
select t.as_user(:TOM);
select t.ok('suppression chauffeur : le client garde son historique de courses',
  (select count(*) from bookings where driver_id is null) = (select tom_karim_bk from before));
select t.ok('suppression chauffeur : le client garde ses factures',
  (select count(*) from invoices where client_profile_id = auth.uid() and status = 'issued') = (select count(*) from invoices where client_profile_id = auth.uid()));
reset role;
