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
