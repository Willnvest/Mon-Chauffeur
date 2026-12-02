-- MON CHAUFFEUR — Mise à jour groupée 007 à 010 (à exécuter UNE fois dans Supabase › SQL Editor)
-- Contient : suppression de compte (RGPD), fiabilité, sécurité (SOS, signalements), outils pro.

-- >>> supabase/migrations/20261202000007_suppression_compte.sql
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

-- >>> supabase/migrations/20261202000008_fiabilite.sql
-- =====================================================================
-- Migration 008 — Fiabilité des réservations et de la messagerie
-- Anti-doublon, limites anti-abus, demandes expirées, conflits d'horaires.
-- =====================================================================

create or replace function public.booking_limits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is null then return new; end if;
    -- double appui / réseau instable : la même demande n'est enregistrée qu'une fois
    if exists (select 1 from bookings where client_id = new.client_id and driver_id = new.driver_id
                 and status in ('pending','accepted') and abs(extract(epoch from (pickup_at - new.pickup_at))) < 300) then
      raise exception 'Vous avez déjà une demande auprès de ce chauffeur à cette heure-là';
    end if;
    if (select count(*) from bookings where client_id = new.client_id and driver_id = new.driver_id and status = 'pending') >= 5 then
      raise exception 'Trop de demandes en attente auprès de ce chauffeur : attendez sa réponse';
    end if;
    if (select count(*) from bookings where client_id = new.client_id and status = 'pending') >= 10 then
      raise exception 'Trop de demandes en attente : attendez les réponses de vos chauffeurs';
    end if;
    return new;
  end if;
  -- une demande dont l'heure est passée depuis plus de 2 h ne peut plus être acceptée
  if old.status = 'pending' and new.status = 'accepted' and old.pickup_at < now() - interval '2 hours' then
    raise exception 'Cette demande a expiré (heure de prise en charge dépassée)';
  end if;
  return new;
end $$;
drop trigger if exists t_bookings_limits on public.bookings;
create trigger t_bookings_limits before insert or update of status on public.bookings
  for each row execute function public.booking_limits();

create or replace function public.message_limits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and (select count(*) from messages where sender_id = new.sender_id and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'Trop de messages envoyés en une minute : patientez un instant';
  end if;
  return new;
end $$;
drop trigger if exists t_messages_limits on public.messages;
create trigger t_messages_limits before insert on public.messages for each row execute function public.message_limits();

-- Courses du chauffeur qui se chevauchent avec celle-ci (± 1 h) : affiché avant d'accepter
create or replace function public.booking_conflicts(p_booking uuid)
returns table (id uuid, pickup_at timestamptz, pickup_address text, status text)
language sql stable security definer set search_path = public as $$
  select o.id, o.pickup_at, o.pickup_address, o.status
    from bookings b join bookings o on o.driver_id = b.driver_id and o.id <> b.id
   where b.id = p_booking and b.driver_id = auth.uid()
     and o.status in ('accepted','in_progress')
     and o.pickup_at between b.pickup_at - interval '1 hour' and b.pickup_at + interval '1 hour'
   order by o.pickup_at;
$$;
grant execute on function public.booking_conflicts(uuid) to authenticated;

insert into public.schema_version (version, description) values ('20261202000008', 'Fiabilité : anti-doublon, limites, conflits d''horaires');

-- >>> supabase/migrations/20261202000009_securite.sql
-- =====================================================================
-- Migration 009 — Sécurité réciproque (toujours gratuite)
-- SOS, contacts de confiance (3 max), signalements, blocage, incidents traités par l'équipe.
-- Position : collectée UNIQUEMENT au déclenchement d'un SOS, avec l'accord de la personne,
-- visible par l'équipe habilitée seulement, chaque consultation est journalisée, effacée après 30 jours.
-- =====================================================================

-- ---------- Blocage réciproque ----------
alter table public.contacts add column if not exists blocked_by_client boolean not null default false;
alter table public.contacts add column if not exists blocked_by_driver boolean not null default false;

create or replace function public.is_contact(p_client uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.contacts c where c.client_id = p_client and c.driver_id = p_driver
                   and not c.blocked_by_client and not c.blocked_by_driver);
$$;

create or replace function public.contacts_guard() returns trigger
language plpgsql as $$
begin
  if auth.uid() is null then return new; end if;
  if new.client_id <> old.client_id or new.driver_id <> old.driver_id then
    raise exception 'Champs non modifiables';
  end if;
  if auth.uid() = old.client_id then
    if new.driver_favorite <> old.driver_favorite or new.driver_note is distinct from old.driver_note
       or new.blocked_by_driver <> old.blocked_by_driver then
      raise exception 'Réservé au chauffeur';
    end if;
  elsif auth.uid() = old.driver_id then
    if new.client_favorite <> old.client_favorite or new.hidden_by_client <> old.hidden_by_client
       or new.blocked_by_client <> old.blocked_by_client then
      raise exception 'Réservé au client';
    end if;
  end if;
  return new;
end $$;

-- ---------- Contacts de confiance (3 au maximum) ----------
create table if not exists public.trusted_contacts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 80),
  phone       text not null check (phone ~ '^\+?[0-9 .()-]{6,20}$'),
  created_at  timestamptz not null default now()
);
create index if not exists trusted_contacts_user on public.trusted_contacts (user_id);
alter table public.trusted_contacts enable row level security;
grant select, insert, update, delete on public.trusted_contacts to authenticated;
create policy tc_own on public.trusted_contacts for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function public.trusted_contacts_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from trusted_contacts where user_id = new.user_id) >= 3 then
    raise exception 'Au maximum 3 contacts de confiance';
  end if;
  return new;
