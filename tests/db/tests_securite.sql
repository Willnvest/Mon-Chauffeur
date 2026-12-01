-- Tests de la sécurité réciproque (migration 009)
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
\set KARIM  '''00000000-0000-0000-0000-00000000000d'''
\set SOPHIE '''00000000-0000-0000-0000-00000000000e'''
\set LEA    '''00000000-0000-0000-0000-00000000000a'''
\set TOM    '''00000000-0000-0000-0000-00000000000b'''
\set ADMIN  '''00000000-0000-0000-0000-0000000000ad'''
delete from net.calls;
select id as other_booking from bookings where client_id = :TOM limit 1 \gset
set role authenticated;

select t.as_user(:ADMIN);
select push_register('https://fcm.googleapis.com/fcm/send/admin-1', 'BLc4xRzKlKORKWlbdgFaBrrPK3ydWAHo4M0gs0i1oEKgPpWC5cW8OCzVrOQRv-1npXRWk8udnW3oKgZ1ZY4AfOg', 'YWRtaW5hdXRoc2VjcmV0');
-- Contacts de confiance
select t.as_user(:LEA);
insert into trusted_contacts (user_id, name, phone) values (auth.uid(), 'Maman', '06 12 34 56 78'), (auth.uid(), 'Julie', '+33611111111'), (auth.uid(), 'Paul', '0622222222');
select t.throws('sécurité : 3 contacts de confiance au maximum', $$insert into trusted_contacts (user_id, name, phone) values (auth.uid(), 'Quatrième', '0633333333')$$, '3 contacts');
select t.throws('sécurité : numéro de téléphone contrôlé', $$update trusted_contacts set phone = 'pas un numéro' where name = 'Paul'$$, 'check');
select t.as_user(:KARIM);
select t.ok('sécurité : les contacts de confiance sont privés', (select count(*) from trusted_contacts) = 0);
select t.throws('sécurité : impossible d''ajouter un contact pour un autre', format('insert into trusted_contacts (user_id, name, phone) values (%L, %L, %L)', :TOM, 'Intrus', '0600000000'), 'row-level security');

-- SOS pendant une course
select t.as_user(:LEA);
select trigger_sos((select id from bookings where client_id = auth.uid() and driver_id = '00000000-0000-0000-0000-00000000000d' limit 1), 43.2965, 5.3698, 25) as sos1 \gset
select t.ok('sécurité : SOS enregistré avec la course, l''autre personne et la position',
  (select booking_id is not null and other_user_id = '00000000-0000-0000-0000-00000000000d' and location_shared and lat = 43.2965 from safety_alerts where id = :'sos1'));
select t.ok('sécurité : SOS répété dans la minute = même alerte (pas de doublon)', trigger_sos(null, null, null, null) = :'sos1');
select t.throws('sécurité : SOS sur la course d''un autre refusé', format('select trigger_sos(%L)', :'other_booking'), 'introuvable');
reset role;
select t.ok('sécurité : équipe prévenue par notification (administrateur principal)',
  exists (select 1 from net.calls where body->'payload'->>'title' = '🚨 Alerte SOS'));
set role authenticated;
select t.as_user(:KARIM);
select t.ok('sécurité : l''autre personne ne voit pas l''alerte ni la position', (select count(*) from safety_alerts) = 0);
select t.throws('sécurité : un utilisateur ne peut pas consulter les incidents', $$select admin_list_incidents()$$, 'Permission');
select t.throws('sécurité : un utilisateur ne peut pas lire une alerte', format('select admin_get_alert(%L)', :'sos1'), 'Permission');

-- Équipe : consultation journalisée
select t.as_user(:ADMIN);
select t.ok('sécurité : l''équipe voit l''alerte ouverte', (select jsonb_array_length(admin_list_incidents()->'alerts') >= 1));
select t.ok('sécurité : détail sans position par défaut (rien n''est journalisé)',
  (select a->>'lat' is null and jsonb_array_length(a->'trusted') = 3 and a->'user'->>'name' like 'Léa%' from admin_get_alert(:'sos1') a)
  and (select count(*) = 0 from admin_location_log(:'sos1')));
select t.ok('sécurité : position affichée sur demande explicite', (select (a->>'lat')::float = 43.2965 from admin_get_alert(:'sos1', true) a));
select admin_get_alert(:'sos1', true);
select t.ok('sécurité : chaque consultation de la position est journalisée', (select count(*) = 2 from admin_location_log(:'sos1')));
select admin_handle_incident('sos', :'sos1', 'resolved', 'Appel passé, tout va bien');
select t.ok('sécurité : alerte clôturée avec note', (select a->>'status' = 'resolved' and a->>'handled_by' is not null and a->>'admin_note' like 'Appel%' from admin_get_alert(:'sos1') a));
reset role;
select t.ok('sécurité : journal de la consultation inaccessible aux utilisateurs', not has_table_privilege('authenticated', 'location_access_log', 'select'));
update safety_alerts set created_at = now() - interval '31 days' where id = :'sos1';
select purge_old_locations();
select t.ok('sécurité : position effacée après 30 jours', (select lat is null and lng is null from safety_alerts where id = :'sos1'));
set role authenticated;

-- Signalements
select t.as_user(:LEA);
select t.throws('sécurité : description trop courte refusée', format('select create_report(%L, %L, %L)', :KARIM, 'conduite', 'vite'), 'check');
select t.throws('sécurité : impossible de signaler un inconnu', format('select create_report(%L, %L, %L)', :SOPHIE, 'autre', 'Je ne connais pas cette personne'), 'en relation');
select create_report(:KARIM, 'conduite', 'Vitesse excessive sur l''autoroute A7 malgré mes demandes') as rep1 \gset
select t.ok('sécurité : l''auteur suit son signalement', (select status = 'open' from reports where id = :'rep1'));
select t.as_user(:KARIM);
select t.ok('sécurité : la personne signalée ne voit pas le signalement (protection de l''auteur)', (select count(*) from reports) = 0);
select t.as_user(:ADMIN);
select t.ok('sécurité : signalement visible par l''équipe', (select r->>'category' = 'conduite' and r->'reported'->>'name' like 'Karim%' from admin_get_report(:'rep1') r));
select admin_handle_incident('report', :'rep1', 'investigating', 'Chauffeur contacté');
select t.as_user(:LEA);
select t.ok('sécurité : l''auteur voit l''avancement', (select status = 'investigating' from reports where id = :'rep1'));

-- Blocage
select t.as_user(:KARIM);
update contacts set blocked_by_driver = true where client_id = :LEA;
select t.as_user(:LEA);
select t.throws('sécurité : client bloqué ne peut plus réserver',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, client_phone) values (auth.uid(), '00000000-0000-0000-0000-00000000000d', 'Gare', 'Port', now() + interval '9 days', '0600000002')$$, 'contacts');
select t.throws('sécurité : client bloqué ne peut plus écrire',
  $$insert into messages (client_id, driver_id, sender_id, body) values (auth.uid(), '00000000-0000-0000-0000-00000000000d', auth.uid(), 'Pourquoi ?')$$, 'Conversation impossible');
select t.throws('sécurité : le client ne peut pas lever un blocage du chauffeur', format('update contacts set blocked_by_driver = false where driver_id = %L', :KARIM), 'chauffeur');
select t.as_user(:KARIM);
update contacts set blocked_by_driver = false where client_id = :LEA;
reset role;
select t.ok('sécurité : déblocage par le chauffeur', (select is_contact(:LEA, :KARIM)));
select t.ok('sécurité : sécurité jamais payante (service SOS toujours gratuit)', (select is_safety from platform_services where key = 'safety'));
