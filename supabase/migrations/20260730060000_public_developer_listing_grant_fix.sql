-- Fix the public_developer_listings regression introduced by
-- 20260730030000_public_developer_detail.sql.
--
-- That migration added INNER JOINs to evaluation_results and evaluation_jobs
-- while keeping security_invoker = true. Under invoker privileges this breaks
-- every non-service-role read:
--   * evaluation_results / evaluation_jobs are revoked from anon entirely
--     (20260726040000 lines 192-194) and only granted to authenticated
--     (lines 199-200), where RLS then restricts rows to the owning developer.
--   * developer_listings is column-granted only (20260726040000 lines 202-220
--     plus 20260728030000 lines 326-332) and evaluation_result_id was never
--     included -- PostgreSQL checks column privileges for columns referenced in
--     JOIN/WHERE, not just in the select list.
-- Result: /developers, /developers/[developerId] and the direct-offer developer
-- picker return nothing for every real caller.
--
-- Fix: denormalize the three evaluation metadata fields onto developer_listings
-- at publish time and drop the joins from the view. This keeps the public
-- surface consent-bound without widening grants on the evaluation tables.

alter table public.developer_listings
  add column if not exists evaluated_at timestamptz,
  add column if not exists evaluation_model text,
  add column if not exists evaluation_prompt_version text;

comment on column public.developer_listings.evaluated_at is
  'Snapshot of evaluation_results.created_at at publish time.';
comment on column public.developer_listings.evaluation_model is
  'Snapshot of evaluation_jobs.model at publish time.';
comment on column public.developer_listings.evaluation_prompt_version is
  'Snapshot of evaluation_jobs.prompt_version at publish time.';

-- Backfill listings published before this migration.
update public.developer_listings as listing
set
  evaluated_at = evaluation.created_at,
  evaluation_model = job.model,
  evaluation_prompt_version = job.prompt_version
from
  public.evaluation_results as evaluation
  join public.evaluation_jobs as job
    on job.id = evaluation.evaluation_job_id
where
  evaluation.id = listing.evaluation_result_id
  and (
    listing.evaluated_at is null
    or listing.evaluation_model is null
    or listing.evaluation_prompt_version is null
  );

grant select (
  evaluated_at,
  evaluation_model,
  evaluation_prompt_version
) on table public.developer_listings to anon, authenticated;

