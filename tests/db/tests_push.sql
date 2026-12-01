-- Tests des notifications push (migration 006)
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
\set KARIM '''00000000-0000-0000-0000-00000000000d'''
\set LEA   '''00000000-0000-0000-0000-00000000000a'''
\set TOM   '''00000000-0000-0000-0000-00000000000b'''
\set ADMIN '''00000000-0000-0000-0000-0000000000ad'''
\set JWK '''{"kty":"EC","crv":"P-256","x":"xx","y":"yy","d":"secret"}'''
\set PUB '''BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM'''
\set URL '''https://afzhwaezrxfiyqbevzqz.supabase.co/functions/v1/notifications'''
update profiles set suspended_at = null where id in (:KARIM, :LEA, :TOM) and false; -- (aucun changement : contrôle de syntaxe)
delete from net.calls;

set role authenticated;
select t.as_user(:LEA);
select t.ok('push : sans mise en service, aucune clé publique', push_public_key() is null);
select t.throws('push : un client ne peut pas mettre en service', format('select admin_init_push(%L, %L::jsonb, %L)', :PUB, :JWK, :URL), 'permission');
select push_register('https://fcm.googleapis.com/fcm/send/lea-1', 'BLc4xRzKlKORKWlbdgFaBrrPK3ydWAHo4M0gs0i1oEKgPpWC5cW8OCzVrOQRv-1npXRWk8udnW3oKgZ1ZY4AfOg', 'dGVzdGF1dGhzZWNyZXQx');
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, '3 place Castellane', 'Vieux-Port', '2027-03-04 07:30:00+00', '0600000002');
reset role;
select t.ok('push : rien n''est envoyé tant que le service n''est pas en service', (select count(*) from net.calls) = 0);

set role authenticated;
select t.as_user(:ADMIN);
select t.throws('push : clés invalides refusées', format('select admin_init_push(%L, %L::jsonb, %L)', 'abc', :JWK, :URL), 'invalides');
select t.throws('push : adresse de fonction étrangère refusée', format('select admin_init_push(%L, %L::jsonb, %L)', :PUB, :JWK, 'https://pirate.example.com/collecte'), 'check');
select admin_init_push(:PUB, :JWK, :URL);
select admin_init_push('AAAA' || substr(:PUB, 5), :JWK, :URL);
select t.ok('push : les clés ne sont jamais remplacées', push_public_key() = :PUB);
select t.as_user(:LEA);
select t.ok('push : la clé publique est lisible par un utilisateur', push_public_key() = :PUB);
select t.throws('push : la clé privée n''est jamais lisible', 'select private_jwk from push_config', 'permission');
select t.ok('push : chacun ne voit que ses appareils', (select count(*) from push_subscriptions) = 1);

-- Karim enregistre son téléphone
select t.as_user(:KARIM);
select push_register('https://fcm.googleapis.com/fcm/send/karim-1', 'BLc4xRzKlKORKWlbdgFaBrrPK3ydWAHo4M0gs0i1oEKgPpWC5cW8OCzVrOQRv-1npXRWk8udnW3oKgZ1ZY4AfOg', 'a2FyaW1hdXRoc2VjcmV0');
select t.ok('push : un utilisateur ne voit pas les appareils des autres', (select count(*) from push_subscriptions) = 1);
select t.throws('push : impossible d''envoyer soi-même une notification', format('select push_send(%L, %L, %L, %L)', :LEA, 'Faux', 'x', '/'), 'permission');

-- Nouvelle demande de course → chauffeur
select t.as_user(:LEA);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, '10 La Canebière', 'Gare Saint-Charles', '2027-03-05 07:30:00+00', '0600000002');
reset role;
select t.ok('push : nouvelle demande → notification au chauffeur',
  (select body->'payload'->>'title' = 'Nouvelle demande de course' and body->'payload'->>'body' like 'Léa Martin · 05/03 à 08h30 · 10 La Canebière'
     and body->'subscriptions'->0->>'endpoint' like '%karim-1' and jsonb_array_length(body->'subscriptions') = 1
     from net.calls order by id desc limit 1), (select body::text from net.calls order by id desc limit 1));
