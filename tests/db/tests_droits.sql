-- Droits minimaux (migration 013)
\set ON_ERROR_STOP on
set client_min_messages = warning;
reset role;
select t.ok('droits : un visiteur anonyme n''appelle que les 4 fonctions publiques',
  (select coalesce(string_agg(p.proname, ',' order by p.proname), '') from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef and has_function_privilege('anon', p.oid, 'execute'))
  = 'get_driver_card,get_driver_pro_page,public_plans,push_public_key');
select t.ok('droits : aucune fonction de déclencheur appelable par un utilisateur connecté',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and pg_get_function_result(p.oid) = 'trigger'
               and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))));
select t.ok('droits : les fonctions utilisées par l''application restent appelables une fois connecté',
  (select bool_and(has_function_privilege('authenticated', p.oid, 'execute')) from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('trigger_sos','send_quote','push_register','my_admin','loyalty_status',
      'issue_invoice','delete_my_account','create_report','answer_quote','admin_stats','add_driver_by_code','account_deletion_preview','is_admin','has_perm','is_contact','service_ok')));
select t.ok('droits : le serveur garde les fonctions de paiement',
  has_function_privilege('service_role', 'public.stripe_apply(jsonb)', 'execute') and not has_function_privilege('authenticated', 'public.stripe_apply(jsonb)', 'execute'));
select t.ok('droits : TRUNCATE retiré aux rôles de l''API',
  not exists (select 1 from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon','authenticated') and privilege_type in ('TRUNCATE','TRIGGER','REFERENCES')));
select t.ok('droits : search_path fixé partout',
  not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
               and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') -- fonctions des extensions exclues
               and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')));
set role anon;
select t.as_user(null);
select t.ok('droits : la carte chauffeur reste publique', (select count(*) from get_driver_card('XXXXXXX')) = 0);
select t.ok('droits : les formules restent publiques (maintien en activité)', jsonb_typeof(public_plans()) = 'array');
select t.throws('droits : un anonyme ne peut plus tester un lien client-chauffeur', $$select is_contact('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000d')$$, 'permission denied');
select t.throws('droits : un anonyme ne peut plus savoir si un compte est suspendu', $$select is_suspended('00000000-0000-0000-0000-00000000000a')$$, 'permission denied');
reset role;