end $$;
create trigger t_trusted_contacts_limit before insert on public.trusted_contacts for each row execute function public.trusted_contacts_limit();

-- ---------- Alertes SOS ----------
create table if not exists public.safety_alerts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid references public.profiles(id) on delete set null,
  booking_id    uuid references public.bookings(id) on delete set null,
  other_user_id uuid references public.profiles(id) on delete set null,  -- l'autre personne de la course
  created_at    timestamptz not null default now(),
  lat           double precision check (lat between -90 and 90),
  lng           double precision check (lng between -180 and 180),
  accuracy_m    integer check (accuracy_m between 0 and 100000),
  location_shared boolean not null default false,
  status        text not null default 'open' check (status in ('open','acknowledged','resolved')),
  handled_by    uuid references public.profiles(id) on delete set null,
  handled_at    timestamptz,
  admin_note    text check (char_length(admin_note) <= 2000)
);
create index if not exists safety_alerts_status on public.safety_alerts (status, created_at desc);
alter table public.safety_alerts enable row level security;
grant select on public.safety_alerts to authenticated;
-- la personne voit ses alertes ; l'équipe passe par les fonctions (consultation journalisée)
create policy alerts_own on public.safety_alerts for select to authenticated using (user_id = auth.uid());

create table if not exists public.location_access_log (
  id        bigint generated always as identity primary key,
  alert_id  uuid not null,
  viewer_id uuid,
  at        timestamptz not null default now(),
  purpose   text not null
);
alter table public.location_access_log enable row level security;
revoke all on public.location_access_log from anon, authenticated;

-- Effacement automatique des positions après 30 jours
create or replace function public.purge_old_locations() returns void
language sql security definer set search_path = public as $$
  update safety_alerts set lat = null, lng = null, accuracy_m = null
   where created_at < now() - interval '30 days' and lat is not null;
$$;
revoke all on function public.purge_old_locations() from public, anon, authenticated;

-- Prévenir l'équipe habilitée (permission « incidents ») par notification
create or replace function public.notify_safety_team(p_title text, p_body text, p_hash text)
returns void language plpgsql security definer set search_path = public as $$
declare a record;
begin
  for a in select user_id from admins where is_owner or 'incidents' = any(permissions) loop
    perform push_send(a.user_id, p_title, p_body, p_hash);
  end loop;
end $$;
revoke all on function public.notify_safety_team(text, text, text) from public, anon, authenticated;

create or replace function public.trigger_sos(p_booking uuid default null, p_lat double precision default null,
  p_lng double precision default null, p_accuracy integer default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); b bookings; other uuid; id uuid;
begin
  if u is null then raise exception 'Connexion requise'; end if;
  if p_booking is not null then
    select * into b from bookings where bookings.id = p_booking and (client_id = u or driver_id = u);
    if b.id is null then raise exception 'Course introuvable'; end if;
    other := case when b.client_id = u then b.driver_id else b.client_id end;
  end if;
  -- anti-abus : 1 alerte par minute (une alerte ouverte reste valable)
  if exists (select 1 from safety_alerts where user_id = u and created_at > now() - interval '1 minute') then
    return (select sa.id from safety_alerts sa where sa.user_id = u order by created_at desc limit 1);
  end if;
  perform purge_old_locations();
  insert into safety_alerts (user_id, booking_id, other_user_id, lat, lng, accuracy_m, location_shared)
  values (u, b.id, other, p_lat, p_lng, p_accuracy, p_lat is not null and p_lng is not null)
  returning safety_alerts.id into id;
  perform log_action('safety.sos', 'safety_alert', id::text, jsonb_build_object('booking', b.id, 'location_shared', p_lat is not null));
  perform notify_safety_team('🚨 Alerte SOS',
    coalesce((select first_name || ' ' || left(coalesce(last_name, ''), 1) from profiles where profiles.id = u), 'Un utilisateur')
      || case when b.id is not null then ' · course en cours' else '' end,
    '/admin/incident/' || id);
  return id;
end $$;

