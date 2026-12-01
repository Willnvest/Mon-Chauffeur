-- =====================================================================
-- VTC Direct — migration 002 : photos (Storage) et temps réel (Realtime)
-- Spécifique à Supabase.
-- =====================================================================

-- Bucket public en lecture pour les photos (profil, véhicule).
-- Chaque utilisateur n'écrit que dans son propre dossier : <uid>/fichier
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "media_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "media_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Temps réel : messages, réservations, statut des chauffeurs
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.bookings;
alter publication supabase_realtime add table public.drivers;

insert into public.schema_version (version, description)
values ('20261201000002', 'Stockage des photos et temps réel');
