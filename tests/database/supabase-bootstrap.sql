-- Minimal Supabase-owned schemas required to execute GIDAN migrations in an
-- isolated PostgreSQL verification cluster.

create schema if not exists extensions;
create schema if not exists auth;
create schema if not exists storage;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'create role anon nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'create role authenticated nologin';
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'create role service_role nologin bypassrls';
  end if;
end;
$$;

-- Supabase installs these default privileges on every project. Without them a
-- verification cluster is *more* restrictive than production: tables and
-- functions created by a migration would carry no anon/authenticated grant at
-- all, so a migration that only says `revoke ... from public` looks safe here
-- while staying wide open on the hosted project. Reproducing them is what makes
-- the grant assertions meaningful. See
-- 20260730070000_worker_rpc_grant_hardening.sql for the regression this hid.
alter default privileges in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to anon, authenticated, service_role;

grant usage on schema public to anon, authenticated, service_role;

create extension if not exists pgcrypto with schema extensions;

create table auth.users (
  id uuid primary key default extensions.gen_random_uuid(),
  email text,
  created_at timestamptz not null default now()
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

create table storage.buckets (
  id text primary key,
  name text not null unique,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[]
);

create table storage.objects (
  id uuid primary key default extensions.gen_random_uuid(),
  bucket_id text not null references storage.buckets(id) on delete cascade,
  name text not null,
  owner_id uuid,
  created_at timestamptz not null default now(),
  unique (bucket_id, name)
);

create or replace function storage.foldername(name text)
returns text[]
language sql
immutable
as $$
  select string_to_array(name, '/');
$$;

grant usage on schema auth, storage to anon, authenticated;
grant select, insert, update, delete on storage.objects
  to anon, authenticated;
