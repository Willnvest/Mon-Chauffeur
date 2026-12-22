-- MON CHAUFFEUR — INSTALLATION COMPLÈTE DE LA BASE (nouveau projet uniquement, à exécuter UNE fois)

-- >>> supabase/migrations/20261201000001_init.sql
-- =====================================================================
-- VTC Direct — schéma initial (migration 001)
-- Cible : Supabase (PostgreSQL 15+). Idempotence non requise : chaque
-- migration est appliquée une seule fois, dans l'ordre des noms de fichier.
-- Règle d'or : les migrations suivantes AJOUTENT ou MODIFIENT, elles ne
-- suppriment jamais de données (comptes, courses, factures, messages).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- Version du schéma (traçabilité des migrations appliquées)
-- ---------------------------------------------------------------------
create table if not exists public.schema_version (
  version     text primary key,
  applied_at  timestamptz not null default now(),
  description text
);

-- ---------------------------------------------------------------------
-- Profils (un par compte auth)
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  role        text not null check (role in ('driver','client')),
  first_name  text not null default '' check (char_length(first_name) <= 80),
  last_name   text not null default '' check (char_length(last_name) <= 80),
  phone       text check (char_length(phone) <= 30),
  email       text check (char_length(email) <= 200),
  avatar_url  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Chauffeur : informations visibles par ses clients
create table public.drivers (
  id                 uuid primary key references public.profiles(id) on delete cascade,
  public_code        text not null unique,
  status             text not null default 'offline' check (status in ('online','busy','offline')),
  status_updated_at  timestamptz not null default now(),
  bio                text check (char_length(bio) <= 500),
  languages          text[] not null default '{}',
  amenities          text[] not null default '{}',
  vehicle_type       text check (char_length(vehicle_type) <= 40),
  vehicle_brand      text check (char_length(vehicle_brand) <= 40),
  vehicle_model      text check (char_length(vehicle_model) <= 40),
  vehicle_color      text check (char_length(vehicle_color) <= 30),
  vehicle_seats      int check (vehicle_seats between 1 and 9),
  vehicle_plate      text check (char_length(vehicle_plate) <= 15),
  show_plate         boolean not null default false,
  vehicle_photo_url  text,
  card_tagline       text check (char_length(card_tagline) <= 120),
  card_color         text not null default '#0f1729' check (card_color ~ '^#[0-9a-fA-F]{6}$'),
  default_rate_km    numeric(8,2) check (default_rate_km >= 0),
  default_base_fare  numeric(8,2) check (default_base_fare >= 0),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- Chauffeur : informations réglementaires et de facturation (privées)
create table public.driver_private (
  id                  uuid primary key references public.drivers(id) on delete cascade,
  legal_name          text check (char_length(legal_name) <= 120),   -- nom ou raison sociale
  legal_form          text check (char_length(legal_form) <= 60),    -- EI, micro-entreprise, SASU…
  siren               text check (siren ~ '^[0-9]{9}$'),
  siret               text check (siret ~ '^[0-9]{14}$'),
  vat_number          text check (char_length(vat_number) <= 20),
  address_line        text check (char_length(address_line) <= 200),
  postal_code         text check (char_length(postal_code) <= 10),
  city                text check (char_length(city) <= 80),
  vtc_card_number     text check (char_length(vtc_card_number) <= 40),
  vtc_card_expiry     date,
  evtc_number         text check (char_length(evtc_number) <= 40),   -- inscription au registre VTC
  insurance_company   text check (char_length(insurance_company) <= 80),
  insurance_policy    text check (char_length(insurance_policy) <= 60),
  vat_regime          text not null default 'franchise' check (vat_regime in ('franchise','tva')),
  vat_rate            numeric(5,2) not null default 10.00 check (vat_rate between 0 and 30),
  payment_terms       text not null default 'Paiement à réception' check (char_length(payment_terms) <= 200),
  invoice_footer      text check (char_length(invoice_footer) <= 500),
  updated_at          timestamptz not null default now()
);

-- Journal des statuts (sert à calculer les heures en ligne)
create table public.driver_status_log (
  id          bigint generated always as identity primary key,
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  status      text not null check (status in ('online','busy','offline')),
  changed_at  timestamptz not null default now()
);
create index on public.driver_status_log (driver_id, changed_at);

-- Lien client ↔ chauffeur (carnet de contacts des deux côtés)
create table public.contacts (
  client_id         uuid not null references public.profiles(id) on delete cascade,
  driver_id         uuid not null references public.drivers(id) on delete cascade,
  client_favorite   boolean not null default false,  -- le client met ce chauffeur en favori
  driver_favorite   boolean not null default false,  -- le chauffeur met ce client en favori
  driver_note       text check (char_length(driver_note) <= 500),
  hidden_by_client  boolean not null default false,  -- le client a retiré le chauffeur de ses contacts
  created_at        timestamptz not null default now(),
  primary key (client_id, driver_id)
);
create index on public.contacts (driver_id);

-- Disponibilités / indisponibilités planifiées du chauffeur
create table public.availability (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  starts_at   timestamptz not null,
  ends_at     timestamptz not null,
  kind        text not null default 'available' check (kind in ('available','unavailable')),
  note        text check (char_length(note) <= 200),
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at)
);
create index on public.availability (driver_id, starts_at);