-- Republish with the denormalized evaluation metadata. Body is identical to
-- 20260728030000 apart from the evaluation_jobs lookup and the three new
-- columns.
create or replace function public.publish_developer_listing(
  requested_user_id uuid,
  requested_submission_id uuid,
  requested_headline text,
  requested_skills text[],
  requested_published_fields jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_developer public.developers%rowtype;
  target_submission public.project_submissions%rowtype;
  target_repository public.github_repositories%rowtype;
  target_github public.github_accounts%rowtype;
  target_result public.evaluation_results%rowtype;
  target_job public.evaluation_jobs%rowtype;
  target_eligibility public.developer_eligibility%rowtype;
  target_wallet public.wallets%rowtype;
  target_verification public.wallet_verification_snapshots%rowtype;
  target_wallet_name public.wallet_names%rowtype;
  listing_id uuid;
begin
  if
    char_length(requested_headline) not between 1 and 160
    or jsonb_typeof(requested_published_fields) <> 'array'
    or requested_published_fields = '[]'::jsonb
    or not requested_published_fields <@ '[
      "display_name",
      "github_username",
      "github_avatar_url",
      "repository",
      "commit_sha",
      "skills",
      "evaluation",
      "wallet_address",
      "wallet_name",
      "dojang_assurance"
    ]'::jsonb
  then
    return null;
  end if;

  select developer.*
  into target_developer
  from public.developers as developer
  where developer.user_id = requested_user_id;
  if not found then return null; end if;

  select submission.*
  into target_submission
  from public.project_submissions as submission
  where
    submission.id = requested_submission_id
    and submission.developer_id = target_developer.id
    and submission.status in ('review_required', 'completed');
  if not found then return null; end if;

  select repository.*
  into target_repository
  from public.github_repositories as repository
  where repository.id = target_submission.github_repository_id;
  if not found then return null; end if;

  select github.*
  into target_github
  from public.github_accounts as github
  where github.user_id = requested_user_id;
  if not found then return null; end if;

  select result.*
  into target_result
  from public.evaluation_results as result
  join public.evaluation_jobs as job
    on job.id = result.evaluation_job_id
  where
    job.submission_id = target_submission.id
    and job.status = 'succeeded'
  order by result.created_at desc
  limit 1;
  if not found then return null; end if;

  select job.*
  into target_job
  from public.evaluation_jobs as job
  where job.id = target_result.evaluation_job_id;
  if not found then return null; end if;

  select eligibility.*
  into target_eligibility
  from public.developer_eligibility as eligibility
  where
    eligibility.developer_id = target_developer.id
    and eligibility.status = 'verified'
    and eligibility.eligible_until > now()
  order by eligibility.verified_at desc
  limit 1;
  if not found then return null; end if;

  select wallet.*
  into target_wallet
  from public.wallets as wallet
  where
    wallet.user_id = requested_user_id
    and wallet.is_primary
    and wallet.verified_at is not null;
  if not found then return null; end if;

  select verification.*
  into target_verification
  from public.wallet_verification_snapshots as verification
  where
    verification.wallet_id = target_wallet.id
    and verification.is_verified
    and verification.assurance_label in ('testnet_faucet', 'upbit_korea')
    and verification.checked_at > now() - interval '10 minutes'
    and (
      verification.expires_at is null
      or verification.expires_at > now()
    )
  order by verification.checked_at desc
  limit 1;
  if not found then return null; end if;

  select wallet_name.*
  into target_wallet_name
  from public.wallet_names as wallet_name
  where
    wallet_name.wallet_id = target_wallet.id
    and wallet_name.namespace = 'up.id'
    and wallet_name.resolved_address = target_wallet.address
    and (
      wallet_name.expires_at is null
      or wallet_name.expires_at > now()
    )
  order by wallet_name.resolved_at desc
  limit 1;

  insert into public.developer_listings (
    developer_id,
    submission_id,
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
    public_consent_at,
    published_fields,
    eligibility_snapshot_id,
    wallet_verification_snapshot_id,
    evaluation_result_id,
    evaluated_at,
    evaluation_model,
    evaluation_prompt_version,
    wallet_address,
    wallet_name,
    dojang_assurance_label,
    published_at
  ) values (
    target_developer.id,
    target_submission.id,
    'published',
    requested_headline,
    target_developer.display_name,
    target_github.github_username,
    target_github.avatar_url,
    target_repository.full_name,
    target_repository.repository_url,
    target_submission.commit_sha,
    requested_skills,
    target_result.overall_score,
    target_result.summary,
    now(),
    requested_published_fields,
    target_eligibility.id,
    target_verification.id,
    target_result.id,
    target_result.created_at,
    target_job.model,
    target_job.prompt_version,
    target_wallet.address,
    target_wallet_name.name,
    target_verification.assurance_label,
    now()
  )
  on conflict (developer_id) do update
  set
    submission_id = excluded.submission_id,
    status = excluded.status,
    headline = excluded.headline,
    developer_display_name = excluded.developer_display_name,
    github_username = excluded.github_username,
    github_avatar_url = excluded.github_avatar_url,
    repository_full_name = excluded.repository_full_name,
    repository_url = excluded.repository_url,
    commit_sha = excluded.commit_sha,
    skills = excluded.skills,
    overall_score = excluded.overall_score,
    evaluation_summary = excluded.evaluation_summary,
    public_consent_at = excluded.public_consent_at,
    published_fields = excluded.published_fields,
    eligibility_snapshot_id = excluded.eligibility_snapshot_id,
    wallet_verification_snapshot_id =
      excluded.wallet_verification_snapshot_id,
    evaluation_result_id = excluded.evaluation_result_id,
    evaluated_at = excluded.evaluated_at,
    evaluation_model = excluded.evaluation_model,
    evaluation_prompt_version = excluded.evaluation_prompt_version,
    wallet_address = excluded.wallet_address,
    wallet_name = excluded.wallet_name,
    dojang_assurance_label = excluded.dojang_assurance_label,
    published_at = excluded.published_at,
    updated_at = now()
  returning id into listing_id;

  return listing_id;
end;
$$;

revoke all on function public.publish_developer_listing(
  uuid,
  uuid,
  text,
  text[],
  jsonb
) from public, anon, authenticated;
grant execute on function public.publish_developer_listing(
  uuid,
  uuid,
  text,
  text[],
  jsonb
) to service_role;

-- Same 20 columns in the same order as 20260730030000, sourced entirely from
-- developer_listings so that security_invoker only needs the granted columns.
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
  listing.published_at,
  listing.wallet_address,
  listing.wallet_name,
  listing.dojang_assurance_label,
  listing.public_consent_at,
  listing.published_fields,
  listing.evaluated_at,
  listing.evaluation_model,
  listing.evaluation_prompt_version
from public.developer_listings as listing
where listing.status = 'published';

grant select on table public.public_developer_listings
  to anon, authenticated;

comment on view public.public_developer_listings is
  'Consent-bound public developer evidence without eligibility documents or raw model responses. Evaluation metadata is denormalized at publish time so the view needs no privileges on evaluation_jobs/evaluation_results.';
