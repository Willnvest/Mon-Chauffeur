-- Retour arrière de la migration 013 : rend aux visiteurs anonymes l'accès aux fonctions, comme avant.
-- À n'utiliser que si une fonction de l'application ne marche plus après la 013. Ne touche aucune donnée.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
  loop execute format('grant execute on function %s to anon, authenticated', f.sig); end loop;
end $$;
delete from public.schema_version where version = '20261222000013';
