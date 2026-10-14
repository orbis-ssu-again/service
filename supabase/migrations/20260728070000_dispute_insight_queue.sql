-- Dispute AI insights are a separate, non-binding and sensitive-data queue.
-- No Free Tier job can be represented by this schema.

create table public.dispute_insight_jobs (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  requested_by_admin_user_id uuid not null
    references public.users(id) on delete restrict,
  status text not null default 'queued' check (
    status in ('queued', 'running', 'succeeded', 'failed', 'cancelled')
  ),
  provider text not null default 'gemini' check (provider = 'gemini'),
  model text not null,
  prompt_version text not null,
  processing_tier text not null check (
    processing_tier = 'paid_enterprise'
  ),
  data_classification text not null default 'sensitive_dispute' check (
    data_classification = 'sensitive_dispute'
  ),
  redacted_only boolean not null default true check (redacted_only),
  error_message text,
  queued_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'running' and started_at is not null)
    or status <> 'running'
  ),
  check (
    (
      status in ('succeeded', 'failed')
      and started_at is not null
      and completed_at is not null
    )
    or status not in ('succeeded', 'failed')
  )
);

create unique index dispute_insight_jobs_one_active_idx
  on public.dispute_insight_jobs (dispute_id)
  where status in ('queued', 'running');

create index dispute_insight_jobs_status_queued_idx
  on public.dispute_insight_jobs (status, queued_at);

create trigger set_dispute_insight_jobs_updated_at
before update on public.dispute_insight_jobs
for each row execute function public.set_updated_at();

create table public.dispute_insight_results (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null unique
    references public.dispute_insight_jobs(id) on delete cascade,
  summary text not null check (char_length(summary) between 1 and 12000),
  facts jsonb not null default '[]'::jsonb check (
    jsonb_typeof(facts) = 'array'
  ),
  uncertainties jsonb not null default '[]'::jsonb check (
    jsonb_typeof(uncertainties) = 'array'
  ),
  evidence_references jsonb not null default '[]'::jsonb check (
    jsonb_typeof(evidence_references) = 'array'
  ),
  raw_response jsonb not null default '{}'::jsonb check (
    jsonb_typeof(raw_response) = 'object'
  ),
  is_non_binding boolean not null default true check (is_non_binding),
  created_at timestamptz not null default now()
);

alter table public.dispute_insight_jobs enable row level security;
alter table public.dispute_insight_results enable row level security;

revoke all on table public.dispute_insight_jobs from anon, authenticated;
revoke all on table public.dispute_insight_results from anon, authenticated;
grant select on table public.dispute_insight_jobs to authenticated;
grant select on table public.dispute_insight_results to authenticated;

create or replace function private.is_current_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.users as app_user
    where
      app_user.id = (select auth.uid())
      and app_user.role = 'admin'
  );
$$;

revoke all on function private.is_current_admin() from public;
grant execute on function private.is_current_admin() to authenticated;

create policy "Administrators read dispute insight jobs"
on public.dispute_insight_jobs
for select
to authenticated
using (private.is_current_admin());

create policy "Administrators read dispute insight results"
on public.dispute_insight_results
for select
to authenticated
using (
  job_id in (
    select job.id
    from public.dispute_insight_jobs as job
    where private.is_current_admin()
  )
);

create or replace function public.claim_dispute_insight_job()
returns setof public.dispute_insight_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed_id uuid;
begin
  select job.id
  into claimed_id
  from public.dispute_insight_jobs as job
  where job.status = 'queued'
  order by job.queued_at, job.id
  for update skip locked
  limit 1;

  if claimed_id is null then return; end if;

  return query
  update public.dispute_insight_jobs
  set status = 'running', started_at = now(), error_message = null
  where id = claimed_id and status = 'queued'
  returning *;
end;
$$;

revoke all on function public.claim_dispute_insight_job() from public;
grant execute on function public.claim_dispute_insight_job()
  to service_role;

create or replace function public.complete_dispute_insight_job(
  requested_job_id uuid,
  result_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_job public.dispute_insight_jobs%rowtype;
begin
  if
    jsonb_typeof(result_payload) <> 'object'
    or jsonb_typeof(result_payload -> 'facts') <> 'array'
    or jsonb_typeof(result_payload -> 'uncertainties') <> 'array'
    or jsonb_typeof(result_payload -> 'evidenceReferences') <> 'array'
    or char_length(result_payload ->> 'summary') not between 1 and 12000
  then
    return false;
  end if;

  select job.*
  into target_job
  from public.dispute_insight_jobs as job
  where job.id = requested_job_id
  for update;
  if not found or target_job.status <> 'running' then return false; end if;

  insert into public.dispute_insight_results (
    job_id,
    summary,
    facts,
    uncertainties,
    evidence_references,
    raw_response,
    is_non_binding
  ) values (
    target_job.id,
    result_payload ->> 'summary',
    result_payload -> 'facts',
    result_payload -> 'uncertainties',
    result_payload -> 'evidenceReferences',
    coalesce(result_payload -> 'rawResponse', '{}'::jsonb),
    true
  );

  update public.dispute_insight_jobs
  set status = 'succeeded', completed_at = now()
  where id = target_job.id;

  update public.disputes
  set
    ai_summary = result_payload - 'rawResponse',
    ai_provider = target_job.provider,
    ai_model = target_job.model,
    ai_prompt_version = target_job.prompt_version
  where id = target_job.dispute_id;

  insert into public.case_actions (
    dispute_id,
    action_type,
    payload
  ) values (
    target_job.dispute_id,
    'ai_summary_completed',
    jsonb_build_object(
      'jobId', target_job.id,
      'isNonBinding', true
    )
  );

  return true;
end;
$$;

create or replace function public.fail_dispute_insight_job(
  requested_job_id uuid,
  requested_error_message text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.dispute_insight_jobs
  set
    status = 'failed',
    error_message = left(requested_error_message, 4000),
    completed_at = now()
  where id = requested_job_id and status = 'running';
  return found;
end;
$$;

revoke all on function public.complete_dispute_insight_job(uuid, jsonb)
  from public;
revoke all on function public.fail_dispute_insight_job(uuid, text)
  from public;
grant execute on function public.complete_dispute_insight_job(uuid, jsonb)
  to service_role;
grant execute on function public.fail_dispute_insight_job(uuid, text)
  to service_role;

comment on table public.dispute_insight_jobs is
  'Paid-processing-only queue for redacted, non-binding dispute insights.';
comment on table public.dispute_insight_results is
  'Human-review aid only; never authorizes selection, payout, or resolution.';
