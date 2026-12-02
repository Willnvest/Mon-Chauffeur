-- Tests de l'administration (migration 004). S'exécute après tests.sql (mêmes comptes).
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;

\set KARIM  '''00000000-0000-0000-0000-00000000000d'''
\set SOPHIE '''00000000-0000-0000-0000-00000000000e'''
\set LEA    '''00000000-0000-0000-0000-00000000000a'''
\set TOM    '''00000000-0000-0000-0000-00000000000b'''
\set ADMIN  '''00000000-0000-0000-0000-0000000000ad'''

insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000ad','willy@test.fr','{"role":"driver","first_name":"Willy","last_name":"Admin"}');
-- remet en état les données modifiées par tests.sql
update contacts set hidden_by_client = false;

-- ---------- Désignation de l'administrateur principal ----------
set role authenticated;
select t.as_user(:TOM);
select t.throws('admin : un utilisateur ne peut pas se désigner administrateur', $$select bootstrap_owner('tom@test.fr')$$, 'permission');
select t.ok('admin : utilisateur ordinaire sans droits admin', my_admin() = 'null'::jsonb);
select t.throws('admin : utilisateur ordinaire sans statistiques', $$select admin_stats()$$, 'Permission');
select t.throws('admin : utilisateur ordinaire ne suspend pas', $$select admin_set_suspended('00000000-0000-0000-0000-00000000000a', true, 'x')$$, 'Permission');
select t.ok('admin : journal invisible aux utilisateurs', (select count(*) from audit_log) = 0);
reset role;
select bootstrap_owner('willy@test.fr');
select t.throws('admin : un seul administrateur principal', $$select bootstrap_owner('karim@test.fr')$$, 'existe déjà');

set role authenticated;
select t.as_user(:ADMIN);
select t.ok('admin : principal a toutes les permissions', (my_admin()->>'is_owner')::boolean and jsonb_array_length(my_admin()->'permissions') = 9);
select t.ok('admin : statistiques générales', (admin_stats()->>'chauffeurs')::int = 3 and (admin_stats()->>'clients')::int = 3);
select t.ok('admin : voit tous les comptes', (select count(*) from profiles) = 6);
select t.ok('admin : ne lit pas les messages privés', (select count(*) from messages) = 0);

-- ---------- Suspension ----------
select t.throws('suspension : motif obligatoire', $$select admin_set_suspended('00000000-0000-0000-0000-00000000000b', true, '')$$, 'motif');
select t.throws('suspension : pas soi-même', $$select admin_set_suspended(auth.uid(), true, 'test')$$, 'propre compte');
select admin_set_suspended(:TOM, true, 'Comportement inapproprié');
select t.ok('suspension : compte suspendu', (select suspended_at is not null from profiles where id = :TOM));
select t.as_user(:TOM);
select t.ok('suspension : le suspendu voit son motif', (select suspended_reason from profiles where id = auth.uid()) = 'Comportement inapproprié');
select t.throws('suspension : le suspendu ne peut plus écrire', $$insert into messages (client_id, driver_id, body) values (auth.uid(), '00000000-0000-0000-0000-00000000000d', 'test')$$);
select t.ok('suspension : le suspendu ne lit plus ses données', (select count(*) from contacts) = 0);
update profiles set suspended_at = null where id = auth.uid();
select t.ok('suspension : impossible de se réactiver soi-même', (select suspended_at is not null from profiles where id = auth.uid()));
select t.as_user(:KARIM);
select t.throws('suspension : un chauffeur ne peut pas suspendre', $$update profiles set suspended_at = now() where id = auth.uid()$$, 'administrateur');
select t.as_user(:ADMIN);
select admin_set_suspended(:TOM, false);
select t.ok('suspension : compte réactivé', (select suspended_at is null from profiles where id = :TOM));
select t.ok('journal : suspension et réactivation tracées',
  (select count(*) from audit_log where target_id = :TOM and action in ('compte_suspendu','compte_reactive')) = 2);
create temp table n as select count(*) c from audit_log; grant select on n to authenticated;
delete from audit_log;
select t.ok('journal : un admin ne peut rien effacer', (select count(*) from audit_log) = (select c from n));
reset role; -- même avec tous les droits de la base, le journal reste inaltérable
select t.throws('journal : inaltérable', $$delete from audit_log$$, 'inaltérable');
select t.throws('journal : non modifiable', $$update audit_log set action = 'x'$$, 'inaltérable');
set role authenticated;

