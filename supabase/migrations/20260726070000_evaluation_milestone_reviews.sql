-- Link GitHub submissions to private offer milestones and persist sponsor
-- review notes without changing the existing evaluation result shape.

-- private_offer_milestone_id: 제출된 GitHub 평가 요청이 어떤 비공개
-- 오퍼 마일스톤에 해당하는지 연결함.
alter table public.project_submissions
add column private_offer_milestone_id uuid
  references public.private_offer_milestones(id) on delete restrict;

alter table public.project_submissions
drop constraint project_submissions_developer_id_github_repository_id_commi_key;

alter table public.project_submissions
add constraint project_submissions_developer_repo_commit_milestone_key
unique (
  developer_id,
  github_repository_id,
  commit_sha,
  private_offer_milestone_id
);

-- TODO: 반려/승인 이력은 현재 최신 결정만 저장함.
-- 반려/재제출 이력을 보존하려면 별도 history table을 추가할 것.
-- sponsor_decision_note: 최신 승인/반려 사유 또는 후원사 메모를 저장함.
-- sponsor_decided_at: 최신 승인/반려 처리 시각을 저장함.
alter table public.private_offer_milestones
add column sponsor_decision_note text,
add column sponsor_decided_at timestamptz;

create index project_submissions_private_offer_milestone_idx
  on public.project_submissions (private_offer_milestone_id);

create policy "Offer sponsors can read milestone submissions"
on public.project_submissions
for select
to authenticated
using (
  private_offer_milestone_id in (
    select milestone.id
    from public.private_offer_milestones as milestone
    join public.private_offers as offer
      on offer.id = milestone.private_offer_id
    join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    where sponsor.user_id = (select auth.uid())
  )
);

create policy "Offer sponsors can read milestone evaluation jobs"
on public.evaluation_jobs
for select
to authenticated
using (
  submission_id in (
    select submission.id
    from public.project_submissions as submission
    join public.private_offer_milestones as milestone
      on milestone.id = submission.private_offer_milestone_id
    join public.private_offers as offer
      on offer.id = milestone.private_offer_id
    join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    where sponsor.user_id = (select auth.uid())
  )
);

create policy "Offer sponsors can read milestone evaluation results"
on public.evaluation_results
for select
to authenticated
using (
  evaluation_job_id in (
    select job.id
    from public.evaluation_jobs as job
    join public.project_submissions as submission
      on submission.id = job.submission_id
    join public.private_offer_milestones as milestone
      on milestone.id = submission.private_offer_milestone_id
    join public.private_offers as offer
      on offer.id = milestone.private_offer_id
    join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    where sponsor.user_id = (select auth.uid())
  )
);
