-- Public, consent-bound developer detail fields. Private eligibility evidence
-- and raw model responses remain outside this view.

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
  evaluation.created_at as evaluated_at,
  job.model as evaluation_model,
  job.prompt_version as evaluation_prompt_version
from public.developer_listings as listing
join public.evaluation_results as evaluation
  on evaluation.id = listing.evaluation_result_id
join public.evaluation_jobs as job
  on job.id = evaluation.evaluation_job_id
where listing.status = 'published';

grant select on table public.public_developer_listings
  to anon, authenticated;

comment on view public.public_developer_listings is
  'Consent-bound public developer evidence without eligibility documents or raw model responses.';