select t.ok('push : envoi vers la fonction avec la clé de signature',
  (select url = :URL and body->'vapid'->>'subject' = 'mailto:willy@test.fr' and body->'vapid'->'private_jwk'->>'d' = 'secret' from net.calls order by id desc limit 1));

-- Acceptation → client
set role authenticated;
select t.as_user(:KARIM);
update bookings set status = 'accepted', price = 42.5 where pickup_address = '10 La Canebière';
reset role;
select t.ok('push : course acceptée → notification au client avec le prix',
  (select body->'payload'->>'title' = 'Votre course est confirmée' and body->'payload'->>'body' like '%42.50 €' and body->'payload'->>'hash' like '/client/trajet/%'
     and body->'subscriptions'->0->>'endpoint' like '%lea-1' from net.calls order by id desc limit 1));
select count(*) as n into temp n0 from net.calls;
set role authenticated;
select t.as_user(:KARIM);
update bookings set driver_message = 'Je serai devant la porte B' where pickup_address = '10 La Canebière';
reset role;
select t.ok('push : modification sans changement de statut → pas de notification', (select count(*) from net.calls) = (select n from n0));

-- Annulation par le client → chauffeur
set role authenticated;
select t.as_user(:LEA);
update bookings set status = 'cancelled', cancelled_by = auth.uid() where pickup_address = '10 La Canebière';
reset role;
select t.ok('push : annulation par le client → notification au chauffeur',
  (select body->'payload'->>'title' = 'Course annulée par le client' and body->'subscriptions'->0->>'endpoint' like '%karim-1' from net.calls order by id desc limit 1));

-- Message → l'autre personne uniquement
set role authenticated;
select t.as_user(:LEA);
insert into messages (client_id, driver_id, sender_id, body) values (auth.uid(), :KARIM, auth.uid(), 'Je suis devant l''entrée principale');
reset role;
select t.ok('push : message → notification au destinataire (nom + aperçu)',
  (select body->'payload'->>'title' = 'Léa M' and body->'payload'->>'body' = 'Je suis devant l''entrée principale'
     and body->'subscriptions'->0->>'endpoint' like '%karim-1' from net.calls order by id desc limit 1));

-- Changement de compte sur le même téléphone : l'ancien compte n'est plus prévenu
set role authenticated;
select t.as_user(:TOM);
select push_register('https://fcm.googleapis.com/fcm/send/lea-1', 'BLc4xRzKlKORKWlbdgFaBrrPK3ydWAHo4M0gs0i1oEKgPpWC5cW8OCzVrOQRv-1npXRWk8udnW3oKgZ1ZY4AfOg', 'dGVzdGF1dGhzZWNyZXQx');
select t.ok('push : appareil transféré au compte connecté', (select count(*) from push_subscriptions) = 1);
select t.as_user(:KARIM);
insert into messages (client_id, driver_id, sender_id, body) values (:LEA, :KARIM, auth.uid(), 'Bien reçu');
reset role;
select t.ok('push : sans appareil inscrit, aucun envoi', (select body->'payload'->>'body' from net.calls order by id desc limit 1) <> 'Bien reçu');

-- Suppression de son appareil (déconnexion)
set role authenticated;
select t.as_user(:TOM);
delete from push_subscriptions where endpoint like '%lea-1';
select t.ok('push : chacun peut retirer son appareil', (select count(*) from push_subscriptions) = 0);
reset role;
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language plpgsql as $$ begin raise exception 'service indisponible'; end $$;
set role authenticated;
select t.as_user(:KARIM);
select push_register('https://fcm.googleapis.com/fcm/send/karim-1', 'BLc4xRzKlKORKWlbdgFaBrrPK3ydWAHo4M0gs0i1oEKgPpWC5cW8OCzVrOQRv-1npXRWk8udnW3oKgZ1ZY4AfOg', 'a2FyaW1hdXRoc2VjcmV0');
select t.as_user(:LEA);
insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone)
values (auth.uid(), :KARIM, '5 rue Paradis', 'Prado', '2027-03-06 07:30:00+00', '0600000002');
reset role;
select t.ok('push : une panne d''envoi ne bloque jamais une réservation', (select count(*) from bookings where pickup_address = '5 rue Paradis') = 1);
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql as $$ insert into net.calls (url, body, headers) values (url, body, headers) returning id $$;
