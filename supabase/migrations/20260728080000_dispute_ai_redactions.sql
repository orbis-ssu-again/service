-- Explicit, administrator-prepared redacted copies are the only evidence that
-- the sensitive dispute insight worker may read. Original statements, URLs,
-- and Storage objects stay outside the model boundary.

create table public.dispute_ai_redactions (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  source_evidence_id uuid
    references public.dispute_evidence(id) on delete restrict,
  prepared_by_admin_user_id uuid not null
    references public.users(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 200),
  evidence_type text not null check (
    evidence_type in (
      'statement',
      'github',
      'document',
      'timeline',
      'other'
    )
  ),
  redacted_text text not null check (
    char_length(redacted_text) between 1 and 20000
  ),
  content_sha256 text not null check (
    content_sha256 = lower(content_sha256)
    and content_sha256 ~ '^[0-9a-f]{64}$'
  ),
  created_at timestamptz not null default now(),
  unique (dispute_id, content_sha256)
);

create index dispute_ai_redactions_dispute_created_idx
  on public.dispute_ai_redactions (dispute_id, created_at, id);

alter table public.dispute_insight_jobs
add column redaction_manifest jsonb;

-- Jobs queued before this migration did not freeze an explicit safe input set
-- and therefore must never be processed.
update public.dispute_insight_jobs
set status = 'cancelled'
where status in ('queued', 'running');

update public.dispute_insight_jobs
set redaction_manifest = '[]'::jsonb
where redaction_manifest is null;

alter table public.dispute_insight_jobs
alter column redaction_manifest set default '[]'::jsonb,
alter column redaction_manifest set not null;

alter table public.dispute_insight_jobs
add constraint dispute_insight_jobs_redaction_manifest_check check (
  jsonb_typeof(redaction_manifest) = 'array'
  and jsonb_array_length(redaction_manifest) <= 100
  and (
    status not in ('queued', 'running', 'succeeded')
    or jsonb_array_length(redaction_manifest) >= 1
  )
);

alter table public.dispute_ai_redactions enable row level security;

revoke all on table public.dispute_ai_redactions from anon, authenticated;
grant select on table public.dispute_ai_redactions to authenticated;
grant select, insert, update, delete
  on table public.dispute_ai_redactions
  to service_role;

create policy "Administrators read prepared dispute redactions"
on public.dispute_ai_redactions
for select
to authenticated
using (private.is_current_admin());

create or replace function private.guard_dispute_ai_redaction_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'Dispute AI redactions are append-only'
      using errcode = '23514';
  end if;

  if exists (
    select 1
    from public.dispute_insight_jobs as job
    cross join lateral
      jsonb_array_elements(job.redaction_manifest) as manifest(item)
    where manifest.item ->> 'id' = old.id::text
  ) then
    raise exception 'A queued dispute insight references this redaction'
      using errcode = '23503';
  end if;

  return old;
end;
$$;

revoke all on function private.guard_dispute_ai_redaction_mutation()
  from public;

create trigger guard_dispute_ai_redaction_mutation
before update or delete on public.dispute_ai_redactions
for each row execute function private.guard_dispute_ai_redaction_mutation();

create or replace function private.validate_dispute_insight_result()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  manifest jsonb;
  finding jsonb;
  evidence_id text;
begin
  select job.redaction_manifest
  into manifest
  from public.dispute_insight_jobs as job
  where job.id = new.job_id;

  if
    manifest is null
    or jsonb_typeof(manifest) <> 'array'
    or jsonb_array_length(manifest) = 0
    or not new.is_non_binding
  then
    raise exception 'Dispute insight result has no safe input manifest'
      using errcode = '23514';
  end if;

  for evidence_id in
    select jsonb_array_elements_text(new.evidence_references)
  loop
    if not exists (
      select 1
      from jsonb_array_elements(manifest) as item(value)
      where item.value ->> 'id' = evidence_id
    ) then
      raise exception 'Dispute insight cited evidence outside its manifest'
        using errcode = '23514';
    end if;
  end loop;

  for finding in
    select value
    from jsonb_array_elements(new.facts || new.uncertainties)
  loop
    if
      jsonb_typeof(finding) <> 'object'
      or jsonb_typeof(finding -> 'evidenceIds') <> 'array'
      or jsonb_array_length(finding -> 'evidenceIds') = 0
      or char_length(finding ->> 'statement') not between 1 and 4000
    then
      raise exception 'Dispute insight finding has an invalid shape'
        using errcode = '23514';
    end if;

    for evidence_id in
      select jsonb_array_elements_text(finding -> 'evidenceIds')
    loop
      if not exists (
        select 1
        from jsonb_array_elements(manifest) as item(value)
        where item.value ->> 'id' = evidence_id
      ) then
        raise exception 'Dispute insight finding cited unknown evidence'
          using errcode = '23514';
      end if;
    end loop;
  end loop;

  return new;
end;
$$;

revoke all on function private.validate_dispute_insight_result()
  from public;

create trigger validate_dispute_insight_result
before insert or update on public.dispute_insight_results
for each row execute function private.validate_dispute_insight_result();

comment on table public.dispute_ai_redactions is
  'Administrator-prepared text copies safe for the approved paid dispute insight worker. Originals are never loaded by that worker.';
comment on column public.dispute_ai_redactions.redacted_text is
  'Manually reviewed text with direct identifiers and unnecessary sensitive content removed before AI processing.';
comment on column public.dispute_insight_jobs.redaction_manifest is
  'Immutable-at-queue input manifest containing only redaction IDs and SHA-256 hashes.';