-- Réservations
create table public.bookings (
  id               uuid primary key default gen_random_uuid(),
  client_id        uuid not null references public.profiles(id),
  driver_id        uuid not null references public.drivers(id),
  pickup_address   text not null check (char_length(pickup_address) between 3 and 300),
  dropoff_address  text not null check (char_length(dropoff_address) between 3 and 300),
  pickup_at        timestamptz not null,
  passengers       int not null default 1 check (passengers between 1 and 8),
  luggage          int not null default 0 check (luggage between 0 and 10),
  notes            text check (char_length(notes) <= 1000),
  status           text not null default 'pending'
                   check (status in ('pending','accepted','refused','cancelled','in_progress','completed')),
  price            numeric(10,2) check (price >= 0),          -- prix annoncé / final (TTC)
  distance_km      numeric(8,2) check (distance_km >= 0),
  driver_message   text check (char_length(driver_message) <= 500),
  cancelled_by     uuid references public.profiles(id),
  started_at       timestamptz,
  completed_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index on public.bookings (driver_id, pickup_at);
create index on public.bookings (client_id, pickup_at);

-- Messagerie (une conversation = un couple client/chauffeur)
create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.profiles(id) on delete cascade,
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  sender_id   uuid not null references public.profiles(id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 2000),
  booking_id  uuid references public.bookings(id) on delete set null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index on public.messages (client_id, driver_id, created_at);

-- Dépenses professionnelles du chauffeur
create table public.expenses (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  spent_on    date not null,
  category    text not null check (category in ('carburant','recharge','entretien','assurance','peage','parking','lavage','telephone','commission','credit_leasing','autre')),
  label       text check (char_length(label) <= 200),
  amount_ttc  numeric(10,2) not null check (amount_ttc >= 0),
  vat_amount  numeric(10,2) not null default 0 check (vat_amount >= 0),
  created_at  timestamptz not null default now()
);
create index on public.expenses (driver_id, spent_on);

-- Recettes hors application (courses Uber, Bolt, espèces…) pour un CA complet
create table public.revenues (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null references public.drivers(id) on delete cascade,
  earned_on    date not null,
  source       text not null default 'autre' check (char_length(source) <= 40),
  amount_ttc   numeric(10,2) not null check (amount_ttc >= 0),
  rides_count  int not null default 0 check (rides_count >= 0),
  hours        numeric(5,2) not null default 0 check (hours >= 0),
  label        text check (char_length(label) <= 200),
  created_at   timestamptz not null default now()
);
create index on public.revenues (driver_id, earned_on);

-- ---------------------------------------------------------------------
-- Facturation
-- ---------------------------------------------------------------------
create table public.invoice_counters (
  driver_id  uuid not null references public.drivers(id) on delete cascade,
  kind       text not null check (kind in ('invoice','credit_note')),
  year       int  not null,
  last_seq   int  not null default 0,
  primary key (driver_id, kind, year)
);

create table public.invoices (
  id                   uuid primary key default gen_random_uuid(),
  driver_id            uuid not null references public.drivers(id),
  kind                 text not null default 'invoice' check (kind in ('invoice','credit_note')),
  status               text not null default 'draft' check (status in ('draft','issued')),
  number               text,                    -- attribué à l'émission, jamais avant
  year                 int,
  seq                  int,
  issue_date           date,
  service_date         date,
  booking_id           uuid references public.bookings(id) on delete set null,
  original_invoice_id  uuid references public.invoices(id),   -- pour un avoir
  client_profile_id    uuid references public.profiles(id) on delete set null,
  client_name          text not null default '' check (char_length(client_name) <= 160),
  client_address       text check (char_length(client_address) <= 300),
  client_email         text check (char_length(client_email) <= 200),
  client_siren         text check (client_siren is null or client_siren ~ '^[0-9]{9}$'),
  client_is_business   boolean not null default false,
  pickup_address       text check (char_length(pickup_address) <= 300),
  dropoff_address      text check (char_length(dropoff_address) <= 300),
  seller               jsonb,                   -- instantané des infos vendeur à l'émission
  vat_regime           text not null default 'franchise' check (vat_regime in ('franchise','tva')),
  total_ht             numeric(12,2) not null default 0,
  total_vat            numeric(12,2) not null default 0,
  total_ttc            numeric(12,2) not null default 0,
  payment_terms        text,
  payment_method       text check (payment_method in ('especes','carte','virement','autre')),
  paid_at              timestamptz,
  sent_at              timestamptz,
  notes                text check (char_length(notes) <= 1000),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  issued_at            timestamptz,
  unique (driver_id, number),
  check (status = 'draft' or (number is not null and issue_date is not null))
);
create index on public.invoices (driver_id, created_at);

create table public.invoice_lines (
  id             uuid primary key default gen_random_uuid(),
  invoice_id     uuid not null references public.invoices(id) on delete cascade,
  position       int not null default 0,
  description    text not null check (char_length(description) between 1 and 300),
  quantity       numeric(10,2) not null default 1,
  unit_price_ht  numeric(12,2) not null,
  vat_rate       numeric(5,2) not null default 0 check (vat_rate between 0 and 30),
  created_at     timestamptz not null default now()
);
create index on public.invoice_lines (invoice_id, position);

-- Journal inaltérable des événements de facturation
create table public.invoice_events (
  id          bigint generated always as identity primary key,
  invoice_id  uuid not null references public.invoices(id),
  driver_id   uuid not null,
  event       text not null,
  detail      jsonb,
  at          timestamptz not null default now()
);

-- =====================================================================
-- Fonctions utilitaires
-- =====================================================================
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

create trigger t_profiles_upd  before update on public.profiles  for each row execute function public.touch_updated_at();
create trigger t_drivers_upd   before update on public.drivers   for each row execute function public.touch_updated_at();
create trigger t_dpriv_upd     before update on public.driver_private for each row execute function public.touch_updated_at();
create trigger t_bookings_upd  before update on public.bookings  for each row execute function public.touch_updated_at();
create trigger t_invoices_upd  before update on public.invoices  for each row execute function public.touch_updated_at();

create or replace function public.gen_public_code() returns text
language plpgsql as $$
declare
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  code text;
  i int;
begin
  loop
    code := '';
    for i in 1..7 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.drivers where public_code = code);
  end loop;
  return code;
end $$;

-- Création automatique du profil à l'inscription
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r text := coalesce(new.raw_user_meta_data->>'role', 'client');
begin
  if r not in ('driver','client') then r := 'client'; end if;
  insert into public.profiles (id, role, first_name, last_name, phone, email)
  values (new.id, r,
          left(coalesce(new.raw_user_meta_data->>'first_name',''), 80),
          left(coalesce(new.raw_user_meta_data->>'last_name',''), 80),
          left(new.raw_user_meta_data->>'phone', 30),
          new.email);
  if r = 'driver' then
    insert into public.drivers (id, public_code) values (new.id, public.gen_public_code());
    insert into public.driver_private (id) values (new.id);
  end if;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- Le rôle d'un profil ne peut pas être modifié par l'utilisateur
create or replace function public.protect_profile() returns trigger
language plpgsql as $$
begin
  if new.role <> old.role or new.id <> old.id then
    raise exception 'Le rôle d''un compte ne peut pas être modifié';
  end if;
  return new;
end $$;
create trigger t_profiles_protect before update on public.profiles for each row execute function public.protect_profile();

-- Statut chauffeur : horodatage + journal ; code public non modifiable
create or replace function public.driver_before_update() returns trigger
language plpgsql as $$
begin
  if new.public_code <> old.public_code then
    raise exception 'Le code public ne peut pas être modifié';
  end if;
  if new.status <> old.status then
    new.status_updated_at := now();
  end if;
  return new;
end $$;
create trigger t_drivers_before before update on public.drivers for each row execute function public.driver_before_update();

create or replace function public.driver_status_logger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status <> old.status then
    insert into public.driver_status_log (driver_id, status) values (new.id, new.status);
  end if;
  return new;
end $$;
create trigger t_drivers_status_log after insert or update of status on public.drivers
  for each row execute function public.driver_status_logger();

-- Helpers de droits
create or replace function public.is_contact(p_client uuid, p_driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.contacts c where c.client_id = p_client and c.driver_id = p_driver);
$$;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid();
$$;

