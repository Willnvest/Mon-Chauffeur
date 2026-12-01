-- Mon Chauffeur — désignation de l'administrateur principal
-- 1) vérifie que la mise à jour 004 est bien installée
do $$ begin
  if to_regclass('public.admins') is null then
    raise exception 'MISE A JOUR 004 ABSENTE : relancez d''abord le fichier MISE_A_JOUR_004_administration.sql';
  end if;
end $$;
-- 2) le compte willnvest.mars@gmail.com doit déjà exister dans l'application
select public.bootstrap_owner('willnvest.mars@gmail.com');
