-- =====================================================================
-- Migration 003 : droits d'accès explicites pour l'API de l'application.
-- Les nouveaux projets Supabase n'accordent plus ces droits automatiquement.
-- Sans risque : la sécurité reste assurée ligne par ligne par les règles RLS.
-- Ré-exécutable.
-- =====================================================================
grant usage on schema public to anon, authenticated;

-- Utilisateurs connectés : accès aux tables, filtré par les règles RLS
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- Visiteurs non connectés (page du QR code) : uniquement la carte publique du chauffeur
grant execute on function public.get_driver_card(text) to anon, authenticated;

-- Fonctions de l'application (les fonctions sensibles restent fermées aux visiteurs)
grant execute on function public.issue_invoice(uuid, date) to authenticated;
grant execute on function public.create_credit_note(uuid) to authenticated;
grant execute on function public.add_driver_by_code(text) to authenticated;
grant execute on function public.mark_conversation_read(uuid, uuid) to authenticated;
grant execute on function public.driver_stats(date, date) to authenticated;

-- Tables futures : mêmes droits automatiquement
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;

insert into public.schema_version (version, description)
values ('20261201000003', 'Droits d''accès explicites pour l''API')
on conflict (version) do nothing;
