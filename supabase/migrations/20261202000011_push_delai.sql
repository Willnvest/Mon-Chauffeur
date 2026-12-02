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
