-- GitHub repository snapshots, Gemini evaluation jobs, and the public
-- developer listing projection.

create table public.github_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  github_user_id bigint not null unique,
  github_username text not null,
  avatar_url text,
  profile_url text not null,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index github_accounts_username_unique_idx
  on public.github_accounts (lower(github_username));

create table public.github_repositories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  github_repository_id bigint not null,
  full_name text not null,
  repository_url text not null,
  default_branch text not null,
  visibility text not null default 'public' check (
    visibility in ('public', 'private')
  ),
  is_fork boolean not null default false,
  is_archived boolean not null default false,
  selected_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, github_repository_id)
);

create table public.project_submissions (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null references public.developers(id) on delete cascade,
  github_repository_id uuid not null
    references public.github_repositories(id) on delete restrict,
  commit_sha text not null check (
    commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'
  ),
  status text not null default 'queued' check (
    status in (
      'queued',
      'collecting',
      'evaluating',
      'review_required',
      'completed',
      'failed',
      'cancelled'
    )
  ),
  failure_reason text,
  submitted_at timestamptz not null default now(),
  evaluation_started_at timestamptz,
  evaluation_completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (developer_id, github_repository_id, commit_sha)
);

create table public.evaluation_jobs (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null
    references public.project_submissions(id) on delete cascade,
  attempt integer not null default 1 check (attempt > 0),
  status text not null default 'queued' check (
    status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  provider text not null default 'gemini',
  model text not null,
  prompt_version text not null,
  error_code text,
  error_message text,
  queued_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (submission_id, attempt)
);

create table public.evaluation_results (
  id uuid primary key default gen_random_uuid(),
  evaluation_job_id uuid not null unique
    references public.evaluation_jobs(id) on delete cascade,
  overall_score numeric(5, 2) not null check (
    overall_score between 0 and 100
  ),
  code_quality_score numeric(5, 2) not null check (
    code_quality_score between 0 and 100
  ),
  completeness_score numeric(5, 2) not null check (
    completeness_score between 0 and 100
  ),
  documentation_score numeric(5, 2) not null check (
    documentation_score between 0 and 100
  ),
  testing_score numeric(5, 2) not null check (
    testing_score between 0 and 100
  ),
  activity_reliability_score numeric(5, 2) not null check (
    activity_reliability_score between 0 and 100
  ),
  summary text not null,
  strengths jsonb not null default '[]'::jsonb check (
    jsonb_typeof(strengths) = 'array'
  ),
  risks jsonb not null default '[]'::jsonb check (
    jsonb_typeof(risks) = 'array'
  ),
  evidence_summary jsonb not null default '{}'::jsonb check (
    jsonb_typeof(evidence_summary) = 'object'
  ),
  raw_response jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.developer_listings (
  id uuid primary key default gen_random_uuid(),
  developer_id uuid not null unique
    references public.developers(id) on delete cascade,
  submission_id uuid not null unique
    references public.project_submissions(id) on delete restrict,
  status text not null default 'draft' check (
    status in ('draft', 'pending_review', 'published', 'hidden', 'rejected')
  ),
  headline text not null check (char_length(headline) between 1 and 160),
  developer_display_name text not null,
  github_username text not null,
  github_avatar_url text,
  repository_full_name text not null,
  repository_url text not null,
  commit_sha text not null,
  skills text[] not null default '{}',
  overall_score numeric(5, 2) not null check (
    overall_score between 0 and 100
  ),
  evaluation_summary text not null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'published' and published_at is not null)
    or status <> 'published'
  )
);

create index github_repositories_user_selected_at_idx
  on public.github_repositories (user_id, selected_at desc);

create index project_submissions_developer_status_idx
  on public.project_submissions (developer_id, status, submitted_at desc);

create index evaluation_jobs_status_queued_at_idx
  on public.evaluation_jobs (status, queued_at);

create index developer_listings_status_published_at_idx
  on public.developer_listings (status, published_at desc);

create trigger set_github_accounts_updated_at
before update on public.github_accounts
for each row execute function public.set_updated_at();

create trigger set_github_repositories_updated_at
before update on public.github_repositories
for each row execute function public.set_updated_at();

create trigger set_project_submissions_updated_at
before update on public.project_submissions
for each row execute function public.set_updated_at();

create trigger set_evaluation_jobs_updated_at
before update on public.evaluation_jobs
for each row execute function public.set_updated_at();

create trigger set_developer_listings_updated_at
before update on public.developer_listings
for each row execute function public.set_updated_at();

alter table public.github_accounts enable row level security;
alter table public.github_repositories enable row level security;
alter table public.project_submissions enable row level security;
alter table public.evaluation_jobs enable row level security;
alter table public.evaluation_results enable row level security;
alter table public.developer_listings enable row level security;

revoke all on table public.github_accounts from anon, authenticated;
revoke all on table public.github_repositories from anon, authenticated;
revoke all on table public.project_submissions from anon, authenticated;
revoke all on table public.evaluation_jobs from anon, authenticated;
revoke all on table public.evaluation_results from anon, authenticated;
revoke all on table public.developer_listings from anon, authenticated;

grant select on table public.github_accounts to authenticated;
grant select on table public.github_repositories to authenticated;
grant select on table public.project_submissions to authenticated;
grant select on table public.evaluation_jobs to authenticated;
grant select on table public.evaluation_results to authenticated;

grant select (
  id,
  status,
  headline,
  developer_display_name,
  github_username,
  github_avatar_url,
  repository_full_name,
  repository_url,
  commit_sha,
  skills,
  overall_score,
  evaluation_summary,
  published_at,
  created_at,
  updated_at
) on table public.developer_listings to anon, authenticated;

create policy "Users can read own GitHub account"
on public.github_accounts
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "Users can read own repository snapshots"
on public.github_repositories
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "Developers can read own submissions"
on public.project_submissions
for select
to authenticated
using (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create policy "Developers can read own evaluation jobs"
on public.evaluation_jobs
for select
to authenticated
using (
  submission_id in (
    select submission.id
    from public.project_submissions as submission
    join public.developers as developer
      on developer.id = submission.developer_id
    where developer.user_id = (select auth.uid())
  )
);

create policy "Developers can read own evaluation results"
on public.evaluation_results
for select
to authenticated
using (
  evaluation_job_id in (
    select job.id
    from public.evaluation_jobs as job
    join public.project_submissions as submission
      on submission.id = job.submission_id
    join public.developers as developer
      on developer.id = submission.developer_id
    where developer.user_id = (select auth.uid())
  )
);

create policy "Public can read published developer listings"
on public.developer_listings
for select
to anon, authenticated
using (status = 'published');

create policy "Developers can read own listing"
on public.developer_listings
for select
to authenticated
using (
  developer_id in (
    select developer.id
    from public.developers as developer
    where developer.user_id = (select auth.uid())
  )
);

create or replace view public.public_developer_listings
with (security_invoker = true)
as
select
  listing.id,
  listing.headline,
  listing.developer_display_name,
  listing.github_username,
  listing.github_avatar_url,
  listing.repository_full_name,
  listing.repository_url,
  listing.commit_sha,
  listing.skills,
  listing.overall_score,
  listing.evaluation_summary,
  listing.published_at
from public.developer_listings as listing
where listing.status = 'published';

grant select on table public.public_developer_listings
  to anon, authenticated;

comment on table public.github_accounts is
  'GitHub identity metadata only. OAuth provider tokens are never stored here.';

comment on table public.developer_listings is
  'Denormalized public projection approved for sponsor discovery.';
