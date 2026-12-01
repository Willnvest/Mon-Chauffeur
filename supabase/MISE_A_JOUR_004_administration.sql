-- =====================================================================
-- Mon Chauffeur — migration 004 : administration de la plateforme
--   administrateurs et permissions, suspension des comptes, journal des
--   actions sensibles, documents professionnels, services, tarifs,
--   promotions, gratuités et essais, paramètres.
-- N'efface aucune donnée existante.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Administrateurs et permissions
-- ---------------------------------------------------------------------
create table public.admins (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  is_owner    boolean not null default false,
  permissions text[] not null default '{}',
  created_at  timestamptz not null default now(),
  created_by  uuid references public.profiles(id) on delete set null,
  check (permissions <@ array['accounts','documents','incidents','services','pricing','admins','stats','settings','audit']::text[])
);
-- un seul administrateur principal
create unique index admins_one_owner on public.admins (is_owner) where is_owner;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a
                 where a.user_id = auth.uid() and (a.is_owner or p = any(a.permissions)));
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- Informations d'administration de l'utilisateur connecté (pour afficher ou non l'espace admin)
create or replace function public.my_admin() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('is_owner', is_owner,
           'permissions', case when is_owner
             then to_jsonb(array['accounts','documents','incidents','services','pricing','admins','stats','settings','audit'])
             else to_jsonb(permissions) end)
         from public.admins where user_id = auth.uid()), 'null'::jsonb);
$$;

-- ---------------------------------------------------------------------
-- 2. Journal des actions sensibles (inaltérable)
-- ---------------------------------------------------------------------
create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_id    uuid,
  action      text not null,
  target_type text,
  target_id   text,
  details     jsonb not null default '{}'::jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);

create or replace function public.audit_log_guard() returns trigger
language plpgsql as $$
begin
  raise exception 'Le journal des actions est inaltérable';
end $$;
create trigger audit_log_no_change before update or delete on public.audit_log
  for each row execute function public.audit_log_guard();

create or replace function public.log_action(p_action text, p_type text, p_id text, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.audit_log (actor_id, action, target_type, target_id, details)
  values (auth.uid(), p_action, p_type, p_id, coalesce(p_details, '{}'::jsonb));
$$;
revoke all on function public.log_action(text, text, text, jsonb) from public, anon, authenticated;

-- Journalisation automatique des tables de configuration (historique des modifications)
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_id text;
begin
  v_id := coalesce(to_jsonb(new), to_jsonb(old)) ->> (case
            when tg_table_name in ('platform_services','plans','platform_settings') then 'key'
            when tg_table_name = 'admins' then 'user_id'
            else 'id' end);
  insert into public.audit_log (actor_id, action, target_type, target_id, details)
  values (auth.uid(), lower(tg_op), tg_table_name, v_id,
          jsonb_build_object('avant', to_jsonb(old), 'apres', to_jsonb(new)));
  return coalesce(new, old);
end $$;

create trigger admins_audit after insert or update or delete on public.admins
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------
-- 3. Suspension des comptes
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists suspended_at timestamptz;
alter table public.profiles add column if not exists suspended_reason text check (char_length(suspended_reason) <= 500);

create or replace function public.is_suspended(u uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select suspended_at is not null from public.profiles where id = u), false);
$$;

-- La suspension ne peut être modifiée que par la fonction d'administration
create or replace function public.protect_profile() returns trigger
language plpgsql as $$
begin
  if new.role <> old.role or new.id <> old.id then
    raise exception 'Le rôle d''un compte ne peut pas être modifié';
  end if;
  if (new.suspended_at is distinct from old.suspended_at or new.suspended_reason is distinct from old.suspended_reason)
     and current_setting('vtc.admin_action', true) is distinct from 'on' then
    raise exception 'Seul un administrateur peut suspendre ou réactiver un compte';
  end if;
  return new;
end $$;

