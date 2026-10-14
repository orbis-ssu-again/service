-- Append-only administrator review history for private university evidence.

create unique index developer_eligibility_one_pending_idx
  on public.developer_eligibility (developer_id)
  where status = 'pending';

create table public.eligibility_review_actions (
  id uuid primary key default gen_random_uuid(),
  eligibility_id uuid not null
    references public.developer_eligibility(id) on delete cascade,
  reviewed_by uuid not null references public.users(id) on delete restrict,
  decision text not null check (decision in ('verified', 'rejected')),
  policy_id uuid not null
    references public.eligibility_policies(id) on delete restrict,
  note text check (note is null or char_length(note) <= 4000),
  created_at timestamptz not null default now()
);

create index eligibility_review_actions_eligibility_created_idx
  on public.eligibility_review_actions (
    eligibility_id,
    created_at desc
  );

alter table public.eligibility_review_actions enable row level security;
revoke all on table public.eligibility_review_actions
  from anon, authenticated;

create or replace function public.review_developer_eligibility(
  requested_admin_user_id uuid,
  requested_eligibility_id uuid,
  requested_decision text,
  requested_note text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_eligibility public.developer_eligibility%rowtype;
  target_policy public.eligibility_policies%rowtype;
  eligibility_until_value timestamptz;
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

  select eligibility.*
  into target_eligibility
  from public.developer_eligibility as eligibility
  where
    eligibility.id = requested_eligibility_id
    and eligibility.status = 'pending'
  for update;
  if not found then return false; end if;

  select policy.*
  into target_policy
  from public.eligibility_policies as policy
  where
    policy.id = target_eligibility.policy_id
    and policy.is_active;
  if not found then return false; end if;

  if requested_decision = 'verified' then
    eligibility_until_value = case
      when target_eligibility.eligibility_kind = 'recent_graduate'
        then (
          target_eligibility.graduation_date::timestamptz
          + make_interval(days => target_policy.graduate_window_days)
        )
      else now() + interval '365 days'
    end;

    if eligibility_until_value <= now() then
      return false;
    end if;
  end if;

  update public.developer_eligibility
  set
    status = requested_decision,
    verified_at = case
      when requested_decision = 'verified' then now()
      else null
    end,
    eligible_until = case
      when requested_decision = 'verified'
        then eligibility_until_value
      else null
    end,
    reviewed_by = requested_admin_user_id,
    review_note = nullif(requested_note, '')
  where id = requested_eligibility_id;

  insert into public.eligibility_review_actions (
    eligibility_id,
    reviewed_by,
    decision,
    policy_id,
    note
  ) values (
    requested_eligibility_id,
    requested_admin_user_id,
    requested_decision,
    target_policy.id,
    nullif(requested_note, '')
  );

  return true;
end;
$$;

revoke all on function public.review_developer_eligibility(
  uuid,
  uuid,
  text,
  text
) from public, anon, authenticated;
grant execute on function public.review_developer_eligibility(
  uuid,
  uuid,
  text,
  text
) to service_role;

comment on table public.eligibility_review_actions is
  'Append-only administrator decisions for private university evidence.';
