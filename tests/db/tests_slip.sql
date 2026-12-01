-- Tests du bon de réservation (migration 005)
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
\set KARIM '''00000000-0000-0000-0000-00000000000d'''
\set LEA   '''00000000-0000-0000-0000-00000000000a'''
\set TOM   '''00000000-0000-0000-0000-00000000000b'''
insert into contacts (client_id, driver_id) values (:TOM, :KARIM) on conflict do nothing;
update contacts set hidden_by_client = false;
select t.ok('bon : réservations existantes complétées (nom du client)', not exists (select 1 from bookings where client_name is null));

set role authenticated;
select t.as_user(:TOM);
select t.throws('bon : téléphone obligatoire',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at) values (auth.uid(), '00000000-0000-0000-0000-00000000000d', 'Gare Saint-Charles', 'Aéroport', now() + interval '1 day')$$, 'téléphone');
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone, created_at)
values (auth.uid(), :KARIM, 'Gare Saint-Charles', 'Aéroport Marseille', now() + interval '1 day', '0611223344', '2020-01-01');
select t.ok('bon : nom et téléphone du client enregistrés',
  (select client_name = 'Tom Petit' and client_phone = '0611223344' from bookings where pickup_address = 'Gare Saint-Charles'));
select t.ok('bon : heure de réservation fixée par le serveur', (select created_at > now() - interval '1 minute' from bookings where pickup_address = 'Gare Saint-Charles'));
update bookings set client_phone = '0699999999' where pickup_address = 'Gare Saint-Charles';
select t.ok('bon : téléphone corrigeable tant que la demande est en attente', (select client_phone from bookings where pickup_address = 'Gare Saint-Charles') = '0699999999');
select t.throws('bon : nom du client non modifiable', $$update bookings set client_name = 'Autre' where pickup_address = 'Gare Saint-Charles'$$, 'bon de réservation');
select t.as_user(:KARIM);
update bookings set status = 'accepted', price = 60 where pickup_address = 'Gare Saint-Charles';
select t.throws('bon : téléphone figé après acceptation (chauffeur)', $$update bookings set client_phone = '0000000000' where pickup_address = 'Gare Saint-Charles'$$, 'bon de réservation');
select t.as_user(:TOM);
select t.ok('bon : le client ne peut plus modifier après acceptation',
  (select client_phone from bookings where pickup_address = 'Gare Saint-Charles') = '0699999999');
reset role;