-- =====================================================================
-- Réservations : règles de transition de statut
-- =====================================================================
create or replace function public.booking_rules() returns trigger
language plpgsql as $$
declare
  uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if uid is not null and uid <> new.client_id then
      raise exception 'Une réservation ne peut être créée que par le client lui-même';
    end if;
    if not public.is_contact(new.client_id, new.driver_id) then
      raise exception 'Ce chauffeur ne fait pas partie de vos contacts';
    end if;
    if new.pickup_at < now() - interval '10 minutes' then
      raise exception 'La date de prise en charge est dépassée';
    end if;
    new.status := 'pending';
    new.started_at := null; new.completed_at := null; new.cancelled_by := null;
    return new;
  end if;

  -- UPDATE : champs d'identité figés
  if new.client_id <> old.client_id or new.driver_id <> old.driver_id or new.created_at <> old.created_at then
    raise exception 'Champs non modifiables';
  end if;

  if uid is null then return new; end if;  -- service interne

  if uid = old.client_id and uid <> old.driver_id then
    -- Le client peut : modifier une demande en attente, ou annuler
    if new.status = old.status and old.status = 'pending' then
      if new.price is distinct from old.price or new.driver_message is distinct from old.driver_message then
        raise exception 'Le prix et la réponse sont fixés par le chauffeur';
      end if;
      return new;
    elsif new.status = 'cancelled' and old.status in ('pending','accepted') then
      new.cancelled_by := uid;
      return new;
    else
      raise exception 'Action non autorisée pour le client (% → %)', old.status, new.status;
    end if;
  elsif uid = old.driver_id then
    if new.pickup_address <> old.pickup_address or new.dropoff_address <> old.dropoff_address
       or new.pickup_at <> old.pickup_at or new.passengers <> old.passengers
       or new.notes is distinct from old.notes then
      raise exception 'Les informations de la demande appartiennent au client';
    end if;
    if new.status = old.status then
      return new;  -- ajustement du prix / message
    end if;
    if (old.status = 'pending'     and new.status in ('accepted','refused'))
    or (old.status = 'accepted'    and new.status in ('in_progress','cancelled','completed'))
    or (old.status = 'in_progress' and new.status = 'completed') then
      if new.status = 'cancelled' then new.cancelled_by := uid; end if;
      if new.status = 'in_progress' then new.started_at := now(); end if;
      if new.status = 'completed' then
        new.completed_at := now();
        new.started_at := coalesce(new.started_at, old.started_at, now());
      end if;
      return new;
    end if;
    raise exception 'Transition de statut impossible (% → %)', old.status, new.status;
  end if;
  raise exception 'Accès refusé';
end $$;
create trigger t_bookings_rules before insert or update on public.bookings
  for each row execute function public.booking_rules();

-- =====================================================================
-- Messagerie : contrôles
-- =====================================================================
create or replace function public.message_rules() returns trigger
language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.sender_id <> new.client_id and new.sender_id <> new.driver_id then
      raise exception 'Expéditeur invalide';
    end if;
    if not public.is_contact(new.client_id, new.driver_id) then
      raise exception 'Conversation impossible : pas de lien client-chauffeur';
    end if;
    new.read_at := null;
    new.created_at := now();
    return new;
  end if;
  -- UPDATE : seul read_at peut changer, et seulement par le destinataire
  if new.body <> old.body or new.sender_id <> old.sender_id or new.client_id <> old.client_id
     or new.driver_id <> old.driver_id or new.created_at <> old.created_at then
    raise exception 'Un message envoyé ne peut pas être modifié';
  end if;
  if auth.uid() is not null and auth.uid() = old.sender_id and new.read_at is distinct from old.read_at then
    raise exception 'Seul le destinataire marque un message comme lu';
  end if;
  return new;
end $$;
create trigger t_messages_rules before insert or update on public.messages
  for each row execute function public.message_rules();

-- =====================================================================
-- Facturation : intégrité
-- =====================================================================
create or replace function public.invoice_guard() returns trigger
language plpgsql as $$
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
  -- UPDATE
  if old.status = 'issued' then
    -- seuls le suivi du paiement et de l'envoi restent modifiables
    if (to_jsonb(new) - array['paid_at','payment_method','sent_at','updated_at'])
       <> (to_jsonb(old) - array['paid_at','payment_method','sent_at','updated_at']) then
      raise exception 'Une facture émise est définitive : seul le suivi du paiement peut changer. Pour corriger, établissez un avoir.';
    end if;
    return new;
  end if;
  -- brouillon → issued uniquement via public.issue_invoice()
  if new.status = 'issued' and coalesce(current_setting('vtc.issuing', true), '') <> 'on' then
    raise exception 'Utiliser la fonction d''émission';
  end if;
  if new.status = 'draft' and (new.number is not null) then
    raise exception 'Numéro attribué uniquement à l''émission';
  end if;
  return new;
end $$;
create trigger t_invoices_guard before insert or update or delete on public.invoices
  for each row execute function public.invoice_guard();

create or replace function public.invoice_lines_guard() returns trigger
language plpgsql as $$
declare
  st text;
begin
  select status into st from public.invoices
   where id = coalesce(new.invoice_id, old.invoice_id);
  if st = 'issued' then
    raise exception 'Les lignes d''une facture émise ne peuvent pas être modifiées';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;
create trigger t_invoice_lines_guard before insert or update or delete on public.invoice_lines
  for each row execute function public.invoice_lines_guard();

create or replace function public.invoice_events_guard() returns trigger
language plpgsql as $$
begin raise exception 'Journal de facturation inaltérable'; end $$;
create trigger t_invoice_events_guard before update or delete on public.invoice_events
  for each row execute function public.invoice_events_guard();

-- Émission : numérotation chronologique continue et sans trou, par chauffeur/type/année
create or replace function public.issue_invoice(p_invoice uuid, p_issue_date date default current_date)
returns public.invoices
language plpgsql security definer set search_path = public as $$
declare
  inv public.invoices;
  dp  public.driver_private;
  pr  public.profiles;
  y   int;
  s   int;
  n_lines int;
  ht numeric(12,2); tva numeric(12,2);
  prefix text;
