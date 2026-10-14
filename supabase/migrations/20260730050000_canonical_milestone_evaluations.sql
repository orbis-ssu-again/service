-- Keep the human-readable acceptance criteria beside the hash committed to
-- the escrow and allow an on-chain-confirmed milestone submission to request
-- an optional GitHub/Gemini evaluation.

alter table public.agreement_milestones
add column acceptance_criteria text;

update public.agreement_milestones as milestone
set acceptance_criteria = source.payment_condition
from public.agreements as agreement
join public.private_offer_milestones as source
  on source.private_offer_id = agreement.private_offer_id
where milestone.agreement_id = agreement.id
  and milestone.milestone_index = source.milestone_order - 1
  and agreement.source_type = 'direct_offer';

update public.agreement_milestones as milestone
set acceptance_criteria = nullif(
  split_part(source.description, E'\n\nAcceptance: ', 2),
  ''
)
from public.agreements as agreement
join public.challenge_milestones as source
  on source.challenge_quest_id = agreement.challenge_quest_id
where milestone.agreement_id = agreement.id
  and milestone.milestone_index = source.milestone_order - 1
  and agreement.source_type = 'open_rfp'
  and milestone.acceptance_criteria is null;

alter table public.agreement_milestones
add constraint agreement_milestones_acceptance_criteria_length_check
check (
  acceptance_criteria is null
  or char_length(acceptance_criteria) between 1 and 10000
);

alter table public.milestone_submissions
add column evaluation_requested boolean not null default false,
add column github_repository_id uuid
  references public.github_repositories(id) on delete restrict;

alter table public.milestone_submissions
add constraint milestone_submissions_evaluation_repository_check
check (
  (evaluation_requested and github_repository_id is not null)
  or (not evaluation_requested and github_repository_id is null)
);

alter table public.project_submissions
add column milestone_submission_id uuid unique
  references public.milestone_submissions(id) on delete restrict;

drop index if exists public.project_submissions_portfolio_commit_unique_idx;

create unique index project_submissions_portfolio_commit_unique_idx
on public.project_submissions (
  developer_id,
  github_repository_id,
  commit_sha
)
where
  private_offer_milestone_id is null
  and milestone_submission_id is null;

create index project_submissions_milestone_submission_idx
on public.project_submissions (milestone_submission_id)
where milestone_submission_id is not null;

comment on column public.agreement_milestones.acceptance_criteria is
  'Private human-readable criteria whose hash is committed on-chain.';

comment on column public.milestone_submissions.evaluation_requested is
  'Queues optional AI evaluation only after MilestoneSubmitted is confirmed.';
