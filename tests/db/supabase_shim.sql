-- Émulation locale minimale de l'environnement Supabase (tests uniquement).
-- NE PAS exécuter sur le vrai projet Supabase.
do $$ begin
  if not exists (select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated;

create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text, owner uuid, created_at timestamptz default now());
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'),1)-1]
$$;
grant usage on schema storage to anon, authenticated;
grant all on storage.objects to authenticated;
grant select on storage.objects, storage.buckets to anon;

do $$ begin
  if not exists (select 1 from pg_publication where pubname='supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

-- Comme Supabase : droits par défaut sur public, la sécurité repose sur RLS.
grant usage on schema public to anon, authenticated, service_role;
-- Nouveaux projets Supabase : aucun droit automatique sur les tables (la migration 003 les accorde).
-- Comme le vrai projet (relevé du 16 décembre 2026) : toute nouvelle fonction est exécutable par les visiteurs anonymes,
-- et les rôles de l'API reçoivent TRUNCATE, REFERENCES et TRIGGER sur les nouvelles tables.
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
alter default privileges in schema public grant truncate, references, trigger on tables to anon, authenticated;

-- Émulation de l'extension pg_net (appels HTTP sortants) : les appels sont simplement enregistrés.
create schema if not exists net;
create table if not exists net.calls (id bigint generated always as identity, url text, body jsonb, headers jsonb);
create or replace function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql as $$ insert into net.calls (url, body, headers) values (url, body, headers) returning id $$;
