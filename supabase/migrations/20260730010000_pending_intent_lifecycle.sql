-- Keep pre-signature selections and evidence explicitly provisional. Product
-- state becomes authoritative only after the expected GIWA event is confirmed.

alter table public.chain_transactions
add column assignment_payload jsonb check (
  assignment_payload is null
  or jsonb_typeof(assignment_payload) = 'object'
);

with ranked_assignment_intents as (
  select
    id,
    row_number() over (
      partition by agreement_id
      order by created_at desc, id desc
    ) as intent_rank
  from public.chain_transactions
  where
    action = 'assign_developer'
    and status = 'wallet_confirming'
)
update public.chain_transactions as transaction
set
  status = 'cancelled',
  failure_reason = coalesce(
    transaction.failure_reason,
    'Superseded while enforcing one pending assignment intent'
  )
from ranked_assignment_intents as ranked
where
  transaction.id = ranked.id
  and ranked.intent_rank > 1;

create unique index chain_transactions_one_wallet_assignment_intent_idx
on public.chain_transactions (agreement_id)
where
  action = 'assign_developer'
  and status = 'wallet_confirming';

alter table public.milestone_submissions
add column intent_status text not null default 'draft' check (
  intent_status in ('draft', 'prepared', 'submitted', 'confirmed', 'cancelled')
);

alter table public.revision_requests
add column intent_status text not null default 'draft' check (
  intent_status in ('draft', 'prepared', 'submitted', 'confirmed', 'cancelled')
);

alter table public.disputes
add column intent_status text not null default 'draft' check (
  intent_status in ('draft', 'prepared', 'submitted', 'confirmed', 'cancelled')
);

update public.milestone_submissions as submission
set intent_status = case
  when transaction.status in ('confirmed', 'safe', 'finalized') then 'confirmed'
  when transaction.status in ('submitted', 'preconfirmed') then 'submitted'
  when transaction.status = 'wallet_confirming' then 'prepared'
  else 'cancelled'
end
from public.chain_transactions as transaction
where transaction.id = submission.chain_transaction_id;

update public.revision_requests as revision
set intent_status = case
  when transaction.status in ('confirmed', 'safe', 'finalized') then 'confirmed'
  when transaction.status in ('submitted', 'preconfirmed') then 'submitted'
  when transaction.status = 'wallet_confirming' then 'prepared'
  else 'cancelled'
end
from public.chain_transactions as transaction
where transaction.id = revision.chain_transaction_id;

update public.disputes as dispute
set intent_status = case
  when transaction.status in ('confirmed', 'safe', 'finalized') then 'confirmed'
  when transaction.status in ('submitted', 'preconfirmed') then 'submitted'
  when transaction.status = 'wallet_confirming' then 'prepared'
  else 'cancelled'
end
from public.chain_transactions as transaction
where transaction.id = dispute.opened_chain_transaction_id;

update public.milestone_submissions
set intent_status = 'cancelled'
where chain_transaction_id is null;

update public.revision_requests
set intent_status = 'cancelled'
where chain_transaction_id is null;

update public.disputes
set intent_status = 'cancelled'
where opened_chain_transaction_id is null;

create index milestone_submissions_milestone_intent_idx
on public.milestone_submissions (
  agreement_milestone_id,
  intent_status,
  submission_number desc
);

create index revision_requests_milestone_intent_idx
on public.revision_requests (
  agreement_milestone_id,
  intent_status,
  requested_at desc
);

comment on column public.chain_transactions.assignment_payload is
  'Canonical Open RFP selection values retained until DeveloperAssigned is confirmed.';

comment on column public.milestone_submissions.intent_status is
  'Wallet intent lifecycle. This is not the authoritative milestone state.';

comment on column public.revision_requests.intent_status is
  'Wallet intent lifecycle. This is not the authoritative milestone state.';

comment on column public.disputes.intent_status is
  'Wallet intent lifecycle. This is not the authoritative dispute state.';