-- ---------- Signalements ----------
create table if not exists public.reports (
  id               uuid primary key default gen_random_uuid(),
  reporter_id      uuid references public.profiles(id) on delete set null,
  reported_user_id uuid references public.profiles(id) on delete set null,
  booking_id       uuid references public.bookings(id) on delete set null,
  category         text not null check (category in ('comportement','conduite','harcelement','securite','fraude','vehicule','autre')),
  description      text not null check (char_length(btrim(description)) between 10 and 2000),
  status           text not null default 'open' check (status in ('open','investigating','closed')),
  admin_note       text check (char_length(admin_note) <= 2000),
  handled_by       uuid references public.profiles(id) on delete set null,
  handled_at       timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists reports_status on public.reports (status, created_at desc);
alter table public.reports enable row level security;
grant select on public.reports to authenticated;
-- l'auteur suit son signalement ; la personne signalée ne le voit jamais (protection de l'auteur)
create policy reports_own on public.reports for select to authenticated using (reporter_id = auth.uid());
create policy reports_admin on public.reports for select to authenticated using (has_perm('incidents'));

create or replace function public.create_report(p_reported uuid, p_category text, p_description text, p_booking uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); id uuid;
begin
  if u is null then raise exception 'Connexion requise'; end if;
  if p_reported = u then raise exception 'Vous ne pouvez pas vous signaler vous-même'; end if;
  -- on ne signale qu'une personne avec qui on a un lien réel (contact ou course)
  if not exists (select 1 from contacts where (client_id = u and driver_id = p_reported) or (client_id = p_reported and driver_id = u)) then
    raise exception 'Vous ne pouvez signaler qu''une personne avec qui vous êtes en relation';
  end if;
  if p_booking is not null and not exists (select 1 from bookings where bookings.id = p_booking and ((client_id = u and driver_id = p_reported) or (client_id = p_reported and driver_id = u))) then
    raise exception 'Course introuvable';
  end if;
  if (select count(*) from reports where reporter_id = u and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Trop de signalements aujourd''hui : l''équipe traite déjà vos demandes';
  end if;
  insert into reports (reporter_id, reported_user_id, booking_id, category, description)
  values (u, p_reported, p_booking, p_category, btrim(p_description)) returning reports.id into id;
  perform log_action('safety.report', 'report', id::text, jsonb_build_object('category', p_category));
  perform notify_safety_team('Nouveau signalement', 'Catégorie : ' || p_category, '/admin/incident/r-' || id);
  return id;
end $$;

-- ---------- Traitement par l'équipe (permission « incidents ») ----------
create or replace function public.admin_list_incidents(p_status text default 'open')
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('incidents') then raise exception 'Permission refusée'; end if;
  perform purge_old_locations();
  return jsonb_build_object(
    'alerts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', 'sos', 'created_at', a.created_at, 'status', a.status,
        'user', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'role', p.role) from profiles p where p.id = a.user_id),
        'location_shared', a.location_shared, 'booking_id', a.booking_id) order by a.created_at desc)
      from safety_alerts a where p_status = 'all' or a.status <> 'resolved'), '[]'::jsonb),
    'reports', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'kind', 'report', 'created_at', r.created_at, 'status', r.status,
        'category', r.category,
        'reporter', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'role', p.role) from profiles p where p.id = r.reporter_id),
        'reported', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'role', p.role) from profiles p where p.id = r.reported_user_id))
        order by r.created_at desc)
      from reports r where p_status = 'all' or r.status <> 'closed'), '[]'::jsonb));
end $$;

-- Détail d'une alerte : la consultation de la position est journalisée
create or replace function public.admin_get_alert(p_id uuid, p_location boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a safety_alerts; r jsonb;
begin
  if not has_perm('incidents') then raise exception 'Permission refusée'; end if;
  perform purge_old_locations();
  select * into a from safety_alerts where id = p_id;
  if a.id is null then raise exception 'Alerte introuvable'; end if;
  if not p_location then a.lat := null; a.lng := null; a.accuracy_m := null;  -- position seulement sur demande explicite
  elsif a.lat is not null then
    insert into location_access_log (alert_id, viewer_id, purpose) values (a.id, auth.uid(), 'traitement alerte SOS');
  end if;
  select to_jsonb(a) || jsonb_build_object(
    'user', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'phone', p.phone, 'role', p.role) from profiles p where p.id = a.user_id),
    'other', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'phone', p.phone, 'role', p.role) from profiles p where p.id = a.other_user_id),
    'booking', (select jsonb_build_object('pickup_address', b.pickup_address, 'dropoff_address', b.dropoff_address, 'pickup_at', b.pickup_at, 'status', b.status) from bookings b where b.id = a.booking_id),
    'trusted', (select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'phone', t.phone)), '[]'::jsonb) from trusted_contacts t where t.user_id = a.user_id),
    'views', (select count(*) from location_access_log l where l.alert_id = a.id)) into r;
  return r;
end $$;

