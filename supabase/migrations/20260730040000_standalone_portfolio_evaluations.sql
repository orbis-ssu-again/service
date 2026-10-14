-- A developer can create a public portfolio evaluation before receiving an
-- offer. Milestone evidence remains in the canonical agreement tables.

create unique index project_submissions_portfolio_commit_unique_idx
on public.project_submissions (
  developer_id,
  github_repository_id,
  commit_sha
)
where private_offer_milestone_id is null;

comment on index public.project_submissions_portfolio_commit_unique_idx is
  'Prevents duplicate standalone evaluations for the same fixed commit.';
