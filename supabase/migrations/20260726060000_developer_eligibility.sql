-- University-developer eligibility verification.
-- Evidence files remain private in Supabase Storage. Only verification state
-- and an integrity hash are stored in the product schema.

create table public.eligibility_policies (
  id uuid primary key default gen_random_uuid(),
  version text not null unique,
  graduate_window_days integer not null default 365 check (
    graduate_window_days > 0
  ),
  policy_url text,
  is_active boolean not null default false,
  created_at timestamptz not null default now()
);

create unique index eligibility_policies_one_active_idx
  on public.eligibility_policies (is_active)
  where is_active;

insert into public.eligibility_policies (
  version,
  graduate_window_days,
  is_active
) values ('2026-07-26', 365, true);

create table public.developer_eligibility (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null
    references public.developers(id) on delete cascade,
  policy_id uuid not null
    references public.eligibility_policies(id) on delete restrict,
  eligibility_kind text not null check (
    eligibility_kind in ('student', 'recent_graduate')
  ),
  university_name text not null check (
    char_length(university_name) between 1 and 160
  ),
  graduation_date date,
  status text not null default 'pending' check (
    status in ('pending', 'verified', 'expired', 'rejected')
  ),
  evidence_path text,
  evidence_sha256 text check (
    evidence_sha256 is null or evidence_sha256 ~ '^[0-9a-fA-F]{64}$'
  ),
  verified_at timestamptz,
  eligible_until timestamptz,
  reviewed_by uuid references public.users(id) on delete set null,
  review_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (
      eligibility_kind = 'student'
      and graduation_date is null
    )
    or (
      eligibility_kind = 'recent_graduate'
      and graduation_date is not null
    )
  ),
  check (
    status <> 'verified'
    or (
      verified_at is not null
      and eligible_until is not null
    )
  )
);

create index developer_eligibility_developer_created_idx
  on public.developer_eligibility (developer_id, created_at desc);

create trigger set_developer_eligibility_updated_at
before update on public.developer_eligibility
for each row execute function public.set_updated_at();

alter table public.eligibility_policies enable row level security;
alter table public.developer_eligibility enable row level security;

revoke all on table public.eligibility_policies from anon, authenticated;
revoke all on table public.developer_eligibility from anon, authenticated;

grant select on table public.eligibility_policies to anon, authenticated;
grant select on table public.developer_eligibility to authenticated;
grant insert (
  developer_id,
  policy_id,
  eligibility_kind,
  university_name,
  graduation_date,
  evidence_path,
  evidence_sha256
) on table public.developer_eligibility to authenticated;

create policy "Public can read active eligibility policy"
on public.eligibility_policies
for select
to anon, authenticated
using (is_active);

create policy "Developers can read own eligibility"
on public.developer_eligibility
for select
to authenticated
using (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create policy "Developers can submit pending eligibility"
on public.developer_eligibility
for insert
to authenticated
with check (
  status = 'pending'
  and verified_at is null
  and reviewed_by is null
  and developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
) values (
  'eligibility-evidence',
  'eligibility-evidence',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png']
) on conflict (id) do nothing;

create policy "Developers upload own eligibility evidence"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'eligibility-evidence'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Developers read own eligibility evidence"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'eligibility-evidence'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

comment on table public.eligibility_policies is
  'Versioned university eligibility rules used at application time.';

comment on table public.developer_eligibility is
  'Private student or recent-graduate verification state and evidence pointer.';