create or replace function public.admin_get_report(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r reports;
begin
  if not has_perm('incidents') then raise exception 'Permission refusée'; end if;
  select * into r from reports where id = p_id;
  if r.id is null then raise exception 'Signalement introuvable'; end if;
  return to_jsonb(r) || jsonb_build_object(
    'reporter', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'phone', p.phone, 'role', p.role) from profiles p where p.id = r.reporter_id),
    'reported', (select jsonb_build_object('id', p.id, 'name', p.first_name || ' ' || p.last_name, 'phone', p.phone, 'role', p.role, 'suspended', p.suspended_at is not null) from profiles p where p.id = r.reported_user_id),
    'booking', (select jsonb_build_object('pickup_address', b.pickup_address, 'pickup_at', b.pickup_at, 'status', b.status) from bookings b where b.id = r.booking_id),
    'previous', (select count(*) from reports x where x.reported_user_id = r.reported_user_id and x.id <> r.id));
end $$;

create or replace function public.admin_handle_incident(p_kind text, p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('incidents') then raise exception 'Permission refusée'; end if;
  if p_kind = 'sos' then
    if p_status not in ('open','acknowledged','resolved') then raise exception 'Statut invalide'; end if;
    update safety_alerts set status = p_status, admin_note = coalesce(p_note, admin_note), handled_by = auth.uid(), handled_at = now() where id = p_id;
  elsif p_kind = 'report' then
    if p_status not in ('open','investigating','closed') then raise exception 'Statut invalide'; end if;
    update reports set status = p_status, admin_note = coalesce(p_note, admin_note), handled_by = auth.uid(), handled_at = now() where id = p_id;
  else raise exception 'Type inconnu'; end if;
  if not found then raise exception 'Élément introuvable'; end if;
  perform log_action('safety.' || p_kind || '.' || p_status, p_kind, p_id::text, jsonb_build_object('note', p_note is not null));
end $$;

create or replace function public.admin_location_log(p_id uuid)
returns table (at timestamptz, viewer text, purpose text)
language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('incidents') then raise exception 'Permission refusée'; end if;
  return query select l.at, coalesce(p.first_name || ' ' || p.last_name, '—'), l.purpose
    from location_access_log l left join profiles p on p.id = l.viewer_id where l.alert_id = p_id order by l.at desc;
end $$;

-- Courses et messages restent possibles entre personnes non bloquées uniquement (is_contact ci-dessus).
-- L'export et la suppression de compte incluent ces données (cascade / anonymisation).
revoke all on function public.trigger_sos(uuid, double precision, double precision, integer), public.create_report(uuid, text, text, uuid),
  public.admin_list_incidents(text), public.admin_get_alert(uuid, boolean), public.admin_get_report(uuid),
  public.admin_handle_incident(text, uuid, text, text), public.admin_location_log(uuid) from public, anon;
grant execute on function public.trigger_sos(uuid, double precision, double precision, integer), public.create_report(uuid, text, text, uuid),
  public.admin_list_incidents(text), public.admin_get_alert(uuid, boolean), public.admin_get_report(uuid),
  public.admin_handle_incident(text, uuid, text, text), public.admin_location_log(uuid) to authenticated;

insert into public.schema_version (version, description) values ('20261202000009', 'Sécurité réciproque : SOS, contacts de confiance, signalements, blocage');

-- >>> supabase/migrations/20261202000010_outils_pro.sql
-- =====================================================================
-- Migration 010 — Outils professionnels du chauffeur
-- Grille tarifaire, devis, page professionnelle, fidélité, automatisations.
-- Chaque outil est un service réglable dans le centre de tarification (gratuit par défaut).
-- =====================================================================

insert into public.platform_services (key, name, description, is_safety, position) values
  ('loyalty',     'Fidélité',                 'Récompenses pour les clients réguliers', false, 125),
  ('einvoicing',  'Facture électronique',     'Factures au format Factur-X', false, 65),
  ('automations', 'Automatisations',          'Rappels de course, relances, alertes d''échéance', false, 135)
on conflict (key) do nothing;

-- Accès à un service pour un compte donné (usage interne : contrôles côté serveur)
create or replace function public.service_ok(p_service text, p_user uuid)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare s platform_services; o billing_overrides;
begin
  select * into s from platform_services where key = p_service;
  if s.key is null or not s.enabled then return false; end if;
  if s.is_safety or not s.billing_enabled then return true; end if;
  select * into o from billing_overrides where user_id = p_user and service_key = p_service;
  if o.user_id is not null and not o.billing_enabled then return true; end if;
  return exists (select 1 from entitlements e join plan_services ps on ps.plan_key = e.plan_key
                  where e.user_id = p_user and ps.service_key = p_service and e.revoked_at is null
                    and e.starts_at <= now() and (e.ends_at is null or e.ends_at > now()));
end $$;
revoke all on function public.service_ok(text, uuid) from public, anon;
grant execute on function public.service_ok(text, uuid) to authenticated;  -- ne révèle que l'accès, utilisé par les règles RLS

-- ---------------------------------------------------------------- Grille tarifaire
create table if not exists public.driver_pricing (
  driver_id     uuid primary key references public.drivers(id) on delete cascade,
  base_fare     numeric(8,2) not null default 0 check (base_fare between 0 and 1000),
  per_km        numeric(8,2) not null default 0 check (per_km between 0 and 100),
  per_min       numeric(8,2) not null default 0 check (per_min between 0 and 100),
  minimum_fare  numeric(8,2) not null default 0 check (minimum_fare between 0 and 1000),
  night_pct     numeric(5,2) not null default 0 check (night_pct between 0 and 200),   -- 21 h – 6 h
  weekend_pct   numeric(5,2) not null default 0 check (weekend_pct between 0 and 200), -- samedi, dimanche, jours fériés
  extra_passenger numeric(8,2) not null default 0 check (extra_passenger between 0 and 200), -- au-delà de 4
  luggage_fee   numeric(8,2) not null default 0 check (luggage_fee between 0 and 100),       -- par bagage au-delà de 2
  updated_at    timestamptz not null default now()
);
create table if not exists public.driver_flat_rates (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  label       text not null check (char_length(btrim(label)) between 2 and 80),
  price       numeric(8,2) not null check (price between 0 and 10000),
  position    int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists driver_flat_rates_driver on public.driver_flat_rates (driver_id, position);
alter table public.driver_pricing enable row level security;
alter table public.driver_flat_rates enable row level security;
grant select, insert, update, delete on public.driver_pricing, public.driver_flat_rates to authenticated;
create policy pricing_read on public.driver_pricing for select to authenticated using (driver_id = auth.uid());
create policy pricing_write on public.driver_pricing for insert to authenticated with check (driver_id = auth.uid() and service_ok('pricing_grid', auth.uid()));
create policy pricing_update on public.driver_pricing for update to authenticated using (driver_id = auth.uid()) with check (service_ok('pricing_grid', auth.uid()));
create policy flat_read on public.driver_flat_rates for select to authenticated using (driver_id = auth.uid());
create policy flat_write on public.driver_flat_rates for insert to authenticated with check (driver_id = auth.uid() and service_ok('pricing_grid', auth.uid()));
create policy flat_update on public.driver_flat_rates for update to authenticated using (driver_id = auth.uid()) with check (service_ok('pricing_grid', auth.uid()));
create policy flat_delete on public.driver_flat_rates for delete to authenticated using (driver_id = auth.uid());
create trigger t_pricing_upd before update on public.driver_pricing for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- Devis
create table if not exists public.quote_counters (driver_id uuid references public.drivers(id) on delete cascade, year int, last_seq int not null default 0, primary key (driver_id, year));
alter table public.quote_counters enable row level security;
revoke all on public.quote_counters from anon, authenticated;

create table if not exists public.quotes (
  id              uuid primary key default gen_random_uuid(),
  driver_id       uuid references public.drivers(id) on delete cascade,
  client_id       uuid references public.profiles(id) on delete set null,
  number          text,
  client_name     text not null default '' check (char_length(client_name) <= 160),
  pickup_address  text not null check (char_length(pickup_address) between 3 and 300),
  dropoff_address text not null check (char_length(dropoff_address) between 3 and 300),
  pickup_at       timestamptz not null,
  passengers      int not null default 1 check (passengers between 1 and 8),
  luggage         int not null default 0 check (luggage between 0 and 10),
  details         text check (char_length(details) <= 1000),
  amount_ttc      numeric(10,2) not null check (amount_ttc between 0 and 100000),
  vat_rate        numeric(5,2) not null default 0 check (vat_rate between 0 and 30),
  valid_until     date not null,
  status          text not null default 'draft' check (status in ('draft','sent','accepted','refused','cancelled')),
  booking_id      uuid references public.bookings(id) on delete set null,
  refusal_reason  text check (char_length(refusal_reason) <= 500),
  created_at      timestamptz not null default now(),
  sent_at         timestamptz,
  answered_at     timestamptz,
  updated_at      timestamptz not null default now()
);
create index if not exists quotes_driver on public.quotes (driver_id, created_at desc);
create index if not exists quotes_client on public.quotes (client_id, created_at desc);
alter table public.quotes enable row level security;
grant select, insert, update, delete on public.quotes to authenticated;
create policy quotes_driver_read on public.quotes for select to authenticated using (driver_id = auth.uid());
create policy quotes_client_read on public.quotes for select to authenticated using (client_id = auth.uid() and status <> 'draft');
create policy quotes_insert on public.quotes for insert to authenticated
  with check (driver_id = auth.uid() and service_ok('quotes', auth.uid()) and (client_id is null or is_contact(client_id, driver_id)));
create policy quotes_update on public.quotes for update to authenticated using (driver_id = auth.uid() and status = 'draft') with check (driver_id = auth.uid());
create policy quotes_delete on public.quotes for delete to authenticated using (driver_id = auth.uid() and status = 'draft');

create or replace function public.quote_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'draft'; new.number := null; new.sent_at := null; new.answered_at := null; new.booking_id := null;
    return new;
  end if;
  if coalesce(current_setting('vtc.deleting', true), '') = 'on' then return new; end if;  -- suppression d'un compte
  if coalesce(current_setting('vtc.quote_action', true), '') <> 'on' then
    if old.status <> 'draft' then raise exception 'Un devis envoyé ne peut plus être modifié (créez-en un nouveau)'; end if;
    if new.status <> 'draft' or new.number is distinct from old.number then raise exception 'Utilisez l''envoi du devis'; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger t_quotes_guard before insert or update on public.quotes for each row execute function public.quote_guard();

create or replace function public.send_quote(p_id uuid) returns text
language plpgsql security definer set search_path = public as $$
declare q quotes; y int := extract(year from now() at time zone 'Europe/Paris'); n int;
begin
  select * into q from quotes where id = p_id and driver_id = auth.uid() for update;
  if q.id is null then raise exception 'Devis introuvable'; end if;
  if q.status <> 'draft' then raise exception 'Ce devis a déjà été envoyé'; end if;
  if q.client_id is null then raise exception 'Choisissez le client destinataire'; end if;
  if q.valid_until < (now() at time zone 'Europe/Paris')::date then raise exception 'La date de validité est dépassée'; end if;
  insert into quote_counters (driver_id, year, last_seq) values (q.driver_id, y, 1)
    on conflict (driver_id, year) do update set last_seq = quote_counters.last_seq + 1 returning last_seq into n;
  perform set_config('vtc.quote_action', 'on', true);
  update quotes set status = 'sent', number = 'D-' || y || '-' || lpad(n::text, 4, '0'), sent_at = now(),
    client_name = coalesce(nullif(client_name, ''), (select btrim(first_name || ' ' || last_name) from profiles where id = q.client_id))
   where id = q.id;
  perform set_config('vtc.quote_action', 'off', true);
  perform push_send(q.client_id, 'Nouveau devis', to_char(q.amount_ttc, 'FM999990.00') || ' € · ' || q.pickup_address || ' → ' || q.dropoff_address, '/client/devis/' || q.id);
  return 'D-' || y || '-' || lpad(n::text, 4, '0');
end $$;

-- Réponse du client : accepté → la réservation est créée au prix du devis
create or replace function public.answer_quote(p_id uuid, p_accept boolean, p_phone text default null, p_reason text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare q quotes; bid uuid;
begin
  select * into q from quotes where id = p_id and client_id = auth.uid() for update;
  if q.id is null then raise exception 'Devis introuvable'; end if;
  if q.status <> 'sent' then raise exception 'Ce devis n''attend plus de réponse'; end if;
  if p_accept and q.valid_until < (now() at time zone 'Europe/Paris')::date then raise exception 'Ce devis a expiré : demandez-en un nouveau au chauffeur'; end if;
  if p_accept then
    insert into bookings (client_id, driver_id, pickup_address, dropoff_address, pickup_at, passengers, luggage, notes, price, client_phone)
    values (q.client_id, q.driver_id, q.pickup_address, q.dropoff_address, q.pickup_at, q.passengers, q.luggage,
            left('Devis ' || q.number || ' accepté' || coalesce(' — ' || q.details, ''), 1000), q.amount_ttc, p_phone)
    returning id into bid;
  end if;
  perform set_config('vtc.quote_action', 'on', true);
  update quotes set status = case when p_accept then 'accepted' else 'refused' end, answered_at = now(), booking_id = bid,
    refusal_reason = case when p_accept then null else left(p_reason, 500) end where id = q.id;
  perform set_config('vtc.quote_action', 'off', true);
  if not p_accept then
    perform push_send(q.driver_id, 'Devis refusé', q.number || coalesce(' · ' || p_reason, ''), '/chauffeur/devis/' || q.id);
  end if;
  return bid;
end $$;

create or replace function public.cancel_quote(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('vtc.quote_action', 'on', true);
  update quotes set status = 'cancelled' where id = p_id and driver_id = auth.uid() and status = 'sent';
  if not found then raise exception 'Seul un devis envoyé et sans réponse peut être retiré'; end if;
  perform set_config('vtc.quote_action', 'off', true);
end $$;

-- ---------------------------------------------------------------- Page professionnelle
alter table public.drivers add column if not exists pro_page_enabled boolean not null default false;
alter table public.drivers add column if not exists pro_show_prices boolean not null default false;
alter table public.drivers add column if not exists pro_zone text check (char_length(pro_zone) <= 120);

-- ---------------------------------------------------------------- Fidélité
create table if not exists public.loyalty_programs (
  driver_id      uuid primary key references public.drivers(id) on delete cascade,
  enabled        boolean not null default false,
  rides_required int not null default 10 check (rides_required between 2 and 50),
  reward_type    text not null default 'percent' check (reward_type in ('percent','amount')),
  reward_value   numeric(8,2) not null default 10 check (reward_value > 0 and reward_value <= 1000),
  updated_at     timestamptz not null default now(),
  check (reward_type <> 'percent' or reward_value <= 100)
);
create table if not exists public.loyalty_redemptions (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid references public.drivers(id) on delete cascade,
  client_id   uuid references public.profiles(id) on delete cascade,
  booking_id  uuid unique references public.bookings(id) on delete set null,
  discount    numeric(8,2) not null,
  created_at  timestamptz not null default now()
);
alter table public.loyalty_programs enable row level security;
alter table public.loyalty_redemptions enable row level security;
grant select, insert, update on public.loyalty_programs to authenticated;
grant select on public.loyalty_redemptions to authenticated;
create policy loyalty_own on public.loyalty_programs for select to authenticated using (driver_id = auth.uid());
create policy loyalty_ins on public.loyalty_programs for insert to authenticated with check (driver_id = auth.uid() and service_ok('loyalty', auth.uid()));
create policy loyalty_upd on public.loyalty_programs for update to authenticated using (driver_id = auth.uid()) with check (service_ok('loyalty', auth.uid()));
create policy redemptions_read on public.loyalty_redemptions for select to authenticated using (driver_id = auth.uid() or client_id = auth.uid());
create trigger t_loyalty_upd before update on public.loyalty_programs for each row execute function public.touch_updated_at();

create or replace function public.loyalty_status(p_driver uuid, p_client uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lp loyalty_programs; done int; used int; progress int;
begin
  if auth.uid() is distinct from p_driver and auth.uid() is distinct from p_client then raise exception 'Permission refusée'; end if;
  select * into lp from loyalty_programs where driver_id = p_driver;
  if lp.driver_id is null or not lp.enabled or not service_ok('loyalty', p_driver) then return jsonb_build_object('enabled', false); end if;
  select count(*) into done from bookings where driver_id = p_driver and client_id = p_client and status = 'completed';
  select count(*) into used from loyalty_redemptions where driver_id = p_driver and client_id = p_client;
  progress := greatest(done - used * lp.rides_required, 0);
  return jsonb_build_object('enabled', true, 'rides_required', lp.rides_required, 'reward_type', lp.reward_type, 'reward_value', lp.reward_value,
    'progress', least(progress, lp.rides_required), 'reward_available', progress >= lp.rides_required, 'rewards_used', used);
end $$;

-- Le chauffeur applique la récompense sur une course acceptée : le prix est réduit et la récompense consommée
create or replace function public.redeem_loyalty(p_booking uuid) returns numeric
language plpgsql security definer set search_path = public as $$
declare b bookings; lp loyalty_programs; st jsonb; disc numeric;
begin
  select * into b from bookings where id = p_booking and driver_id = auth.uid() for update;
  if b.id is null then raise exception 'Course introuvable'; end if;
  if b.status not in ('accepted','in_progress') then raise exception 'La récompense s''applique à une course acceptée'; end if;
  if b.price is null then raise exception 'Indiquez d''abord le prix de la course'; end if;
  if exists (select 1 from loyalty_redemptions where booking_id = b.id) then raise exception 'Récompense déjà appliquée à cette course'; end if;
  st := loyalty_status(b.driver_id, b.client_id);
  if not coalesce((st->>'reward_available')::boolean, false) then raise exception 'Aucune récompense disponible pour ce client'; end if;
  select * into lp from loyalty_programs where driver_id = b.driver_id;
  disc := round(case when lp.reward_type = 'percent' then b.price * lp.reward_value / 100 else least(lp.reward_value, b.price) end, 2);
  insert into loyalty_redemptions (driver_id, client_id, booking_id, discount) values (b.driver_id, b.client_id, b.id, disc);
  update bookings set price = b.price - disc,
    driver_message = left(coalesce(driver_message || ' · ', '') || 'Récompense fidélité : -' || to_char(disc, 'FM999990.00') || ' €', 500)
   where id = b.id;
  return disc;
end $$;

create or replace function public.get_driver_pro_page(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when d.id is null then null
    when not (d.pro_page_enabled and service_ok('pro_page', d.id)) then jsonb_build_object('enabled', false)
    else jsonb_build_object('enabled', true, 'zone', d.pro_zone,
      'prices', case when d.pro_show_prices and service_ok('pricing_grid', d.id) then jsonb_build_object(
          'grid', (select jsonb_build_object('base_fare', base_fare, 'per_km', per_km, 'per_min', per_min, 'minimum_fare', minimum_fare,
                     'night_pct', night_pct, 'weekend_pct', weekend_pct) from driver_pricing where driver_id = d.id),
          'flat', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'price', price) order by position, created_at) from driver_flat_rates where driver_id = d.id), '[]'::jsonb))
        else null end,
      'loyalty', (select jsonb_build_object('rides_required', rides_required, 'reward_type', reward_type, 'reward_value', reward_value)
                    from loyalty_programs where driver_id = d.id and enabled and service_ok('loyalty', d.id)),
      'legal', (select jsonb_build_object('name', legal_name, 'city', city, 'evtc', evtc_number) from driver_private where id = d.id))
  end
  from (select 1) x left join drivers d on d.public_code = upper(trim(p_code));
$$;

-- ---------------------------------------------------------------- Automatisations
create table if not exists public.automation_log (
  kind text not null, ref text not null, at timestamptz not null default now(), primary key (kind, ref));
alter table public.automation_log enable row level security;
revoke all on public.automation_log from anon, authenticated;

create or replace function public.run_automations() returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; n_rem int := 0; n_exp int := 0; n_unpaid int := 0; n_doc int := 0; n_off int := 0;
begin
  perform set_config('request.jwt.claim.sub', '', true);  -- exécution interne
  -- 1. Rappel 1 h avant la prise en charge (client et chauffeur)
  for r in select b.* from bookings b where b.status = 'accepted' and b.pickup_at between now() + interval '40 minutes' and now() + interval '80 minutes'
             and not exists (select 1 from automation_log l where l.kind = 'reminder' and l.ref = b.id::text) loop
    insert into automation_log (kind, ref) values ('reminder', r.id::text);
    perform push_send(r.client_id, 'Rappel : votre course dans 1 h', to_char(r.pickup_at at time zone 'Europe/Paris', 'HH24"h"MI') || ' · ' || r.pickup_address, '/client/trajet/' || r.id);
    perform push_send(r.driver_id, 'Rappel : course dans 1 h', to_char(r.pickup_at at time zone 'Europe/Paris', 'HH24"h"MI') || ' · ' || coalesce(r.client_name, '') || ' · ' || r.pickup_address, '/chauffeur/demande/' || r.id);
    n_rem := n_rem + 1;
  end loop;
  -- 2. Demandes restées sans réponse : clôturées 2 h après l'heure prévue (le client est prévenu)
  update bookings set status = 'refused', driver_message = 'Demande expirée sans réponse du chauffeur'
   where status = 'pending' and pickup_at < now() - interval '2 hours';
  get diagnostics n_exp = row_count;
  -- 3. Factures impayées depuis 30 jours : rappel au chauffeur (une fois)
  for r in select i.* from invoices i where i.status = 'issued' and i.kind = 'invoice' and i.paid_at is null and i.driver_id is not null
             and i.issue_date < (now() at time zone 'Europe/Paris')::date - 30 and service_ok('automations', i.driver_id)
             and not exists (select 1 from automation_log l where l.kind = 'unpaid30' and l.ref = i.id::text) loop
    insert into automation_log (kind, ref) values ('unpaid30', r.id::text);
    perform push_send(r.driver_id, 'Facture impayée depuis 30 jours', r.number || ' · ' || r.client_name || ' · ' || to_char(r.total_ttc, 'FM999990.00') || ' €', '/chauffeur/facture/' || r.id);
    n_unpaid := n_unpaid + 1;
  end loop;
  -- 4. Documents professionnels qui expirent dans 30 jours (une fois par document)
  for r in select d.* from driver_documents d where d.status = 'approved' and d.expires_on is not null
             and d.expires_on between (now() at time zone 'Europe/Paris')::date and (now() at time zone 'Europe/Paris')::date + 30
             and not exists (select 1 from automation_log l where l.kind = 'docexp' and l.ref = d.id::text) loop
    insert into automation_log (kind, ref) values ('docexp', r.id::text);
    perform push_send(r.driver_id, 'Document bientôt expiré', 'Expire le ' || to_char(r.expires_on, 'DD/MM/YYYY') || ' : envoyez la nouvelle version', '/chauffeur/documents');
    n_doc := n_doc + 1;
  end loop;
  -- 5. Statut « en ligne » oublié depuis 12 h : repassé hors ligne (les clients ne sont pas induits en erreur)
  update drivers set status = 'offline' where status <> 'offline' and status_updated_at < now() - interval '12 hours';
  get diagnostics n_off = row_count;
  -- 6. Positions SOS de plus de 30 jours effacées
  perform purge_old_locations();
  delete from automation_log where at < now() - interval '120 days';
  return jsonb_build_object('reminders', n_rem, 'expired', n_exp, 'unpaid', n_unpaid, 'documents', n_doc, 'offline', n_off);
end $$;
revoke all on function public.run_automations() from public, anon, authenticated;

-- Planification toutes les 15 minutes (extension pg_cron, incluse gratuitement dans Supabase)
do $$ begin
  begin
    create extension if not exists pg_cron;
    perform cron.unschedule(jobid) from cron.job where jobname = 'mon-chauffeur-automatisations';
    perform cron.schedule('mon-chauffeur-automatisations', '*/15 * * * *', 'select public.run_automations()');
  exception when others then
    raise notice 'Automatisations : planificateur indisponible (%). Activez pg_cron dans Database > Extensions.', sqlerrm;
  end;
end $$;

grant execute on function public.send_quote(uuid), public.answer_quote(uuid, boolean, text, text), public.cancel_quote(uuid),
  public.loyalty_status(uuid, uuid), public.redeem_loyalty(uuid) to authenticated;
grant execute on function public.get_driver_pro_page(text) to anon, authenticated;

insert into public.schema_version (version, description) values ('20261202000010', 'Outils pro : grille tarifaire, devis, page pro, fidélité, automatisations');

select 'MISE A JOUR 007-010 INSTALLEE' as resultat, (select count(*) from public.schema_version) as versions;