begin
  select * into inv from public.invoices where id = p_invoice for update;
  if not found or inv.driver_id <> auth.uid() then
    raise exception 'Facture introuvable';
  end if;
  if inv.status <> 'draft' then
    raise exception 'Facture déjà émise';
  end if;
  if trim(inv.client_name) = '' then
    raise exception 'Le nom du client est obligatoire';
  end if;
  if inv.client_is_business and inv.client_siren is null then
    raise exception 'Le SIREN du client professionnel est obligatoire';
  end if;
  select count(*) into n_lines from public.invoice_lines where invoice_id = inv.id;
  if n_lines = 0 then raise exception 'La facture ne contient aucune ligne'; end if;

  select * into dp from public.driver_private where id = inv.driver_id;
  select * into pr from public.profiles where id = inv.driver_id;
  if coalesce(dp.siret, '') = '' or coalesce(dp.address_line, '') = '' or coalesce(dp.legal_name, '') = '' then
    raise exception 'Complétez vos informations légales (nom/raison sociale, SIRET, adresse) avant d''émettre';
  end if;
  if p_issue_date > current_date then
    raise exception 'La date d''émission ne peut pas être dans le futur';
  end if;

  -- la date d'émission ne peut pas précéder celle de la dernière facture émise du même type
  if exists (select 1 from public.invoices
              where driver_id = inv.driver_id and kind = inv.kind and status = 'issued'
                and issue_date > p_issue_date) then
    raise exception 'Date d''émission antérieure à une facture déjà émise';
  end if;

  y := extract(year from p_issue_date)::int;
  insert into public.invoice_counters (driver_id, kind, year, last_seq)
  values (inv.driver_id, inv.kind, y, 1)
  on conflict (driver_id, kind, year) do update set last_seq = public.invoice_counters.last_seq + 1
  returning last_seq into s;

  if inv.vat_regime = 'franchise' then
    update public.invoice_lines set vat_rate = 0 where invoice_id = inv.id;
  end if;
  select coalesce(sum(round(quantity * unit_price_ht, 2)), 0),
         coalesce(sum(round(round(quantity * unit_price_ht, 2) * vat_rate / 100, 2)), 0)
    into ht, tva
    from public.invoice_lines where invoice_id = inv.id;

  if inv.kind = 'invoice' and ht < 0 then
    raise exception 'Le total d''une facture ne peut pas être négatif (utiliser un avoir)';
  end if;
  if inv.kind = 'credit_note' and ht > 0 then
    raise exception 'Le total d''un avoir doit être négatif';
  end if;

  prefix := case inv.kind when 'invoice' then 'F' else 'AV' end;

  perform set_config('vtc.issuing', 'on', true);
  update public.invoices set
    status = 'issued',
    year = y, seq = s,
    number = prefix || '-' || y || '-' || lpad(s::text, 4, '0'),
    issue_date = p_issue_date,
    service_date = coalesce(service_date, p_issue_date),
    total_ht = ht, total_vat = tva, total_ttc = ht + tva,
    payment_terms = coalesce(payment_terms, dp.payment_terms),
    issued_at = now(),
    seller = jsonb_build_object(
      'legal_name', dp.legal_name, 'legal_form', dp.legal_form,
      'first_name', pr.first_name, 'last_name', pr.last_name,
      'siren', dp.siren, 'siret', dp.siret, 'vat_number', dp.vat_number,
      'address_line', dp.address_line, 'postal_code', dp.postal_code, 'city', dp.city,
      'phone', pr.phone, 'email', pr.email,
      'vtc_card_number', dp.vtc_card_number, 'evtc_number', dp.evtc_number,
      'vat_regime', dp.vat_regime, 'invoice_footer', dp.invoice_footer)
  where id = inv.id
  returning * into inv;
  perform set_config('vtc.issuing', 'off', true);

  insert into public.invoice_events (invoice_id, driver_id, event, detail)
  values (inv.id, inv.driver_id, 'issued',
          jsonb_build_object('number', inv.number, 'total_ttc', inv.total_ttc));
  return inv;
end $$;

-- Avoir : crée un brouillon d'avoir qui annule (totalement) une facture émise
create or replace function public.create_credit_note(p_invoice uuid)
returns public.invoices
language plpgsql security definer set search_path = public as $$
declare
  src public.invoices;
  cn  public.invoices;
begin
  select * into src from public.invoices where id = p_invoice;
  if not found or src.driver_id <> auth.uid() then raise exception 'Facture introuvable'; end if;
  if src.status <> 'issued' or src.kind <> 'invoice' then
    raise exception 'Un avoir ne peut porter que sur une facture émise';
  end if;
  insert into public.invoices (driver_id, kind, original_invoice_id, client_profile_id, client_name,
      client_address, client_email, client_siren, client_is_business, pickup_address, dropoff_address,
      vat_regime, service_date, booking_id, notes)
  values (src.driver_id, 'credit_note', src.id, src.client_profile_id, src.client_name,
      src.client_address, src.client_email, src.client_siren, src.client_is_business,
      src.pickup_address, src.dropoff_address, src.vat_regime, src.service_date, src.booking_id,
      'Avoir sur la facture ' || src.number)
  returning * into cn;
  insert into public.invoice_lines (invoice_id, position, description, quantity, unit_price_ht, vat_rate)
  select cn.id, position, description, -quantity, unit_price_ht, vat_rate
    from public.invoice_lines where invoice_id = src.id;
  insert into public.invoice_events (invoice_id, driver_id, event, detail)
  values (src.id, src.driver_id, 'credit_note_created', jsonb_build_object('credit_note_id', cn.id));
  return cn;
end $$;

-- Journalisation des paiements / envois
create or replace function public.invoice_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'issued' then
    if new.paid_at is distinct from old.paid_at then
      insert into public.invoice_events (invoice_id, driver_id, event, detail)
      values (new.id, new.driver_id, case when new.paid_at is null then 'unpaid' else 'paid' end,
              jsonb_build_object('method', new.payment_method));
    end if;
    if new.sent_at is distinct from old.sent_at then
      insert into public.invoice_events (invoice_id, driver_id, event) values (new.id, new.driver_id, 'sent');
    end if;
  end if;
  return new;
end $$;
create trigger t_invoices_after after update on public.invoices
  for each row execute function public.invoice_after_update();

-- =====================================================================
-- Fonctions appelées par l'application (RPC)
-- =====================================================================

-- Carte de visite publique (accessible sans compte, via le QR code)
create or replace function public.get_driver_card(p_code text)
returns table (driver_id uuid, first_name text, last_initial text, avatar_url text, status text,
               bio text, languages text[], amenities text[], vehicle_type text, vehicle_brand text,
               vehicle_model text, vehicle_color text, vehicle_seats int, vehicle_photo_url text,
               card_tagline text, card_color text, member_since timestamptz, completed_rides bigint)
language sql stable security definer set search_path = public as $$
  select d.id, p.first_name, left(p.last_name, 1), p.avatar_url, d.status, d.bio, d.languages,
         d.amenities, d.vehicle_type, d.vehicle_brand, d.vehicle_model, d.vehicle_color,
         d.vehicle_seats, d.vehicle_photo_url, d.card_tagline, d.card_color, d.created_at,
         (select count(*) from public.bookings b where b.driver_id = d.id and b.status = 'completed')
    from public.drivers d join public.profiles p on p.id = d.id
   where d.public_code = upper(trim(p_code));
$$;