create or replace function public.admin_set_suspended(p_user uuid, p_suspend boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('accounts') then raise exception 'Permission refusée'; end if;
  if p_user = auth.uid() then raise exception 'Vous ne pouvez pas suspendre votre propre compte'; end if;
  if exists (select 1 from admins where user_id = p_user and is_owner) then
    raise exception 'L''administrateur principal ne peut pas être suspendu';
  end if;
  if p_suspend and coalesce(btrim(p_reason), '') = '' then raise exception 'Indiquez le motif de la suspension'; end if;
  perform set_config('vtc.admin_action', 'on', true);
  update profiles set suspended_at = case when p_suspend then now() else null end,
                      suspended_reason = case when p_suspend then p_reason else null end
   where id = p_user;
  if not found then raise exception 'Compte introuvable'; end if;
  perform set_config('vtc.admin_action', 'off', true);
  perform log_action(case when p_suspend then 'compte_suspendu' else 'compte_reactive' end,
                     'profile', p_user::text, jsonb_build_object('motif', p_reason));
end $$;

-- Un compte suspendu ne peut plus rien faire (il peut seulement lire son propre profil pour voir le motif)
do $$ declare t text; begin
  foreach t in array array['drivers','driver_private','contacts','availability','bookings','messages',
                           'expenses','revenues','invoices','invoice_lines','invoice_events','driver_status_log'] loop
    execute format('create policy %I on public.%I as restrictive for all to authenticated using (not public.is_suspended(auth.uid())) with check (not public.is_suspended(auth.uid()))',
                   'zz_not_suspended_' || t, t);
  end loop;
end $$;
create policy zz_not_suspended_profiles_upd on public.profiles as restrictive for update to authenticated
  using (not public.is_suspended(auth.uid()));
-- Un client ne peut pas réserver un chauffeur suspendu
create policy zz_driver_not_suspended on public.bookings as restrictive for insert to authenticated
  with check (not public.is_suspended(driver_id));

-- ---------------------------------------------------------------------
-- 4. Accès en lecture des administrateurs (jamais aux messages privés)
-- ---------------------------------------------------------------------
create policy admin_profiles_select on public.profiles for select to authenticated using (public.has_perm('accounts'));
create policy admin_drivers_select  on public.drivers  for select to authenticated using (public.has_perm('accounts') or public.has_perm('documents'));
create policy admin_dpriv_select    on public.driver_private for select to authenticated using (public.has_perm('accounts') or public.has_perm('documents'));
create policy admin_bookings_select on public.bookings for select to authenticated using (public.has_perm('accounts'));
create policy admins_select on public.admins for select to authenticated using (user_id = auth.uid() or public.has_perm('admins'));
create policy audit_select on public.audit_log for select to authenticated using (public.has_perm('audit'));

alter table public.admins    enable row level security;
alter table public.audit_log enable row level security;

-- Gestion des administrateurs secondaires
create or replace function public.admin_upsert(p_email text, p_permissions text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid; v_me admins;
begin
  if not has_perm('admins') then raise exception 'Permission refusée'; end if;
  select * into v_me from admins where user_id = auth.uid();
  select id into v_user from profiles where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'Aucun compte avec cet e-mail : la personne doit d''abord créer son compte'; end if;
  if exists (select 1 from admins where user_id = v_user and is_owner) then
    raise exception 'Les droits de l''administrateur principal ne se modifient pas';
  end if;
  -- un administrateur secondaire ne peut pas donner plus de droits qu'il n'en a
  if not v_me.is_owner and not (coalesce(p_permissions, '{}') <@ v_me.permissions) then
    raise exception 'Vous ne pouvez accorder que des permissions que vous possédez';
  end if;
  insert into admins (user_id, permissions, created_by) values (v_user, coalesce(p_permissions, '{}'), auth.uid())
  on conflict (user_id) do update set permissions = excluded.permissions;
  return v_user;
end $$;

create or replace function public.admin_remove(p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('admins') then raise exception 'Permission refusée'; end if;
  if exists (select 1 from admins where user_id = p_user and is_owner) then
    raise exception 'L''administrateur principal ne peut pas être retiré';
  end if;
  delete from admins where user_id = p_user;
end $$;

-- Désignation de l'administrateur principal : uniquement depuis l'éditeur SQL de Supabase
create or replace function public.bootstrap_owner(p_email text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_user uuid;
begin
  select id into v_user from profiles where lower(email) = lower(btrim(p_email));
  if v_user is null then raise exception 'Aucun compte avec cet e-mail'; end if;
  if exists (select 1 from admins where is_owner and user_id <> v_user) then
    raise exception 'Un administrateur principal existe déjà';
  end if;
  insert into admins (user_id, is_owner) values (v_user, true)
  on conflict (user_id) do update set is_owner = true;
  return v_user;
end $$;
revoke all on function public.bootstrap_owner(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Statistiques générales (agrégats uniquement)
-- ---------------------------------------------------------------------
create or replace function public.admin_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not has_perm('stats') then raise exception 'Permission refusée'; end if;
  return jsonb_build_object(
    'chauffeurs',            (select count(*) from profiles where role = 'driver'),
    'clients',               (select count(*) from profiles where role = 'client'),
    'comptes_suspendus',     (select count(*) from profiles where suspended_at is not null),
    'nouveaux_7j',           (select count(*) from profiles where created_at > now() - interval '7 days'),
    'chauffeurs_en_ligne',   (select count(*) from drivers where status <> 'offline'),
    'reservations_total',    (select count(*) from bookings),
    'reservations_30j',      (select count(*) from bookings where created_at > now() - interval '30 days'),
    'courses_terminees_30j', (select count(*) from bookings where status = 'completed' and completed_at > now() - interval '30 days'),
    'liens_client_chauffeur',(select count(*) from contacts),
    'documents_a_verifier',  (select count(*) from driver_documents where status = 'pending'));
end $$;

-- ---------------------------------------------------------------------
-- 6. Documents professionnels des chauffeurs
-- ---------------------------------------------------------------------
create table public.driver_documents (
  id            uuid primary key default gen_random_uuid(),
  driver_id     uuid not null references public.drivers(id) on delete cascade,
  kind          text not null check (kind in ('carte_vtc','permis','registre_vtc','assurance','carte_grise','kbis_siret','piece_identite','autre')),
  file_path     text not null check (char_length(file_path) <= 300),
  file_name     text check (char_length(file_name) <= 200),
  expires_on    date,
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_reason text check (char_length(reject_reason) <= 500),
  reviewed_by   uuid references public.profiles(id) on delete set null,
  reviewed_at   timestamptz,
  created_at    timestamptz not null default now()
);
create index driver_documents_driver_idx on public.driver_documents (driver_id, kind);
alter table public.driver_documents enable row level security;

create or replace function public.driver_documents_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'pending'; new.reviewed_by := null; new.reviewed_at := null; new.reject_reason := null;
    new.created_at := now();
    if new.driver_id is distinct from auth.uid() and auth.uid() is not null then raise exception 'Action non autorisée'; end if;
    if split_part(new.file_path, '/', 1) <> new.driver_id::text then raise exception 'Emplacement du fichier invalide'; end if;
  elsif current_setting('vtc.admin_action', true) is distinct from 'on' then
    raise exception 'Un document envoyé ne peut plus être modifié : envoyez-en un nouveau';
  end if;
  return new;
end $$;
create trigger driver_documents_guard before insert or update on public.driver_documents
  for each row execute function public.driver_documents_guard();

create policy docs_select on public.driver_documents for select to authenticated
  using (driver_id = auth.uid() or public.has_perm('documents'));
create policy docs_insert on public.driver_documents for insert to authenticated
  with check (driver_id = auth.uid());
-- le chauffeur peut retirer un document tant qu'il n'est pas validé
create policy docs_delete on public.driver_documents for delete to authenticated
  using (driver_id = auth.uid() and status <> 'approved');
create policy zz_not_suspended_driver_documents on public.driver_documents as restrictive for all to authenticated
  using (not public.is_suspended(auth.uid())) with check (not public.is_suspended(auth.uid()));

create or replace function public.admin_review_document(p_doc uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('documents') then raise exception 'Permission refusée'; end if;
  if not p_approve and coalesce(btrim(p_reason), '') = '' then raise exception 'Indiquez le motif du refus'; end if;
  perform set_config('vtc.admin_action', 'on', true);
  update driver_documents set status = case when p_approve then 'approved' else 'rejected' end,
         reject_reason = case when p_approve then null else p_reason end,
         reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_doc;
  if not found then raise exception 'Document introuvable'; end if;
  perform set_config('vtc.admin_action', 'off', true);
  perform log_action(case when p_approve then 'document_valide' else 'document_refuse' end,
                     'driver_document', p_doc::text, jsonb_build_object('motif', p_reason));
end $$;

-- ---------------------------------------------------------------------
-- 7. Services, tarifs, promotions, gratuités, paramètres
--    La DISPONIBILITÉ d'un service et sa FACTURATION sont indépendantes.
-- ---------------------------------------------------------------------
create table public.platform_services (
  key             text primary key check (key ~ '^[a-z_]{2,40}$'),
  name            text not null,
  description     text,
  enabled         boolean not null default true,    -- le service fonctionne
  billing_enabled boolean not null default false,   -- le service est payant (sinon gratuit pour tous)
  is_safety       boolean not null default false,   -- sécurité : jamais payante
  position        int not null default 0,
  updated_at      timestamptz not null default now(),
  check (not (is_safety and billing_enabled))
);

create table public.plans (
  key                text primary key check (key ~ '^[a-z_]{2,40}$'),
  name               text not null,
  kind               text not null check (kind in ('subscription','one_time')),
  price_month_cents  int check (price_month_cents >= 0),
  price_year_cents   int check (price_year_cents >= 0),
  price_once_cents   int check (price_once_cents >= 0),
  billing_enabled    boolean not null default true,  -- facturer cette formule (sinon offerte)
  active             boolean not null default true,
  position           int not null default 0,
  updated_at         timestamptz not null default now()
);

create table public.plan_services (
  plan_key    text not null references public.plans(key) on delete cascade,
  service_key text not null references public.platform_services(key) on delete cascade,
  primary key (plan_key, service_key)
);

create table public.promotions (
  id          uuid primary key default gen_random_uuid(),
  code        text unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  name        text not null check (char_length(name) <= 120),
  plan_key    text references public.plans(key) on delete set null,
  kind        text not null check (kind in ('percent','amount','free_days')),
  value       int not null check (value > 0),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  max_uses    int check (max_uses > 0),
  uses        int not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at),
  check (kind <> 'percent' or value <= 100)
);

-- Droits accordés à un utilisateur : essai, gratuité, promotion, abonnement payé
create table public.entitlements (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  plan_key    text not null references public.plans(key),
  source      text not null check (source in ('trial','gift','promotion','paid')),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  promotion_id uuid references public.promotions(id) on delete set null,
  note        text check (char_length(note) <= 300),
  granted_by  uuid references public.profiles(id) on delete set null,
  revoked_at  timestamptz,
  created_at  timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);
create index entitlements_user_idx on public.entitlements (user_id);

-- Exceptions de facturation par utilisateur (ex. : service gratuit pour ce chauffeur)
create table public.billing_overrides (
  user_id         uuid not null references public.profiles(id) on delete cascade,
  service_key     text not null references public.platform_services(key) on delete cascade,
  billing_enabled boolean not null,
  note            text check (char_length(note) <= 300),
  updated_at      timestamptz not null default now(),
  primary key (user_id, service_key)
);

create table public.platform_settings (
  key        text primary key check (key ~ '^[a-z_]{2,60}$'),
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

-- historique automatique de toutes les modifications
do $$ declare t text; begin
  foreach t in array array['platform_services','plans','plan_services','promotions','entitlements','billing_overrides','platform_settings'] loop
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t || '_audit', t);
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Lecture : services et formules visibles des utilisateurs connectés (pour savoir ce qui est actif) ;
-- promotions et exceptions réservées aux administrateurs ; chacun voit ses propres droits.
create policy services_read on public.platform_services for select to authenticated using (true);
create policy plans_read    on public.plans for select to authenticated using (true);
create policy plan_services_read on public.plan_services for select to authenticated using (true);
create policy settings_read on public.platform_settings for select to authenticated using (true);
create policy promotions_read on public.promotions for select to authenticated using (public.has_perm('pricing'));
create policy entitlements_read on public.entitlements for select to authenticated
  using (user_id = auth.uid() or public.has_perm('pricing') or public.has_perm('accounts'));
create policy overrides_read on public.billing_overrides for select to authenticated
  using (user_id = auth.uid() or public.has_perm('pricing'));
-- Écriture : administrateurs habilités uniquement
create policy services_write on public.platform_services for update to authenticated
  using (public.has_perm('services') or public.has_perm('pricing')) with check (public.has_perm('services') or public.has_perm('pricing'));
create policy plans_write on public.plans for all to authenticated
  using (public.has_perm('pricing')) with check (public.has_perm('pricing'));
create policy plan_services_write on public.plan_services for all to authenticated
  using (public.has_perm('pricing')) with check (public.has_perm('pricing'));
create policy promotions_write on public.promotions for all to authenticated
  using (public.has_perm('pricing')) with check (public.has_perm('pricing'));
create policy entitlements_write on public.entitlements for all to authenticated
  using (public.has_perm('pricing')) with check (public.has_perm('pricing'));
create policy overrides_write on public.billing_overrides for all to authenticated
  using (public.has_perm('pricing')) with check (public.has_perm('pricing'));
create policy settings_write on public.platform_settings for all to authenticated
  using (public.has_perm('settings')) with check (public.has_perm('settings'));

-- Disponibilité et facturation séparées : seul « pricing » change la facturation,
-- seul « services » change la disponibilité.
create or replace function public.platform_services_guard() returns trigger
language plpgsql as $$
begin
  if new.key <> old.key or new.is_safety <> old.is_safety then raise exception 'Champ non modifiable'; end if;
  if new.enabled is distinct from old.enabled and not public.has_perm('services') then
    raise exception 'Permission « services » requise pour activer ou désactiver un service'; end if;
  if new.billing_enabled is distinct from old.billing_enabled and not public.has_perm('pricing') then
    raise exception 'Permission « tarifs » requise pour modifier la facturation'; end if;
  if new.is_safety and new.billing_enabled then raise exception 'Les services de sécurité restent gratuits'; end if;
  new.updated_at := now();
  return new;
end $$;
create trigger platform_services_guard before update on public.platform_services
  for each row execute function public.platform_services_guard();

create or replace function public.touch_config() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger plans_touch before update on public.plans for each row execute function public.touch_config();
create trigger settings_touch before update on public.platform_settings for each row execute function public.touch_config();

-- Accorder une formule (gratuité, essai) à plusieurs utilisateurs en une fois
create or replace function public.admin_grant(p_users uuid[], p_plan text, p_days int, p_source text default 'gift', p_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not has_perm('pricing') then raise exception 'Permission refusée'; end if;
  if p_source not in ('gift','trial') then raise exception 'Origine invalide'; end if;
  if p_days is not null and p_days <= 0 then raise exception 'Durée invalide'; end if;
  if not exists (select 1 from plans where key = p_plan) then raise exception 'Formule inconnue'; end if;
  insert into entitlements (user_id, plan_key, source, starts_at, ends_at, note, granted_by)
  select u, p_plan, p_source, now(), case when p_days is null then null else now() + make_interval(days => p_days) end, p_note, auth.uid()
    from unnest(p_users) as u where exists (select 1 from profiles where id = u);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.admin_revoke_entitlement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not has_perm('pricing') then raise exception 'Permission refusée'; end if;
  update entitlements set revoked_at = now() where id = p_id and revoked_at is null;
  if not found then raise exception 'Droit introuvable ou déjà retiré'; end if;
end $$;

-- L'utilisateur connecté a-t-il accès à ce service ? (disponibilité ET facturation)
create or replace function public.service_access(p_service text, p_user uuid default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s platform_services; u uuid := coalesce(p_user, auth.uid()); o billing_overrides; ok_plan boolean;
begin
  if p_user is not null and p_user <> auth.uid() and not has_perm('pricing') then raise exception 'Permission refusée'; end if;
  select * into s from platform_services where key = p_service;
  if s.key is null then return jsonb_build_object('available', false, 'reason', 'inconnu'); end if;
  if not s.enabled then return jsonb_build_object('available', false, 'reason', 'desactive'); end if;
  if s.is_safety or not s.billing_enabled then return jsonb_build_object('available', true, 'reason', 'gratuit'); end if;
  select * into o from billing_overrides where user_id = u and service_key = p_service;
  if o.user_id is not null and not o.billing_enabled then return jsonb_build_object('available', true, 'reason', 'gratuit_pour_vous'); end if;
  select exists (select 1 from entitlements e join plan_services ps on ps.plan_key = e.plan_key
                  where e.user_id = u and ps.service_key = p_service and e.revoked_at is null
                    and e.starts_at <= now() and (e.ends_at is null or e.ends_at > now())) into ok_plan;
  if ok_plan then return jsonb_build_object('available', true, 'reason', 'formule'); end if;
  return jsonb_build_object('available', false, 'reason', 'formule_requise');
end $$;

-- Valeurs de départ (modifiables ensuite dans l'espace administrateur)
insert into public.platform_services (key, name, description, is_safety, position) values
  ('qr_card',      'QR code et carte de visite', 'Carte numérique, QR code personnel', false, 10),
  ('crm',          'Gestion des clients',        'Fiches clients, notes, historique', false, 20),
  ('bookings',     'Réservations',               'Demandes, acceptation, suivi des courses', false, 30),
  ('booking_slip', 'Bons de réservation',        'Justificatif de réservation préalable', false, 35),
  ('messaging',    'Messagerie',                 'Conversations client – chauffeur', false, 40),
  ('planning',     'Planning et disponibilités', 'Calendrier et créneaux', false, 50),
  ('invoices',     'Facturation',                'Factures, avoirs, PDF', false, 60),
  ('finance',      'Finances',                   'Recettes, dépenses, rentabilité', false, 70),
  ('exports',      'Exports PDF et Excel',       'Exports comptables', false, 80),
  ('documents',    'Documents professionnels',   'Dépôt et suivi des documents', false, 90),
  ('pricing_grid', 'Grille tarifaire',           'Tarifs personnels du chauffeur', false, 100),
  ('quotes',       'Devis',                      'Devis aux clients', false, 110),
  ('pro_page',     'Page professionnelle',       'Page publique du chauffeur', false, 120),
  ('push',         'Notifications',              'Notifications sur le téléphone', false, 130),
  ('safety',       'Sécurité réciproque',        'SOS, signalements, contacts de confiance', true, 140)
on conflict (key) do nothing;

insert into public.plans (key, name, kind, price_month_cents, price_year_cents, price_once_cents, position) values
  ('activation', 'Frais d''activation', 'one_time',     null, null, 2990, 10),
  ('pro',        'PRO',                 'subscription', 990,  9900,  null, 20),
  ('premium',    'PREMIUM',             'subscription', 1990, 19900, null, 30)
on conflict (key) do nothing;

insert into public.plan_services (plan_key, service_key)
select 'pro', k from unnest(array['qr_card','crm','bookings','booking_slip','messaging','planning','invoices','finance','exports','documents','push']) k
union all
select 'premium', key from public.platform_services
on conflict do nothing;

insert into public.platform_settings (key, value) values
  ('trial_days', '14'::jsonb),
  ('support_email', '""'::jsonb)
on conflict (key) do nothing;

-- ---------------------------------------------------------------------
-- 8. Stockage privé des documents (Supabase Storage)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 8388608, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;

create policy "documents_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "documents_select_own_or_admin" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and ((storage.foldername(name))[1] = (select auth.uid())::text or public.has_perm('documents')));
create policy "documents_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------
-- 9. Droits d'exécution
-- ---------------------------------------------------------------------
grant select, insert, update, delete on public.admins, public.audit_log, public.driver_documents, public.platform_services,
  public.plans, public.plan_services, public.promotions, public.entitlements, public.billing_overrides, public.platform_settings
  to authenticated;
revoke all on function public.admin_set_suspended(uuid, boolean, text), public.admin_upsert(text, text[]),
  public.admin_remove(uuid), public.admin_stats(), public.admin_review_document(uuid, boolean, text),
  public.admin_grant(uuid[], text, int, text, text), public.admin_revoke_entitlement(uuid),
  public.service_access(text, uuid), public.my_admin() from public, anon;
grant execute on function public.admin_set_suspended(uuid, boolean, text), public.admin_upsert(text, text[]),
  public.admin_remove(uuid), public.admin_stats(), public.admin_review_document(uuid, boolean, text),
  public.admin_grant(uuid[], text, int, text, text), public.admin_revoke_entitlement(uuid),
  public.service_access(text, uuid), public.my_admin(), public.has_perm(text), public.is_admin(), public.is_suspended(uuid)
  to authenticated;

insert into public.schema_version (version, description)
values ('20261202000004', 'Administration : admins, permissions, suspension, journal, documents, services, tarifs');

-- Désignation de l'administrateur principal (compte existant)
select public.bootstrap_owner('willnvest.mars@gmail.com');
