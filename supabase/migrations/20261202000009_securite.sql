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
