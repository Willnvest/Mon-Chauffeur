-- =====================================================================
-- Migration 013 — droits minimaux (contrôle de sécurité du 16 décembre 2026)
-- Ne supprime aucune donnée. Retire seulement des droits inutiles :
-- 1. Un visiteur non connecté ne peut plus appeler que les 4 fonctions publiques
--    (carte chauffeur, page pro, formules, clé des notifications).
-- 2. Les fonctions de déclencheur ne sont plus appelables par l'API.
-- 3. TRUNCATE, REFERENCES et TRIGGER sont retirés aux rôles de l'API.
-- 4. Les fonctions de contrôle reçoivent un search_path fixe.
-- Retour arrière : supabase/outils/RETOUR_ARRIERE_013.sql
-- =====================================================================

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.prosecdef, pg_get_function_result(p.oid) = 'trigger' as declencheur
      from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.prosecdef or pg_get_function_result(p.oid) = 'trigger')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    if f.declencheur then
      execute format('revoke execute on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;

-- Ce que voit un visiteur non connecté (page /d/CODE, accueil, maintien en activité)
grant execute on function public.get_driver_card(text), public.get_driver_pro_page(text),
  public.public_plans(), public.push_public_key() to anon;

-- Le serveur (fonctions Supabase) garde tous ses droits
grant execute on all functions in schema public to service_role;

-- Aucun rôle de l'API n'a besoin de vider ou de lier des tables
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke truncate, references, trigger on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;

-- search_path fixe (avertissement « Function Search Path Mutable »)
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
              and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))
  loop
    execute format('alter function %s set search_path = public, extensions, pg_temp', f.sig);
  end loop;
end $$;

insert into public.schema_version (version, description) values ('20261222000013', 'Droits minimaux') on conflict do nothing;

select 'MISE A JOUR 013 OK' as resultat, (select count(*) from public.schema_version) as migrations;
