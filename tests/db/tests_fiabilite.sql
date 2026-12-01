-- Tests de fiabilité (migration 008)
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
\set KARIM '''00000000-0000-0000-0000-00000000000d'''
\set TOM   '''00000000-0000-0000-0000-00000000000b'''
insert into contacts (client_id, driver_id) values (:TOM, :KARIM) on conflict do nothing;
set role authenticated;
select t.as_user(:TOM);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, '1 quai du Port', 'Les Goudes', date_trunc('hour', now()) + interval '5 days 10 hours', '0611111111');
select t.throws('fiabilité : double envoi de la même demande refusé',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
    values (auth.uid(), '00000000-0000-0000-0000-00000000000d', '1 quai du Port', 'Les Goudes', date_trunc('hour', now()) + interval '5 days 10 hours 2 minutes', '0611111111')$$, 'déjà une demande');
-- 4 demandes de plus (5 en attente au total) puis refus
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
select auth.uid(), :KARIM, 'Adresse ' || g, 'Gare', date_trunc('hour', now()) + interval '6 days' + g * interval '1 day', '0611111111' from generate_series(1, 4) g;
select t.throws('fiabilité : limite de demandes en attente par chauffeur',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
    values (auth.uid(), '00000000-0000-0000-0000-00000000000d', 'Encore', 'Gare', now() + interval '20 days', '0611111111')$$, 'Trop de demandes');

-- Conflits d'horaires vus par le chauffeur
select t.as_user(:KARIM);
update bookings set status = 'accepted', price = 30 where pickup_address = 'Adresse 1';
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
select null, null, 'x', 'y', now(), null where false; -- (aucune insertion : contrôle de syntaxe)
select t.as_user(:TOM);
update bookings set status = 'cancelled' where pickup_address = 'Adresse 4';
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, 'Rond-point du Prado', 'Gare', (select pickup_at + interval '30 minutes' from bookings where pickup_address = 'Adresse 1'), '0611111111');
select t.as_user(:KARIM);
select t.ok('fiabilité : chevauchement signalé au chauffeur avant d''accepter',
  (select count(*) = 1 and bool_and(pickup_address = 'Adresse 1') from booking_conflicts((select id from bookings where pickup_address = 'Rond-point du Prado'))));
select t.as_user(:TOM);
select t.ok('fiabilité : un client ne voit pas les conflits du chauffeur',
  (select count(*) = 0 from booking_conflicts((select id from bookings where pickup_address = 'Rond-point du Prado'))));

-- Demande expirée
reset role;
update bookings set pickup_at = now() - interval '3 hours' where pickup_address = 'Adresse 3';
set role authenticated;
select t.as_user(:KARIM);
select t.throws('fiabilité : demande expirée non acceptable', $$update bookings set status = 'accepted', price = 20 where pickup_address = 'Adresse 3'$$, 'expiré');
update bookings set status = 'refused' where pickup_address = 'Adresse 3';
select t.ok('fiabilité : une demande expirée peut être refusée', (select status = 'refused' from bookings where pickup_address = 'Adresse 3'));

-- Messages : envoi rejoué sans doublon (identifiant fixé par le téléphone) et limite anti-abus
select t.as_user(:TOM);
insert into messages (id, client_id, driver_id, sender_id, body) values ('11111111-2222-3333-4444-555555555555', auth.uid(), :KARIM, auth.uid(), 'Message rejoué')
on conflict (id) do nothing;
insert into messages (id, client_id, driver_id, sender_id, body) values ('11111111-2222-3333-4444-555555555555', auth.uid(), :KARIM, auth.uid(), 'Message rejoué')
on conflict (id) do nothing;
select t.ok('fiabilité : un message renvoyé après coupure n''apparaît qu''une fois', (select count(*) = 1 from messages where body = 'Message rejoué'));
insert into messages (client_id, driver_id, sender_id, body) select auth.uid(), :KARIM, auth.uid(), 'rafale ' || g from generate_series(1, 19) g;
select t.throws('fiabilité : rafale de messages bloquée', $$insert into messages (client_id, driver_id, sender_id, body) values (auth.uid(), '00000000-0000-0000-0000-00000000000d', auth.uid(), 'trop')$$, 'Trop de messages');

-- Nettoyage pour les tests suivants
reset role;
delete from messages where body like 'rafale %' or body = 'Message rejoué';
delete from bookings where pickup_address in ('1 quai du Port', 'Adresse 2', 'Adresse 3', 'Adresse 4', 'Rond-point du Prado');
