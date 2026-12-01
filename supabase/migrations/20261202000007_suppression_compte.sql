-- =====================================================================
-- Migration 007 — Suppression de compte (RGPD, droit à l'effacement)
-- Effacement immédiat des données personnelles. Exception légale : les factures émises
-- sont conservées 10 ans (Code de commerce L123-22), avec les informations figées à l'émission.
-- =====================================================================

-- Les courses et factures survivent à la suppression d'un des deux comptes (historique de l'autre)
alter table public.bookings alter column client_id drop not null, alter column driver_id drop not null;
alter table public.bookings drop constraint bookings_client_id_fkey,
  add constraint bookings_client_id_fkey foreign key (client_id) references public.profiles(id) on delete set null;
alter table public.bookings drop constraint bookings_driver_id_fkey,
  add constraint bookings_driver_id_fkey foreign key (driver_id) references public.drivers(id) on delete set null;
alter table public.bookings drop constraint bookings_cancelled_by_fkey,
  add constraint bookings_cancelled_by_fkey foreign key (cancelled_by) references public.profiles(id) on delete set null;
alter table public.invoices alter column driver_id drop not null;
alter table public.invoices drop constraint invoices_driver_id_fkey,
  add constraint invoices_driver_id_fkey foreign key (driver_id) references public.drivers(id) on delete set null;

-- Facture émise : pendant une suppression de compte, seul le lien vers le compte supprimé disparaît
create or replace function public.invoice_guard() returns trigger
language plpgsql as $$
declare ignore text[] := array['paid_at','payment_method','sent_at','updated_at'];
begin
  if tg_op = 'DELETE' then
    if old.status = 'issued' then
      raise exception 'Une facture émise ne peut pas être supprimée (établir un avoir)';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.number is not null then
      raise exception 'Une facture est toujours créée en brouillon';
    end if;
    return new;
  end if;
  if old.status = 'issued' then
    if coalesce(current_setting('vtc.deleting', true), '') = 'on' then
      if new.driver_id is null then ignore := ignore || 'driver_id'::text; end if;
      if new.client_profile_id is null then ignore := ignore || 'client_profile_id'::text; end if;
    end if;
    if (to_jsonb(new) - ignore) <> (to_jsonb(old) - ignore) then
      raise exception 'Une facture émise est définitive : seul le suivi du paiement peut changer. Pour corriger, établissez un avoir.';
    end if;
    return new;
  end if;
  if new.status = 'issued' and coalesce(current_setting('vtc.issuing', true), '') <> 'on' then
    raise exception 'Utiliser la fonction d''émission';
  end if;
  if new.status = 'draft' and (new.number is not null) then
    raise exception 'Numéro attribué uniquement à l''émission';
  end if;
  return new;
end $$;

-- Documents : un relecteur supprimé disparaît de la fiche du document (sans autre modification possible)
create or replace function public.driver_documents_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'pending'; new.reviewed_by := null; new.reviewed_at := null; new.reject_reason := null;
    new.created_at := now();
    if new.driver_id is distinct from auth.uid() and auth.uid() is not null then raise exception 'Action non autorisée'; end if;
    if split_part(new.file_path, '/', 1) <> new.driver_id::text then raise exception 'Emplacement du fichier invalide'; end if;
  elsif current_setting('vtc.deleting', true) = 'on'
        and (to_jsonb(new) - 'reviewed_by') = (to_jsonb(old) - 'reviewed_by') and new.reviewed_by is null then
    return new;
  elsif current_setting('vtc.admin_action', true) is distinct from 'on' then
    raise exception 'Un document envoyé ne peut plus être modifié : envoyez-en un nouveau';
  end if;
  return new;
end $$;

-- Ce qui sera supprimé / conservé (affiché avant confirmation)
create or replace function public.account_deletion_preview() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'upcoming', (select count(*) from bookings where (client_id = auth.uid() or driver_id = auth.uid())
                   and status in ('pending','accepted') and pickup_at > now() - interval '1 hour'),
    'in_progress', (select count(*) from bookings where (client_id = auth.uid() or driver_id = auth.uid()) and status = 'in_progress'),
    'invoices_kept', (select count(*) from invoices where (driver_id = auth.uid() or client_profile_id = auth.uid()) and status = 'issued'),
    'is_owner', exists (select 1 from admins where user_id = auth.uid() and is_owner));
$$;

create or replace function public.delete_my_account(p_confirm text) returns void
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid();
begin
  if u is null then raise exception 'Connexion requise'; end if;
  if p_confirm is distinct from 'SUPPRIMER' then raise exception 'Confirmation incorrecte : tapez SUPPRIMER'; end if;
  if exists (select 1 from admins where user_id = u and is_owner) then
    raise exception 'L''administrateur principal ne peut pas supprimer son compte (transférez d''abord ce rôle)'; end if;
  if exists (select 1 from bookings where (client_id = u or driver_id = u) and status = 'in_progress') then
    raise exception 'Une course est en cours : terminez-la avant de supprimer votre compte'; end if;

  -- 1. Courses à venir : annulées proprement (l'autre personne est prévenue)
  update bookings set status = 'cancelled' where client_id = u and status in ('pending','accepted');
  update bookings set status = 'refused' where driver_id = u and status = 'pending';
  update bookings set status = 'cancelled' where driver_id = u and status = 'accepted';
  -- 2. Brouillons de facture du chauffeur : supprimés (jamais émis, donc sans valeur légale)
  delete from invoices where driver_id = u and status = 'draft';
  -- 3. Trace minimale, sans donnée personnelle
  perform log_action('account.deleted', 'profile', u::text, jsonb_build_object('role', (select role from profiles where id = u)));

  -- 4. Effacement : opération interne (les règles « utilisateur » ne s'appliquent plus)
  perform set_config('vtc.deleting', 'on', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  -- données client figées sur les courses de l'autre partie
  update bookings set client_name = 'Compte supprimé', client_phone = null, notes = null where client_id = u;
  delete from auth.users where id = u;  -- profil, chauffeur, messages, contacts, dépenses… suivent en cascade
end $$;

-- Pour effacer ses photos, chacun doit pouvoir lister son propre dossier
drop policy if exists "media_select_own" on storage.objects;
create policy "media_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);

revoke all on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text), public.account_deletion_preview() to authenticated;

insert into public.schema_version (version, description) values ('20261202000007', 'Suppression de compte (RGPD)');