-- Le client ajoute un chauffeur à partir de son code (QR)
create or replace function public.add_driver_by_code(p_code text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  did uuid;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  if public.my_role() <> 'client' then raise exception 'Seul un compte client peut ajouter un chauffeur'; end if;
  select id into did from public.drivers where public_code = upper(trim(p_code));
  if did is null then raise exception 'Code chauffeur inconnu'; end if;
  insert into public.contacts (client_id, driver_id) values (auth.uid(), did)
  on conflict (client_id, driver_id) do update set hidden_by_client = false;
  return did;
end $$;

-- Marquer une conversation comme lue
create or replace function public.mark_conversation_read(p_client uuid, p_driver uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if auth.uid() not in (p_client, p_driver) then raise exception 'Accès refusé'; end if;
  update public.messages set read_at = now()
   where client_id = p_client and driver_id = p_driver
     and sender_id <> auth.uid() and read_at is null;
  get diagnostics n = row_count;
  return n;
end $$;

-- Statistiques financières sur une période (calcul transparent côté serveur)
create or replace function public.driver_stats(p_from date, p_to date)
returns table (rides bigint, revenue_app numeric, revenue_other numeric, revenue_total numeric,
               expenses numeric, profit numeric, online_hours numeric, ride_hours numeric,
               avg_ride_minutes numeric)
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  t_from timestamptz := p_from::timestamptz;
  t_to   timestamptz := (p_to + 1)::timestamptz;
begin
  if public.my_role() <> 'driver' then raise exception 'Réservé aux chauffeurs'; end if;
  return query
  with b as (
    select price, started_at, completed_at from public.bookings
     where driver_id = uid and status = 'completed'
       and completed_at >= t_from and completed_at < t_to
  ), r as (
    select coalesce(sum(amount_ttc),0) amt, coalesce(sum(rides_count),0) n, coalesce(sum(hours),0) h
      from public.revenues where driver_id = uid and earned_on between p_from and p_to
  ), e as (
    select coalesce(sum(amount_ttc),0) amt from public.expenses
     where driver_id = uid and spent_on between p_from and p_to
  ), sl as (
    select status, changed_at,
           lead(changed_at, 1, least(now(), t_to)) over (order by changed_at) as next_at
      from public.driver_status_log where driver_id = uid and changed_at < t_to
  ), online as (
    select coalesce(sum(extract(epoch from (least(next_at, t_to) - greatest(changed_at, t_from)))) / 3600, 0) h
      from sl where status in ('online','busy') and next_at > t_from
  )
  select (select count(*) from b) + (select n from r),
         (select coalesce(sum(price),0) from b),
         (select amt from r),
         (select coalesce(sum(price),0) from b) + (select amt from r),
         (select amt from e),
         (select coalesce(sum(price),0) from b) + (select amt from r) - (select amt from e),
         round((select h from online) + (select h from r), 2),
         round(coalesce((select sum(extract(epoch from (completed_at - started_at))) / 3600 from b), 0), 2),
         round(coalesce((select avg(extract(epoch from (completed_at - started_at))) / 60 from b), 0), 1);
end $$;

-- =====================================================================
-- Sécurité : Row Level Security
-- =====================================================================
alter table public.profiles          enable row level security;
alter table public.drivers           enable row level security;
alter table public.driver_private    enable row level security;
alter table public.driver_status_log enable row level security;
alter table public.contacts          enable row level security;
alter table public.availability      enable row level security;
alter table public.bookings          enable row level security;
alter table public.messages          enable row level security;
alter table public.expenses          enable row level security;
alter table public.revenues          enable row level security;
alter table public.invoice_counters  enable row level security;
alter table public.invoices          enable row level security;
alter table public.invoice_lines     enable row level security;
alter table public.invoice_events    enable row level security;
alter table public.schema_version    enable row level security;

-- Profils : soi-même ; l'autre partie d'un lien client-chauffeur
create policy profiles_select on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or exists (select 1 from public.contacts c
              where (c.client_id = (select auth.uid()) and c.driver_id = profiles.id)
                 or (c.driver_id = (select auth.uid()) and c.client_id = profiles.id)));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Chauffeurs : lui-même et ses clients
create policy drivers_select on public.drivers for select to authenticated using (
  id = (select auth.uid()) or public.is_contact((select auth.uid()), id));
create policy drivers_update on public.drivers for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy dpriv_all on public.driver_private for all to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy dstatus_select on public.driver_status_log for select to authenticated
  using (driver_id = (select auth.uid()));

-- Contacts
create policy contacts_select on public.contacts for select to authenticated
  using (client_id = (select auth.uid()) or driver_id = (select auth.uid()));
create policy contacts_update_client on public.contacts for update to authenticated
  using (client_id = (select auth.uid())) with check (client_id = (select auth.uid()));
create policy contacts_update_driver on public.contacts for update to authenticated
  using (driver_id = (select auth.uid())) with check (driver_id = (select auth.uid()));

create or replace function public.contacts_guard() returns trigger
language plpgsql as $$
begin
  if auth.uid() is null then return new; end if;
  if new.client_id <> old.client_id or new.driver_id <> old.driver_id then
    raise exception 'Champs non modifiables';
  end if;
  if auth.uid() = old.client_id then
    if new.driver_favorite <> old.driver_favorite or new.driver_note is distinct from old.driver_note then
      raise exception 'Réservé au chauffeur';
    end if;
  elsif auth.uid() = old.driver_id then
    if new.client_favorite <> old.client_favorite or new.hidden_by_client <> old.hidden_by_client then
      raise exception 'Réservé au client';
    end if;
  end if;
  return new;
end $$;
create trigger t_contacts_guard before update on public.contacts for each row execute function public.contacts_guard();

-- Disponibilités : le chauffeur gère, ses clients consultent
create policy avail_select on public.availability for select to authenticated using (
  driver_id = (select auth.uid()) or public.is_contact((select auth.uid()), driver_id));
create policy avail_write on public.availability for all to authenticated
  using (driver_id = (select auth.uid())) with check (driver_id = (select auth.uid()));

-- Réservations
create policy bookings_select on public.bookings for select to authenticated
  using (client_id = (select auth.uid()) or driver_id = (select auth.uid()));
create policy bookings_insert on public.bookings for insert to authenticated
  with check (client_id = (select auth.uid()));
create policy bookings_update on public.bookings for update to authenticated
  using (client_id = (select auth.uid()) or driver_id = (select auth.uid()))
  with check (client_id = (select auth.uid()) or driver_id = (select auth.uid()));

-- Messages
create policy messages_select on public.messages for select to authenticated
  using (client_id = (select auth.uid()) or driver_id = (select auth.uid()));
create policy messages_insert on public.messages for insert to authenticated
  with check (sender_id = (select auth.uid()));

-- Finances (chauffeur uniquement)
create policy expenses_all on public.expenses for all to authenticated
  using (driver_id = (select auth.uid())) with check (driver_id = (select auth.uid()));
create policy revenues_all on public.revenues for all to authenticated
  using (driver_id = (select auth.uid())) with check (driver_id = (select auth.uid()));

-- Factures : le chauffeur gère ; le client voit les siennes une fois émises
create policy invoices_select on public.invoices for select to authenticated using (
  driver_id = (select auth.uid())
  or (client_profile_id = (select auth.uid()) and status = 'issued'));
create policy invoices_insert on public.invoices for insert to authenticated
  with check (driver_id = (select auth.uid()));
create policy invoices_update on public.invoices for update to authenticated
  using (driver_id = (select auth.uid())) with check (driver_id = (select auth.uid()));
create policy invoices_delete on public.invoices for delete to authenticated
  using (driver_id = (select auth.uid()) and status = 'draft');

create policy lines_select on public.invoice_lines for select to authenticated using (
  exists (select 1 from public.invoices i where i.id = invoice_id
           and (i.driver_id = (select auth.uid())
                or (i.client_profile_id = (select auth.uid()) and i.status = 'issued'))));
create policy lines_write on public.invoice_lines for all to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and i.driver_id = (select auth.uid())))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and i.driver_id = (select auth.uid())));

create policy inv_events_select on public.invoice_events for select to authenticated
  using (driver_id = (select auth.uid()));

-- Le chauffeur ne crée une facture qu'au nom d'un client qui est réellement le sien
create or replace function public.invoice_client_check() returns trigger
language plpgsql as $$
begin
  if new.client_profile_id is not null and auth.uid() is not null
     and not public.is_contact(new.client_profile_id, new.driver_id) then
    raise exception 'Ce client ne fait pas partie de vos contacts';
  end if;
  return new;
