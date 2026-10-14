-- Atomic evaluation jobs, sponsor-safe RLS, and evidence-bound developer
-- publication. Gemini remains advisory and cannot publish or settle work.

create or replace function private.is_private_offer_sponsor(
  target_private_offer_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.private_offers as offer
    join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    where
      offer.id = target_private_offer_id
      and sponsor.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_submission_sponsor(
  target_submission_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.project_submissions as submission
    join public.private_offer_milestones as milestone
      on milestone.id = submission.private_offer_milestone_id
    join public.private_offers as offer
      on offer.id = milestone.private_offer_id
    join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    where
      submission.id = target_submission_id
      and sponsor.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_evaluation_job_sponsor(
  target_evaluation_job_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.evaluation_jobs as job
    where
      job.id = target_evaluation_job_id
      and private.is_submission_sponsor(job.submission_id)
  );
$$;

revoke all on function private.is_private_offer_sponsor(uuid) from public;
revoke all on function private.is_submission_sponsor(uuid) from public;
revoke all on function private.is_evaluation_job_sponsor(uuid) from public;
grant execute on function private.is_private_offer_sponsor(uuid)
  to authenticated;
grant execute on function private.is_submission_sponsor(uuid)
  to authenticated;
grant execute on function private.is_evaluation_job_sponsor(uuid)
  to authenticated;

drop policy if exists "Offer sponsors can read milestone submissions"
  on public.project_submissions;
create policy "Offer sponsors can read milestone submissions"
on public.project_submissions
for select
to authenticated
using (private.is_submission_sponsor(id));

drop policy if exists "Offer sponsors can read milestone evaluation jobs"
  on public.evaluation_jobs;
create policy "Offer sponsors can read milestone evaluation jobs"
on public.evaluation_jobs
for select
to authenticated
using (private.is_submission_sponsor(submission_id));

drop policy if exists "Offer sponsors can read milestone evaluation results"
  on public.evaluation_results;
create policy "Offer sponsors can read milestone evaluation results"
on public.evaluation_results
for select
to authenticated
using (private.is_evaluation_job_sponsor(evaluation_job_id));

create or replace function public.claim_evaluation_job()
returns table (
  id uuid,
  submission_id uuid,
  model text,
  prompt_version text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed_job public.evaluation_jobs%rowtype;
begin
  select job.*
  into claimed_job
  from public.evaluation_jobs as job
  where job.status = 'queued'
  order by job.queued_at, job.id
  for update skip locked
  limit 1;

  if not found then
    return;
  end if;

  update public.evaluation_jobs as job
  set
    status = 'running',
    started_at = now(),
    error_code = null,
    error_message = null
  where
    job.id = claimed_job.id
    and job.status = 'queued';

  if not found then
    return;
  end if;

  update public.project_submissions as submission
  set
    status = 'evaluating',
    evaluation_started_at = now(),
    failure_reason = null
  where submission.id = claimed_job.submission_id;

  return query
  select
    claimed_job.id,
    claimed_job.submission_id,
    claimed_job.model,
    claimed_job.prompt_version;
end;
$$;

create or replace function public.complete_evaluation_job(
  requested_job_id uuid,
  requested_submission_id uuid,
  result_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  locked_job public.evaluation_jobs%rowtype;
begin
  select job.*
  into locked_job
  from public.evaluation_jobs as job
  where job.id = requested_job_id
  for update;

  if
    not found
    or locked_job.submission_id <> requested_submission_id
    or locked_job.status <> 'running'
  then
    return false;
  end if;

  insert into public.evaluation_results (
    evaluation_job_id,
    overall_score,
    code_quality_score,
    completeness_score,
    documentation_score,
    testing_score,
    activity_reliability_score,
    summary,
    strengths,
    risks,
    evidence_summary,
    raw_response
  ) values (
    requested_job_id,
    (result_payload->>'overall_score')::numeric,
    (result_payload->>'code_quality_score')::numeric,
    (result_payload->>'completeness_score')::numeric,
    (result_payload->>'documentation_score')::numeric,
    (result_payload->>'testing_score')::numeric,
    (result_payload->>'activity_reliability_score')::numeric,
    result_payload->>'summary',
    coalesce(result_payload->'strengths', '[]'::jsonb),
    coalesce(result_payload->'risks', '[]'::jsonb),
    coalesce(result_payload->'evidence_summary', '{}'::jsonb),
    coalesce(result_payload->'raw_response', '{}'::jsonb)
  );

  update public.evaluation_jobs
  set
    status = 'succeeded',
    completed_at = now()
  where id = requested_job_id;

  update public.project_submissions
  set
    status = 'review_required',
    evaluation_completed_at = now()
  where id = requested_submission_id;

  return true;
end;
$$;

create or replace function public.fail_evaluation_job(
  requested_job_id uuid,
  requested_submission_id uuid,
  requested_error_message text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  locked_job public.evaluation_jobs%rowtype;
begin
  select job.*
  into locked_job
  from public.evaluation_jobs as job
  where job.id = requested_job_id
  for update;

  if
    not found
    or locked_job.submission_id <> requested_submission_id
    or locked_job.status <> 'running'
  then
    return false;
  end if;

  update public.evaluation_jobs
  set
    status = 'failed',
    error_code = 'worker_failure',
    error_message = left(requested_error_message, 1000),
    completed_at = now()
  where id = requested_job_id;

  update public.project_submissions
  set
    status = 'failed',
    failure_reason = left(requested_error_message, 1000),
    evaluation_completed_at = now()
  where id = requested_submission_id;

  return true;
end;
$$;

revoke all on function public.claim_evaluation_job()
  from public, anon, authenticated;
revoke all on function public.complete_evaluation_job(uuid, uuid, jsonb)
  from public, anon, authenticated;
revoke all on function public.fail_evaluation_job(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.claim_evaluation_job() to service_role;
grant execute on function public.complete_evaluation_job(uuid, uuid, jsonb)
  to service_role;
grant execute on function public.fail_evaluation_job(uuid, uuid, text)
  to service_role;

alter table public.developer_listings
add column public_consent_at timestamptz,
add column published_fields jsonb not null default '[]'::jsonb check (
  jsonb_typeof(published_fields) = 'array'
),
add column eligibility_snapshot_id uuid
  references public.developer_eligibility(id) on delete restrict,
add column wallet_verification_snapshot_id uuid
  references public.wallet_verification_snapshots(id) on delete restrict,
add column evaluation_result_id uuid
  references public.evaluation_results(id) on delete restrict,
add column wallet_address text,
add column wallet_name text,
add column dojang_assurance_label text check (
  dojang_assurance_label is null
  or dojang_assurance_label in ('testnet_faucet', 'upbit_korea')
),
add constraint developer_listings_publication_evidence_check check (
  (
    status = 'published'
    and published_at is not null
    and public_consent_at is not null
    and eligibility_snapshot_id is not null
    and wallet_verification_snapshot_id is not null
    and evaluation_result_id is not null
    and wallet_address is not null
    and dojang_assurance_label is not null
  )
  or status <> 'published'
),
add constraint developer_listings_wallet_address_check check (
  wallet_address is null
  or (
    wallet_address = lower(wallet_address)
    and wallet_address ~ '^0x[0-9a-f]{40}$'
  )
),
add constraint developer_listings_wallet_name_check check (
  wallet_name is null or wallet_name ~ '^[a-z0-9-]+(\.[a-z0-9-]+)*\.up\.id$'
);

grant select (
  public_consent_at,
  published_fields,
  wallet_address,
  wallet_name,
  dojang_assurance_label
) on table public.developer_listings to anon, authenticated;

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
  listing.dojang_assurance_label
from public.developer_listings as listing
where listing.status = 'published';

grant select on table public.public_developer_listings
  to anon, authenticated;

comment on function public.publish_developer_listing(
  uuid,
  uuid,
  text,
  text[],
  jsonb
) is
  'Service-role-only publication after consent, current eligibility, current Dojang, and a completed evaluation.';