-- chauffeur suspendu : plus réservable
select admin_set_suspended(:KARIM, true, 'Documents expirés');
select t.as_user(:LEA);
select t.throws('suspension : un chauffeur suspendu ne peut pas être réservé',
  $$insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at) values (auth.uid(), '00000000-0000-0000-0000-00000000000d', 'A', 'B', now() + interval '1 day')$$);
select t.as_user(:ADMIN);
select admin_set_suspended(:KARIM, false);

-- ---------- Administrateurs secondaires ----------
select admin_upsert('lea@test.fr', array['documents']);
select t.as_user(:LEA);
select t.ok('secondaire : droits limités', my_admin()->'permissions' = '["documents"]'::jsonb);
select t.throws('secondaire : sans « stats » pas de statistiques', $$select admin_stats()$$, 'Permission');
select t.throws('secondaire : sans « accounts » ne suspend pas', $$select admin_set_suspended('00000000-0000-0000-0000-00000000000b', true, 'x')$$, 'Permission');
select t.throws('secondaire : sans « admins » ne gère pas les admins', $$select admin_upsert('tom@test.fr', array['documents'])$$, 'Permission');
select t.ok('secondaire : pas d''accès aux tarifs', (select count(*) from promotions) = 0);
select t.as_user(:ADMIN);
select admin_upsert('sophie@test.fr', array['admins','services']);
select t.as_user(:SOPHIE);
select t.throws('secondaire : ne donne pas une permission qu''il n''a pas', $$select admin_upsert('tom@test.fr', array['pricing'])$$, 'possédez');
select t.throws('secondaire : ne retire pas le principal', $$select admin_remove('00000000-0000-0000-0000-0000000000ad')$$, 'principal');
select t.ok('secondaire : peut accorder ses propres permissions', admin_upsert('tom@test.fr', array['services']) is not null);

-- ---------- Documents professionnels ----------
select t.as_user(:KARIM);
insert into driver_documents (driver_id, kind, file_path, file_name, status)
values (auth.uid(), 'carte_vtc', '00000000-0000-0000-0000-00000000000d/carte.pdf', 'carte.pdf', 'approved');
select t.ok('documents : toujours déposé « en attente »', (select status from driver_documents limit 1) = 'pending');
select t.throws('documents : chemin hors de son dossier refusé',
  $$insert into driver_documents (driver_id, kind, file_path) values (auth.uid(), 'permis', 'autre/permis.pdf')$$, 'Emplacement');
update driver_documents set status = 'approved';
select t.ok('documents : le chauffeur ne valide pas lui-même', (select status from driver_documents limit 1) = 'pending');
select t.as_user(:SOPHIE);
select t.ok('documents : invisibles aux autres chauffeurs', (select count(*) from driver_documents) = 0);
select t.as_user(:LEA);
select t.ok('documents : visibles de l''admin « documents »', (select count(*) from driver_documents) = 1);
select t.throws('documents : refus sans motif impossible', $$select admin_review_document((select id from driver_documents limit 1), false, null)$$, 'motif');
select admin_review_document((select id from driver_documents limit 1), true);
select t.as_user(:KARIM);
select t.ok('documents : validé visible du chauffeur', (select status from driver_documents limit 1) = 'approved');
delete from driver_documents;
select t.ok('documents : document validé non supprimable', (select count(*) from driver_documents) = 1);
select t.as_user(:ADMIN);
select t.ok('admin : statistique des documents à vérifier', (admin_stats()->>'documents_a_verifier')::int = 0);

-- ---------- Services, facturation, gratuités ----------
select t.as_user(:KARIM);
select t.ok('services : visibles par les utilisateurs', (select count(*) from platform_services) >= 15);
update platform_services set enabled = false where key = 'quotes';
select t.ok('services : modification sans effet pour un chauffeur', (select enabled from platform_services where key = 'quotes'));
select t.ok('services : accès gratuit par défaut', service_access('invoices')->>'reason' = 'gratuit');
select t.throws('services : un chauffeur ne consulte pas l''accès d''un autre', $$select service_access('invoices', '00000000-0000-0000-0000-00000000000e')$$, 'Permission');