end $$;
create trigger t_invoices_client before insert or update of client_profile_id on public.invoices
  for each row execute function public.invoice_client_check();

-- =====================================================================
-- Droits d'accès aux fonctions
-- =====================================================================
revoke all on function public.issue_invoice(uuid, date) from public, anon;
revoke all on function public.create_credit_note(uuid) from public, anon;
revoke all on function public.add_driver_by_code(text) from public, anon;
revoke all on function public.mark_conversation_read(uuid, uuid) from public, anon;
revoke all on function public.driver_stats(date, date) from public, anon;
grant execute on function public.issue_invoice(uuid, date) to authenticated;
grant execute on function public.create_credit_note(uuid) to authenticated;
grant execute on function public.add_driver_by_code(text) to authenticated;
grant execute on function public.mark_conversation_read(uuid, uuid) to authenticated;
grant execute on function public.driver_stats(date, date) to authenticated;
grant execute on function public.get_driver_card(text) to anon, authenticated;

insert into public.schema_version (version, description)
values ('20261201000001', 'Schéma initial : comptes, chauffeurs, contacts, réservations, messagerie, finances, facturation');

-- >>> supabase/migrations/20261201000002_storage_realtime.sql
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

-- >>> supabase/migrations/20261201000003_droits_api.sql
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

-- >>> supabase/migrations/20261202000004_administration.sql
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

-- >>> supabase/migrations/20261202000005_bon_reservation.sql
-- =====================================================================
-- Mon Chauffeur — migration 005 : données du bon de réservation
-- (arrêté du 6 août 2025, justificatif de réservation préalable VTC)
--  - date et heure de réservation fixées par le serveur (non falsifiables)
--  - nom et téléphone du client figés au moment de la réservation
-- =====================================================================
alter table public.bookings add column if not exists client_name  text check (char_length(client_name) <= 170);
alter table public.bookings add column if not exists client_phone text check (char_length(client_phone) <= 30);

create or replace function public.booking_slip_data() returns trigger
language plpgsql security definer set search_path = public as $$
declare p profiles;
begin
  if tg_op = 'INSERT' then
    new.created_at := now();                       -- heure de réservation = heure du serveur
    select * into p from profiles where id = new.client_id;
    new.client_name := btrim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, ''));
    new.client_phone := coalesce(nullif(btrim(new.client_phone), ''), nullif(btrim(p.phone), ''));
    if new.client_phone is null then
      raise exception 'Indiquez votre numéro de téléphone : il figure obligatoirement sur le bon de réservation';
    end if;
    return new;
  end if;
  if auth.uid() is null then return new; end if;
  -- le client peut corriger son téléphone tant que la demande est en attente ; ensuite, plus rien ne change
  if new.client_name is distinct from old.client_name
     or (new.client_phone is distinct from old.client_phone and not (old.status = 'pending' and auth.uid() = old.client_id)) then
    raise exception 'Les informations du bon de réservation ne peuvent plus être modifiées';
  end if;
  if new.client_phone is distinct from old.client_phone and coalesce(btrim(new.client_phone), '') = '' then
    raise exception 'Le numéro de téléphone du client est obligatoire';
  end if;
  return new;
end $$;

create trigger t_bookings_slip before insert or update on public.bookings
  for each row execute function public.booking_slip_data();

-- Réservations déjà existantes : on reprend le nom et le téléphone actuels du profil
update public.bookings b set client_name = btrim(coalesce(p.first_name,'') || ' ' || coalesce(p.last_name,'')),
                             client_phone = coalesce(b.client_phone, p.phone)
  from public.profiles p where p.id = b.client_id and b.client_name is null;

insert into public.schema_version (version, description)
values ('20261202000005', 'Bon de réservation : heure serveur, nom et téléphone du client figés');

-- >>> supabase/migrations/20261202000006_notifications_push.sql
-- =====================================================================
-- Migration 006 — Notifications push (téléphone verrouillé / application fermée)
-- Gratuit : Web Push standard + une fonction Supabase « notifications » + extension pg_net.
-- La base décide QUI prévenir et QUOI dire ; la fonction chiffre et transmet.
-- =====================================================================

-- Appels HTTP depuis la base (inclus gratuitement dans Supabase)
do $$ begin
  if not exists (select 1 from pg_namespace where nspname = 'net') then create extension if not exists pg_net; end if;
end $$;

-- Réglages privés : jamais lisibles depuis l'application (aucun droit accordé)
create table if not exists public.push_config (
  id            boolean primary key default true check (id),
  function_url  text check (function_url ~ '^https://[a-z0-9.-]+/functions/v1/notifications$'),
  public_key    text,
  private_jwk   jsonb,
  subject       text,
  created_at    timestamptz not null default now()
);
alter table public.push_config enable row level security;
revoke all on public.push_config from anon, authenticated;

