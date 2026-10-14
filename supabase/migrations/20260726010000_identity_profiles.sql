-- GIDAN identity and profile foundation.
-- Supabase Auth owns credentials and sessions. The public schema owns product
-- roles and profiles.

create extension if not exists "pgcrypto" with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'unassigned' check (
    role in ('unassigned', 'developer', 'sponsor', 'admin')
  ),
  username text unique check (
    username is null or char_length(username) between 2 and 40
  ),
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index users_email_unique_idx
  on public.users (lower(email))
  where email is not null;

create table public.developers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  display_name text not null check (
    char_length(display_name) between 1 and 80
  ),
  bio text,
  avatar_url text,
  skills text[] not null default '{}',
  reputation integer not null default 0 check (
    reputation between 0 and 100
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.sponsors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  company_name text not null check (
    char_length(company_name) between 1 and 120
  ),
  contact_email text,
  badge_text text,
  logo_url text,
  is_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index developers_created_at_idx
  on public.developers (created_at desc);

create index sponsors_verified_created_at_idx
  on public.sponsors (is_verified, created_at desc);

create trigger set_users_updated_at
before update on public.users
for each row execute function public.set_updated_at();

create trigger set_developers_updated_at
before update on public.developers
for each row execute function public.set_updated_at();

create trigger set_sponsors_updated_at
before update on public.sponsors
for each row execute function public.set_updated_at();

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.users (id, email)
  values (new.id, new.email)
  on conflict (id) do update
  set
    email = excluded.email,
    updated_at = now();

  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

comment on table public.users is
  'GIDAN product identity linked one-to-one with Supabase Auth.';

comment on table public.developers is
  'Private developer profile. Public listing data is projected separately.';

comment on table public.sponsors is
  'Sponsor or company profile owned by one GIDAN user.';