select t.as_user(:SOPHIE); -- admin « services » sans « pricing »
update platform_services set enabled = false where key = 'quotes';
select t.ok('services : désactivé par un admin « services »', not (select enabled from platform_services where key = 'quotes'));
select t.throws('services : la facturation demande la permission tarifs', $$update platform_services set billing_enabled = true where key = 'invoices'$$, 'tarifs');

select t.as_user(:ADMIN);
update platform_services set billing_enabled = true where key in ('invoices','quotes');
select t.throws('services : la sécurité reste gratuite', $$update platform_services set billing_enabled = true where key = 'safety'$$, 'gratuits');
select t.as_user(:KARIM);
select t.ok('services : désactivé = indisponible', service_access('quotes')->>'reason' = 'desactive');
select t.ok('services : payant sans formule = formule requise', service_access('invoices')->>'reason' = 'formule_requise');
select t.ok('services : sécurité toujours gratuite', service_access('safety')->>'reason' = 'gratuit');
select t.as_user(:ADMIN);
select t.ok('gratuité : 60 jours PREMIUM offerts à 2 chauffeurs en une fois',
  admin_grant(array['00000000-0000-0000-0000-00000000000d','00000000-0000-0000-0000-0000000000ad']::uuid[], 'premium', 60, 'gift', 'Lancement') = 2);
insert into billing_overrides (user_id, service_key, billing_enabled, note) values (:SOPHIE, 'invoices', false, 'Partenaire');
update platform_services set enabled = true where key = 'quotes';
select t.as_user(:KARIM);
select t.ok('gratuité : service payant accessible grâce à la formule offerte', service_access('invoices')->>'reason' = 'formule');
select t.ok('gratuité : visible par le bénéficiaire', (select count(*) from entitlements) = 1);
select t.as_user(:SOPHIE);
select t.ok('exception : facturation désactivée pour un seul chauffeur', service_access('invoices')->>'reason' = 'gratuit_pour_vous');
select t.as_user(:TOM);
select t.ok('exception : les autres ne sont pas concernés', service_access('invoices')->>'reason' = 'formule_requise');
select t.as_user(:ADMIN);
select admin_revoke_entitlement((select id from entitlements where user_id = :KARIM));
select t.as_user(:KARIM);
select t.ok('gratuité : retirée = accès perdu', service_access('invoices')->>'reason' = 'formule_requise');

-- ---------- Tarifs et promotions ----------
select t.as_user(:ADMIN);
select t.ok('tarifs : valeurs de départ', (select price_once_cents from plans where key = 'activation') = 2990
  and (select price_month_cents from plans where key = 'pro') = 990 and (select price_year_cents from plans where key = 'premium') = 19900);
update plans set price_month_cents = 1290 where key = 'pro';
insert into promotions (code, name, plan_key, kind, value, ends_at) values ('NOEL', 'Noël', 'premium', 'percent', 30, now() + interval '30 days');
select t.throws('promotions : pourcentage > 100 refusé', $$insert into promotions (code, name, kind, value) values ('TROP', 'x', 'percent', 150)$$);
select t.ok('historique : changement de prix tracé',
  (select count(*) from audit_log where target_type = 'plans' and details->'apres'->>'price_month_cents' = '1290') = 1);
select t.ok('historique : modifications des services tracées', (select count(*) from audit_log where target_type = 'platform_services') >= 3);
select t.as_user(:KARIM);
select t.ok('promotions : invisibles des chauffeurs', (select count(*) from promotions) = 0);
update plans set price_month_cents = 1 where key = 'pro';
select t.ok('tarifs : prix inchangé', (select price_month_cents from plans where key = 'pro') = 1290);
select t.as_user(:SOPHIE);
update plans set price_month_cents = 1 where key = 'pro';
select t.ok('tarifs : un admin sans « pricing » ne modifie pas les prix', (select price_month_cents from plans where key = 'pro') = 1290);
select t.as_user(:ADMIN);
select admin_remove(:SOPHIE);
select t.as_user(:SOPHIE);
select t.ok('admins : retrait effectif', my_admin() = 'null'::jsonb);

reset role;
