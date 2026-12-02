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