-- Abonnements : un par appareil (navigateur / application installée)
create table if not exists public.push_subscriptions (
  endpoint      text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  p256dh        text not null check (char_length(p256dh) between 40 and 200),
  auth          text not null check (char_length(auth) between 10 and 100),
  user_agent    text check (char_length(user_agent) <= 300),
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
create policy push_own_select on public.push_subscriptions for select using (user_id = auth.uid());
create policy push_own_delete on public.push_subscriptions for delete using (user_id = auth.uid());

-- Clé publique (nécessaire au téléphone pour s'abonner) : lisible par tout utilisateur connecté
create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public as $$ select public_key from push_config where id $$;

-- Mise en service : uniquement l'administrateur principal, depuis son application (clés créées sur son téléphone)
create or replace function public.admin_init_push(p_public_key text, p_private_jwk jsonb, p_function_url text)
returns void language plpgsql security definer set search_path = public as $$
declare mail text;
begin
  if not exists (select 1 from admins where user_id = auth.uid() and is_owner) then raise exception 'Permission refusée'; end if;
  if p_public_key !~ '^[A-Za-z0-9_-]{80,90}$' or p_private_jwk->>'kty' <> 'EC' or p_private_jwk->>'crv' <> 'P-256' or p_private_jwk->>'d' is null then
    raise exception 'Clés de notification invalides'; end if;
  select email into mail from auth.users where id = auth.uid();
  insert into push_config (id, function_url, public_key, private_jwk, subject) values (true, p_function_url, p_public_key, p_private_jwk, 'mailto:' || mail)
  on conflict (id) do update set function_url = excluded.function_url,
    -- les clés ne sont jamais remplacées une fois créées (sinon tous les abonnements seraient perdus)
    public_key = coalesce(push_config.public_key, excluded.public_key),
    private_jwk = coalesce(push_config.private_jwk, excluded.private_jwk),
    subject = coalesce(push_config.subject, excluded.subject);
  perform log_action('push.init', 'push_config', null, jsonb_build_object('function_url', p_function_url));
end $$;

-- Inscription de l'appareil pour l'utilisateur connecté (un appareil change de propriétaire en cas de changement de compte)
create or replace function public.push_register(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  insert into push_subscriptions (endpoint, user_id, p256dh, auth, user_agent) values (p_endpoint, auth.uid(), p_p256dh, p_auth, left(p_user_agent, 300))
  on conflict (endpoint) do update set user_id = auth.uid(), p256dh = excluded.p256dh, auth = excluded.auth,
    user_agent = excluded.user_agent, last_seen_at = now();
  -- au plus 10 appareils par personne : les plus anciens sont retirés
  delete from push_subscriptions where user_id = auth.uid() and endpoint in (
    select endpoint from push_subscriptions where user_id = auth.uid() order by last_seen_at desc offset 10);
end $$;

-- Envoi : prépare la notification et la confie à la fonction (jamais bloquant pour la réservation ou le message)
create or replace function public.push_send(p_user uuid, p_title text, p_body text, p_hash text)
returns void language plpgsql security definer set search_path = public as $$
declare cfg push_config; subs jsonb;
begin
  select * into cfg from push_config where id;
  if cfg.function_url is null or cfg.private_jwk is null or p_user is null or is_suspended(p_user) then return; end if;
  delete from push_subscriptions where last_seen_at < now() - interval '90 days';
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)) into subs
    from push_subscriptions where user_id = p_user;
  if subs is null then return; end if;
  perform net.http_post(
    url := cfg.function_url,
    body := jsonb_build_object(
      'vapid', jsonb_build_object('public_key', cfg.public_key, 'private_jwk', cfg.private_jwk, 'subject', cfg.subject),
      'payload', jsonb_build_object('title', left(p_title, 80), 'body', left(coalesce(p_body, ''), 140), 'hash', p_hash),
      'subscriptions', subs),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000);
exception when others then
  raise warning 'Notification non envoyée : %', sqlerrm;
end $$;
revoke all on function public.push_send(uuid, text, text, text) from public, anon, authenticated;

-- Événements : nouvelles demandes, changements de statut, messages
create or replace function public.push_on_booking() returns trigger
language plpgsql security definer set search_path = public as $$
declare txt text; who uuid; hash text;
begin
  if tg_op = 'INSERT' then
    perform push_send(new.driver_id, 'Nouvelle demande de course',
      coalesce(nullif(new.client_name, ''), 'Un client') || ' · ' || to_char(new.pickup_at at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI') || ' · ' || new.pickup_address,
      '/chauffeur/demande/' || new.id);
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  if new.status = 'cancelled' and new.cancelled_by = new.client_id then
    perform push_send(new.driver_id, 'Course annulée par le client',
      coalesce(nullif(new.client_name, ''), 'Le client') || ' · ' || to_char(new.pickup_at at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI'),
      '/chauffeur/demande/' || new.id);
    return new;
  end if;
  txt := case new.status
    when 'accepted' then 'Votre course est confirmée'
    when 'refused' then 'Votre demande a été refusée'
    when 'cancelled' then 'Votre course a été annulée'
    when 'in_progress' then 'Votre chauffeur a démarré la course'
    when 'completed' then 'Course terminée' end;
  if txt is not null then
    perform push_send(new.client_id, txt,
      to_char(new.pickup_at at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI') || ' · ' || new.pickup_address
        || case when new.status = 'accepted' and new.price is not null then ' · ' || to_char(new.price, 'FM999990.00') || ' €' else '' end,
      '/client/trajet/' || new.id);
  end if;
  return new;
end $$;
drop trigger if exists t_bookings_push on public.bookings;
create trigger t_bookings_push after insert or update of status on public.bookings for each row execute function public.push_on_booking();

create or replace function public.push_on_message() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  select btrim(coalesce(first_name, '') || ' ' || coalesce(left(last_name, 1), '')) into who from profiles where id = new.sender_id;
  perform push_send(case when new.sender_id = new.client_id then new.driver_id else new.client_id end,
    coalesce(nullif(who, ''), 'Nouveau message'), new.body, '/chat/' || new.client_id || '/' || new.driver_id);
  return new;
end $$;
drop trigger if exists t_messages_push on public.messages;
create trigger t_messages_push after insert on public.messages for each row execute function public.push_on_message();

grant execute on function public.push_public_key(), public.push_register(text, text, text, text), public.admin_init_push(text, jsonb, text) to authenticated;

insert into public.schema_version (version, description) values ('20261202000006', 'Notifications push (application fermée)');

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

-- >>> supabase/migrations/20261202000011_push_delai.sql
-- Migration 011 — Notifications : délai d'envoi porté à 30 s (premier envoi après une période d'inactivité)
create or replace function public.push_send(p_user uuid, p_title text, p_body text, p_hash text)
returns void language plpgsql security definer set search_path = public as $$
declare cfg push_config; subs jsonb;
begin
  select * into cfg from push_config where id;
  if cfg.function_url is null or cfg.private_jwk is null or p_user is null or is_suspended(p_user) then return; end if;
  delete from push_subscriptions where last_seen_at < now() - interval '90 days';
  select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'p256dh', p256dh, 'auth', auth)) into subs
    from push_subscriptions where user_id = p_user;
  if subs is null then return; end if;
  perform net.http_post(
    url := cfg.function_url,
    body := jsonb_build_object(
      'vapid', jsonb_build_object('public_key', cfg.public_key, 'private_jwk', cfg.private_jwk, 'subject', cfg.subject),
      'payload', jsonb_build_object('title', left(p_title, 80), 'body', left(coalesce(p_body, ''), 140), 'hash', p_hash),
      'subscriptions', subs),
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 30000);
exception when others then
  raise warning 'Notification non envoyée : %', sqlerrm;
end $$;
revoke all on function public.push_send(uuid, text, text, text) from public, anon, authenticated;
insert into public.schema_version (version, description) values ('20261202000011', 'Notifications : délai d''envoi 30 s') on conflict do nothing;
select 'MISE A JOUR 011 OK' as resultat, (select count(*) from public.schema_version) as versions;

-- >>> supabase/migrations/20261202000012_paiement.sql
-- =====================================================================
-- Migration 012 — Paiement des formules (Stripe)
-- Les prix restent ceux du centre de tarification (table plans) : Stripe ne fait qu'encaisser.
-- Seule la fonction « paiement » (clé serveur, après vérification de la signature Stripe) accorde des droits.
-- =====================================================================

alter table public.entitlements add column if not exists stripe_subscription_id text;
create index if not exists entitlements_stripe_sub on public.entitlements (stripe_subscription_id);

create table if not exists public.stripe_customers (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  customer_id text not null unique,
  created_at  timestamptz not null default now()
);
alter table public.stripe_customers enable row level security;
revoke all on public.stripe_customers from anon, authenticated;

create table if not exists public.payments (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid references public.profiles(id) on delete set null,
  plan_key           text references public.plans(key),
  period             text check (period in ('month','year','once')),
  amount_cents       int,
  stripe_session_id  text unique,
  stripe_invoice_id  text unique,
  stripe_subscription_id text,
  kind               text not null check (kind in ('checkout','renewal')),
  created_at         timestamptz not null default now()
);
alter table public.payments enable row level security;
grant select on public.payments to authenticated;
drop policy if exists payments_read on public.payments;
create policy payments_read on public.payments for select to authenticated using (user_id = auth.uid() or has_perm('pricing'));

-- Formules proposées à l'achat (prix visibles uniquement pour ce qui est réellement payant)
create or replace function public.public_plans() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', p.key, 'name', p.name, 'kind', p.kind,
    'month', p.price_month_cents, 'year', p.price_year_cents, 'once', p.price_once_cents,
    'services', (select coalesce(jsonb_agg(s.name order by s.position), '[]'::jsonb) from plan_services ps join platform_services s on s.key = ps.service_key
                  where ps.plan_key = p.key and s.enabled and s.billing_enabled and not s.is_safety))
    order by p.position), '[]'::jsonb)
  from plans p where p.active and p.billing_enabled;
