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
