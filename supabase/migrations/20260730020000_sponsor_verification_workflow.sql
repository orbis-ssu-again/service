-- Private sponsor verification requests and append-only administrator review.

alter table public.sponsors
add column official_domain text check (
  official_domain is null
  or (
    official_domain = lower(official_domain)
    and official_domain ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
  )
);

create table public.sponsor_verification_requests (
  id uuid primary key default gen_random_uuid(),
  sponsor_id uuid not null references public.sponsors(id) on delete cascade,
  company_name_snapshot text not null,
  contact_email_snapshot text not null,
  official_domain text not null,
  representative_name text not null check (
    char_length(representative_name) between 1 and 120
  ),
  evidence_note text not null check (
    char_length(evidence_note) between 10 and 4000
  ),
  status text not null default 'pending' check (
    status in ('pending', 'verified', 'rejected', 'superseded')
  ),
  reviewed_by uuid references public.users(id) on delete restrict,
  review_note text check (
    review_note is null or char_length(review_note) <= 4000
  ),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    official_domain = lower(official_domain)
    and official_domain ~ '^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$'
  ),
  check (
    (
      status in ('verified', 'rejected')
      and reviewed_by is not null
      and reviewed_at is not null
    )
    or status in ('pending', 'superseded')
  )
);

create unique index sponsor_verification_one_pending_idx
on public.sponsor_verification_requests (sponsor_id)
where status = 'pending';

create index sponsor_verification_status_submitted_idx
on public.sponsor_verification_requests (status, submitted_at);

create table public.sponsor_verification_actions (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null
    references public.sponsor_verification_requests(id) on delete cascade,
  reviewed_by uuid not null references public.users(id) on delete restrict,
  decision text not null check (decision in ('verified', 'rejected')),
  note text check (note is null or char_length(note) <= 4000),
  created_at timestamptz not null default now()
);

create index sponsor_verification_actions_request_created_idx
on public.sponsor_verification_actions (request_id, created_at desc);

alter table public.sponsor_verification_requests enable row level security;
alter table public.sponsor_verification_actions enable row level security;
revoke all on table public.sponsor_verification_requests
  from anon, authenticated;
revoke all on table public.sponsor_verification_actions
  from anon, authenticated;

create or replace function public.review_sponsor_verification(
  requested_admin_user_id uuid,
  requested_request_id uuid,
  requested_decision text,
  requested_note text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_request public.sponsor_verification_requests%rowtype;
  target_sponsor public.sponsors%rowtype;
begin
  if not exists (
    select 1
    from public.users as administrator
    where
      administrator.id = requested_admin_user_id
      and administrator.role = 'admin'
  ) then
    return false;
  end if;

  if
    requested_decision not in ('verified', 'rejected')
    or char_length(coalesce(requested_note, '')) > 4000
  then
    return false;
  end if;

  select request.*
  into target_request
  from public.sponsor_verification_requests as request
  where
    request.id = requested_request_id
    and request.status = 'pending'
  for update;
  if not found then return false; end if;

  select sponsor.*
  into target_sponsor
  from public.sponsors as sponsor
  where sponsor.id = target_request.sponsor_id
  for update;
  if not found then return false; end if;

  if
    target_sponsor.company_name is distinct from
      target_request.company_name_snapshot
    or target_sponsor.contact_email is distinct from
      target_request.contact_email_snapshot
  then
    update public.sponsor_verification_requests
    set status = 'superseded'
    where id = target_request.id;
    return false;
  end if;

  update public.sponsor_verification_requests
  set
    status = requested_decision,
    reviewed_by = requested_admin_user_id,
    review_note = nullif(requested_note, ''),
    reviewed_at = now()
  where id = target_request.id;

  update public.sponsors
  set
    is_verified = requested_decision = 'verified',
    official_domain = case
      when requested_decision = 'verified'
        then target_request.official_domain
      else official_domain
    end
  where id = target_request.sponsor_id;

  insert into public.sponsor_verification_actions (
    request_id,
    reviewed_by,
    decision,
    note
  ) values (
    target_request.id,
    requested_admin_user_id,
    requested_decision,
    nullif(requested_note, '')
  );

  return true;
end;
$$;

revoke all on function public.review_sponsor_verification(
  uuid,
  uuid,
  text,
  text
) from public, anon, authenticated;
grant execute on function public.review_sponsor_verification(
  uuid,
  uuid,
  text,
  text
) to service_role;

comment on table public.sponsor_verification_requests is
  'Private sponsor identity and wallet-control review requests.';

comment on table public.sponsor_verification_actions is
  'Append-only administrator decisions for sponsor verification.';