$$;
grant execute on function public.public_plans() to authenticated;

-- Montant à encaisser (calculé côté serveur : le téléphone ne choisit jamais le prix)
create or replace function public.checkout_quote(p_user uuid, p_plan text, p_period text, p_code text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare pl plans; pr promotions; amount int; pct int; off int; trial int := 0;
begin
  select * into pl from plans where key = p_plan and active and billing_enabled;
  if pl.key is null then raise exception 'Formule indisponible'; end if;
  if is_suspended(p_user) then raise exception 'Compte suspendu'; end if;
  amount := case p_period when 'month' then pl.price_month_cents when 'year' then pl.price_year_cents when 'once' then pl.price_once_cents end;
  if amount is null or amount <= 0 or (pl.kind = 'one_time') <> (p_period = 'once') then raise exception 'Période de paiement invalide'; end if;
  if nullif(btrim(p_code), '') is not null then
    select * into pr from promotions where code = upper(btrim(p_code)) and active and starts_at <= now()
      and (ends_at is null or ends_at > now()) and (max_uses is null or uses < max_uses) and (plan_key is null or plan_key = p_plan);
    if pr.id is null then raise exception 'Code promotionnel invalide ou expiré'; end if;
    if pr.kind = 'percent' then pct := pr.value;
    elsif pr.kind = 'amount' then off := least(pr.value, amount - 50);
    elsif pr.kind = 'free_days' and p_period <> 'once' then trial := least(pr.value, 365);
    else raise exception 'Ce code ne s''applique pas à cette formule'; end if;
  end if;
  return jsonb_build_object('plan', pl.key, 'name', pl.name, 'period', p_period, 'amount_cents', amount,
    'percent_off', pct, 'amount_off_cents', off, 'trial_days', trial, 'promotion_id', pr.id,
    'mode', case when p_period = 'once' then 'payment' else 'subscription' end,
    'customer_id', (select customer_id from stripe_customers where user_id = p_user),
    'email', (select email from auth.users where id = p_user));
end $$;

-- Application d'un événement Stripe déjà vérifié (idempotent : un événement rejoué ne compte qu'une fois)
create or replace function public.stripe_apply(p_event jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare o jsonb := p_event->'data'->'object'; u uuid; plan text; per text; sub text; ends timestamptz; ent_id uuid;
begin
  if p_event->>'type' = 'checkout.session.completed' then
    if o->>'payment_status' not in ('paid', 'no_payment_required') then return 'en attente de paiement'; end if;
    u := (o->'metadata'->>'user_id')::uuid; plan := o->'metadata'->>'plan'; per := o->'metadata'->>'period';
    if u is null or plan is null then return 'métadonnées absentes'; end if;
    insert into payments (user_id, plan_key, period, amount_cents, stripe_session_id, stripe_subscription_id, kind)
    values (u, plan, per, (o->>'amount_total')::int, o->>'id', o->>'subscription', 'checkout')
    on conflict (stripe_session_id) do nothing;
    if not found then return 'déjà traité'; end if;
    if o->>'customer' is not null then
      insert into stripe_customers (user_id, customer_id) values (u, o->>'customer')
      on conflict (user_id) do update set customer_id = excluded.customer_id;
    end if;
    ends := case per when 'once' then null when 'year' then now() + interval '1 year' + interval '2 days'
                     else now() + interval '1 month' + interval '2 days' end
            + coalesce((o->'metadata'->>'trial_days')::int, 0) * interval '1 day';
    insert into entitlements (user_id, plan_key, source, starts_at, ends_at, stripe_subscription_id, note, promotion_id)
    values (u, plan, 'paid', now(), ends, o->>'subscription', 'Paiement Stripe ' || coalesce(per, ''), nullif(o->'metadata'->>'promotion_id', '')::uuid);
    if nullif(o->'metadata'->>'promotion_id', '') is not null then
      update promotions set uses = uses + 1 where id = (o->'metadata'->>'promotion_id')::uuid;
    end if;
    perform log_action('paiement.recu', 'profile', u::text, jsonb_build_object('plan', plan, 'period', per, 'montant', (o->>'amount_total')::int));
    return 'droit accordé';

  elsif p_event->>'type' = 'invoice.paid' then
    sub := coalesce(o->>'subscription', o->'parent'->'subscription_details'->>'subscription');
    if sub is null or o->>'billing_reason' = 'subscription_create' then return 'ignoré'; end if;
    insert into payments (user_id, plan_key, amount_cents, stripe_invoice_id, stripe_subscription_id, kind)
    select e.user_id, e.plan_key, (o->>'amount_paid')::int, o->>'id', sub, 'renewal'
      from entitlements e where e.stripe_subscription_id = sub order by e.created_at desc limit 1
    on conflict (stripe_invoice_id) do nothing;
    if not found then return 'déjà traité ou abonnement inconnu'; end if;
    ends := to_timestamp((o->'lines'->'data'->0->'period'->>'end')::bigint) + interval '2 days';
    update entitlements set ends_at = greatest(coalesce(ends_at, now()), ends), revoked_at = null
     where stripe_subscription_id = sub;
    return 'abonnement prolongé';

  elsif p_event->>'type' = 'customer.subscription.deleted' then
    update entitlements set ends_at = least(coalesce(ends_at, now()), greatest(now(), to_timestamp(coalesce((o->>'ended_at')::bigint, extract(epoch from now())::bigint))))
     where stripe_subscription_id = o->>'id' and (ends_at is null or ends_at > now());
    perform log_action('paiement.resiliation', 'subscription', o->>'id', '{}'::jsonb);
    return 'abonnement terminé';
  end if;
  return 'type ignoré';
end $$;

-- Identifiant client Stripe d'un utilisateur (pour l'espace « Gérer mon abonnement »)
create or replace function public.stripe_customer_of(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select customer_id from stripe_customers where user_id = p_user $$;

revoke all on function public.checkout_quote(uuid, text, text, text), public.stripe_apply(jsonb), public.stripe_customer_of(uuid) from public, anon, authenticated;
grant execute on function public.checkout_quote(uuid, text, text, text), public.stripe_apply(jsonb), public.stripe_customer_of(uuid) to service_role;
grant select, insert, update on public.stripe_customers, public.payments, public.entitlements, public.promotions to service_role;

insert into public.schema_version (version, description) values ('20261202000012', 'Paiement des formules (Stripe)') on conflict do nothing;

select 'MISE A JOUR 012 OK' as resultat, (select count(*) from public.schema_version) as migrations;

-- >>> supabase/migrations/20261222000013_droits_minimaux.sql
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
