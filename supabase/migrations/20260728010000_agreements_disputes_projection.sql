-- GIDAN common funded agreements, Open RFP applications, append-only
-- milestone/dispute evidence, wallet assurance snapshots, and rebuildable
-- GIWA event projection.

-- A user may link multiple wallets, but only one can be primary.
alter table public.wallets
drop constraint wallets_user_id_key;

alter table public.wallets
add column is_primary boolean not null default false,
add column siwe_chain_id bigint not null default 91342 check (
  siwe_chain_id = 91342
),
add column siwe_nonce_hash text check (
  siwe_nonce_hash is null
  or siwe_nonce_hash ~ '^[0-9a-f]{64}$'
),
add column last_verified_block bigint check (
  last_verified_block is null or last_verified_block >= 0
);

create unique index wallets_one_primary_per_user_idx
  on public.wallets (user_id)
  where is_primary;

create index wallets_user_created_at_idx
  on public.wallets (user_id, created_at desc);

with ranked_wallets as (
  select
    id,
    row_number() over (
      partition by user_id
      order by verified_at desc, created_at desc, id
    ) as wallet_rank
  from public.wallets
)
update public.wallets as wallet
set is_primary = true
from ranked_wallets
where
  ranked_wallets.id = wallet.id
  and ranked_wallets.wallet_rank = 1;

create table public.wallet_verification_snapshots (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references public.wallets(id) on delete cascade,
  chain_id bigint not null default 91342 check (chain_id = 91342),
  verifier_address text not null,
  attester_id text not null,
  attestation_uid text,
  assurance_label text not null check (
    assurance_label in (
      'testnet_faucet',
      'upbit_korea',
      'unverified'
    )
  ),
  is_verified boolean not null,
  observed_block_number bigint not null check (observed_block_number >= 0),
  observed_block_hash text,
  expires_at timestamptz,
  checked_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (
    verifier_address = lower(verifier_address)
    and verifier_address ~ '^0x[0-9a-f]{40}$'
  ),
  check (
    attester_id = lower(attester_id)
    and attester_id ~ '^0x[0-9a-f]{64}$'
  ),
  check (
    attestation_uid is null
    or (
      attestation_uid = lower(attestation_uid)
      and attestation_uid ~ '^0x[0-9a-f]{64}$'
    )
  ),
  check (
    observed_block_hash is null
    or (
      observed_block_hash = lower(observed_block_hash)
      and observed_block_hash ~ '^0x[0-9a-f]{64}$'
    )
  )
);

create index wallet_verification_snapshots_wallet_checked_idx
  on public.wallet_verification_snapshots (wallet_id, checked_at desc);

create table public.wallet_names (
  id uuid primary key default gen_random_uuid(),
  wallet_id uuid not null references public.wallets(id) on delete cascade,
  namespace text not null default 'up.id' check (namespace = 'up.id'),
  name text not null check (char_length(name) between 1 and 255),
  resolved_address text not null,
  resolved_block_number bigint check (
    resolved_block_number is null or resolved_block_number >= 0
  ),
  resolved_at timestamptz not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    resolved_address = lower(resolved_address)
    and resolved_address ~ '^0x[0-9a-f]{40}$'
  ),
  unique (wallet_id, namespace)
);

create trigger set_wallet_names_updated_at
before update on public.wallet_names
for each row execute function public.set_updated_at();

create table public.quest_applications (
  id uuid primary key default gen_random_uuid(),
  challenge_quest_id uuid not null
    references public.challenge_quests(id) on delete cascade,
  developer_id uuid not null references public.developers(id) on delete cascade,
  eligibility_snapshot_id uuid not null
    references public.developer_eligibility(id) on delete restrict,
  developer_wallet_id uuid not null
    references public.wallets(id) on delete restrict,
  proposal text not null check (char_length(proposal) between 20 and 10000),
  schedule text not null check (char_length(schedule) between 1 and 4000),
  status text not null default 'submitted' check (
    status in (
      'submitted',
      'withdrawn',
      'shortlisted',
      'selected',
      'rejected'
    )
  ),
  submitted_at timestamptz not null default now(),
  selected_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (challenge_quest_id, developer_id),
  check (
    (status = 'selected' and selected_at is not null)
    or status <> 'selected'
  )
);

create index quest_applications_quest_status_idx
  on public.quest_applications (
    challenge_quest_id,
    status,
    submitted_at
  );

create index quest_applications_developer_status_idx
  on public.quest_applications (developer_id, status, submitted_at desc);

create trigger set_quest_applications_updated_at
before update on public.quest_applications
for each row execute function public.set_updated_at();

create table public.agreements (
  id uuid primary key default gen_random_uuid(),
  source_type text not null check (
    source_type in ('direct_offer', 'open_rfp')
  ),
  private_offer_id uuid
    references public.private_offers(id) on delete restrict,
  challenge_quest_id uuid
    references public.challenge_quests(id) on delete restrict,
  selected_application_id uuid
    references public.quest_applications(id) on delete restrict,
  sponsor_id uuid not null references public.sponsors(id) on delete restrict,
  developer_id uuid references public.developers(id) on delete restrict,
  sponsor_wallet_id uuid not null references public.wallets(id) on delete restrict,
  developer_wallet_id uuid references public.wallets(id) on delete restrict,
  contract_id uuid references public.blockchain_contracts(id) on delete restrict,
  chain_id bigint not null default 91342 check (chain_id = 91342),
  contract_version text not null default 'GidanMilestoneEscrowV1',
  onchain_agreement_id text,
  listing_nonce uuid not null unique,
  canonical_listing jsonb not null check (
    jsonb_typeof(canonical_listing) = 'object'
  ),
  canonical_listing_json text not null,
  listing_terms_hash text not null,
  agreement_nonce uuid unique,
  canonical_agreement jsonb check (
    canonical_agreement is null
    or jsonb_typeof(canonical_agreement) = 'object'
  ),
  canonical_agreement_json text,
  agreement_terms_hash text,
  eligibility_policy_id uuid
    references public.eligibility_policies(id) on delete restrict,
  eligibility_snapshot_id uuid
    references public.developer_eligibility(id) on delete restrict,
  dojang_verifier_address text not null,
  dojang_attester_id text not null,
  dojang_assurance_label text not null check (
    dojang_assurance_label in ('testnet_faucet', 'upbit_korea')
  ),
  acceptance_verification_snapshot_id uuid
    references public.wallet_verification_snapshots(id) on delete restrict,
  selection_deadline_at timestamptz not null,
  acceptance_deadline_at timestamptz,
  state text not null default 'draft' check (
    state in (
      'draft',
      'funding_submitted',
      'funded_unassigned',
      'assigned',
      'active',
      'completed',
      'refundable',
      'refunded',
      'failed'
    )
  ),
  funded_at timestamptz,
  accepted_at timestamptz,
  completed_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (
      source_type = 'direct_offer'
      and private_offer_id is not null
      and challenge_quest_id is null
      and selected_application_id is null
    )
    or (
      source_type = 'open_rfp'
      and private_offer_id is null
      and challenge_quest_id is not null
    )
  ),
  check (
    selected_application_id is null
    or source_type = 'open_rfp'
  ),
  check (
    onchain_agreement_id is null
    or (
      onchain_agreement_id = lower(onchain_agreement_id)
      and onchain_agreement_id ~ '^0x[0-9a-f]{64}$'
    )
  ),
  check (
    listing_terms_hash = lower(listing_terms_hash)
    and listing_terms_hash ~ '^0x[0-9a-f]{64}$'
  ),
  check (
    agreement_terms_hash is null
    or (
      agreement_terms_hash = lower(agreement_terms_hash)
      and agreement_terms_hash ~ '^0x[0-9a-f]{64}$'
    )
  ),
  check (
    dojang_verifier_address = lower(dojang_verifier_address)
    and dojang_verifier_address ~ '^0x[0-9a-f]{40}$'
  ),
  check (
    dojang_attester_id = lower(dojang_attester_id)
    and dojang_attester_id ~ '^0x[0-9a-f]{64}$'
  ),
  check (
    num_nonnulls(
      agreement_nonce,
      canonical_agreement,
      canonical_agreement_json,
      agreement_terms_hash
    ) in (0, 4)
  ),
  check (
    (state in ('draft', 'funding_submitted') and funded_at is null)
    or state not in ('draft', 'funding_submitted')
  ),
  check (
    state in ('draft', 'funding_submitted')
    or funded_at is not null
  ),
  check (
    state <> 'active'
    or (
      developer_id is not null
      and developer_wallet_id is not null
      and agreement_terms_hash is not null
      and accepted_at is not null
    )
  ),
  check (
    acceptance_deadline_at is null
    or acceptance_deadline_at <= selection_deadline_at
  )
);

create unique index agreements_private_offer_unique_idx
  on public.agreements (private_offer_id)
  where private_offer_id is not null;

create unique index agreements_challenge_quest_unique_idx
  on public.agreements (challenge_quest_id)
  where challenge_quest_id is not null;

create unique index agreements_chain_identity_unique_idx
  on public.agreements (chain_id, contract_id, onchain_agreement_id)
  where onchain_agreement_id is not null;

create index agreements_sponsor_state_idx
  on public.agreements (sponsor_id, state, created_at desc);

create index agreements_developer_state_idx
  on public.agreements (developer_id, state, created_at desc);

create trigger set_agreements_updated_at
before update on public.agreements
for each row execute function public.set_updated_at();

create table public.agreement_milestones (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.agreements(id) on delete cascade,
  milestone_index smallint not null check (
    milestone_index between 0 and 4
  ),
  title text not null check (char_length(title) between 1 and 160),
  description text,
  amount_atomic numeric(78, 0) not null check (amount_atomic > 0),
  asset_type text not null default 'native' check (asset_type = 'native'),
  token_address text,
  token_decimals smallint not null default 18 check (token_decimals = 18),
  due_at timestamptz not null,
  grace_period_seconds integer not null check (
    grace_period_seconds between 0 and 2592000
  ),
  review_period_seconds integer not null check (
    review_period_seconds between 1 and 2592000
  ),
  acceptance_criteria_hash text not null,
  state text not null default 'pending' check (
    state in (
      'pending',
      'submitted',
      'revision_requested',
      'claimable',
      'disputed',
      'resolved'
    )
  ),
  submission_count integer not null default 0 check (submission_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (agreement_id, milestone_index),
  check (token_address is null),
  check (
    acceptance_criteria_hash = lower(acceptance_criteria_hash)
    and acceptance_criteria_hash ~ '^0x[0-9a-f]{64}$'
  )
);

create index agreement_milestones_agreement_state_idx
  on public.agreement_milestones (agreement_id, state, milestone_index);

create trigger set_agreement_milestones_updated_at
before update on public.agreement_milestones
for each row execute function public.set_updated_at();

-- Extend the transaction projection from legacy payment rows to every common
-- agreement action. Existing payment-linked rows remain valid.
alter table public.chain_transactions
alter column payment_id drop not null,
add column agreement_id uuid
  references public.agreements(id) on delete restrict,
add column agreement_milestone_id uuid
  references public.agreement_milestones(id) on delete restrict,
add column submitted_by_user_id uuid
  references public.users(id) on delete set null;

alter table public.chain_transactions
drop constraint chain_transactions_action_check;

alter table public.chain_transactions
add constraint chain_transactions_action_check check (
  action in (
    'fund_escrow',
    'assign_developer',
    'reject_assignment',
    'expire_assignment',
    'accept_agreement',
    'submit_milestone',
    'request_revision',
    'approve_milestone',
    'claim_review_timeout',
    'open_dispute',
    'resolve_dispute',
    'mark_refundable',
    'refund_payment',
    'withdraw_payment'
  )
);

alter table public.chain_transactions
add constraint chain_transactions_subject_check check (
  num_nonnulls(payment_id, agreement_id, agreement_milestone_id) >= 1
);

create index chain_transactions_agreement_created_at_idx
  on public.chain_transactions (agreement_id, created_at desc);

create index chain_transactions_milestone_created_at_idx
  on public.chain_transactions (agreement_milestone_id, created_at desc);

alter table public.chain_events
add column chain_id bigint,
add column transaction_hash text,
add column finality_status text not null default 'confirmed' check (
  finality_status in ('confirmed', 'safe', 'finalized', 'removed')
),
add column removed_at timestamptz;

update public.chain_events as event
set
  chain_id = transaction.chain_id,
  transaction_hash = transaction.transaction_hash
from public.chain_transactions as transaction
where transaction.id = event.chain_transaction_id;

alter table public.chain_events
alter column chain_id set not null,
alter column transaction_hash set not null;

alter table public.chain_events
add constraint chain_events_chain_id_check check (chain_id = 91342),
add constraint chain_events_transaction_hash_check check (
  transaction_hash = lower(transaction_hash)
  and transaction_hash ~ '^0x[0-9a-f]{64}$'
);

alter table public.chain_events
drop constraint chain_events_chain_transaction_id_log_index_key;

alter table public.chain_events
add constraint chain_events_chain_contract_tx_log_key unique (
  chain_id,
  contract_address,
  transaction_hash,
  log_index
);

create table public.chain_sync_cursors (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null unique
    references public.blockchain_contracts(id) on delete cascade,
  chain_id bigint not null default 91342 check (chain_id = 91342),
  next_block_number bigint not null check (next_block_number >= 0),
  last_safe_block_number bigint check (
    last_safe_block_number is null or last_safe_block_number >= 0
  ),
  last_finalized_block_number bigint check (
    last_finalized_block_number is null or last_finalized_block_number >= 0
  ),
  last_observed_block_hash text,
  status text not null default 'idle' check (
    status in ('idle', 'syncing', 'reconciling', 'failed')
  ),
  failure_reason text,
  updated_at timestamptz not null default now(),
  check (
    last_observed_block_hash is null
    or (
      last_observed_block_hash = lower(last_observed_block_hash)
      and last_observed_block_hash ~ '^0x[0-9a-f]{64}$'
    )
  )
);

create trigger set_chain_sync_cursors_updated_at
before update on public.chain_sync_cursors
for each row execute function public.set_updated_at();

create table public.milestone_submissions (
  id uuid primary key default gen_random_uuid(),
  agreement_milestone_id uuid not null
    references public.agreement_milestones(id) on delete cascade,
  developer_id uuid not null references public.developers(id) on delete restrict,
  submission_number integer not null check (submission_number > 0),
  repository_url text not null,
  commit_sha text not null check (
    commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'
  ),
  pull_request_url text,
  test_evidence text,
  documentation_url text,
  canonical_evidence jsonb not null check (
    jsonb_typeof(canonical_evidence) = 'object'
  ),
  evidence_hash text not null,
  chain_transaction_id uuid
    references public.chain_transactions(id) on delete restrict,
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (agreement_milestone_id, submission_number),
  check (
    repository_url ~ '^https://github\.com/'
  ),
  check (
    evidence_hash = lower(evidence_hash)
    and evidence_hash ~ '^0x[0-9a-f]{64}$'
  )
);

create table public.revision_requests (
  id uuid primary key default gen_random_uuid(),
  agreement_milestone_id uuid not null
    references public.agreement_milestones(id) on delete cascade,
  sponsor_id uuid not null references public.sponsors(id) on delete restrict,
  submission_id uuid
    references public.milestone_submissions(id) on delete restrict,
  reason text not null check (char_length(reason) between 1 and 10000),
  reason_hash text not null,
  chain_transaction_id uuid
    references public.chain_transactions(id) on delete restrict,
  requested_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (
    reason_hash = lower(reason_hash)
    and reason_hash ~ '^0x[0-9a-f]{64}$'
  )
);

create index revision_requests_milestone_requested_idx
  on public.revision_requests (
    agreement_milestone_id,
    requested_at desc
  );

create table public.disputes (
  id uuid primary key default gen_random_uuid(),
  agreement_milestone_id uuid not null unique
    references public.agreement_milestones(id) on delete restrict,
  opened_by_user_id uuid not null references public.users(id) on delete restrict,
  opener_role text not null check (opener_role in ('sponsor', 'developer')),
  reason_code smallint not null check (reason_code between 1 and 255),
  statement text not null check (char_length(statement) between 1 and 20000),
  evidence_hash text not null,
  opened_chain_transaction_id uuid not null
    references public.chain_transactions(id) on delete restrict,
  status text not null default 'open' check (
    status in ('open', 'under_review', 'resolved')
  ),
  ai_summary jsonb check (
    ai_summary is null or jsonb_typeof(ai_summary) = 'object'
  ),
  ai_provider text,
  ai_model text,
  ai_prompt_version text,
  resolution_document_hash text,
  developer_amount_atomic numeric(78, 0),
  sponsor_refund_atomic numeric(78, 0),
  resolved_chain_transaction_id uuid
    references public.chain_transactions(id) on delete restrict,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    evidence_hash = lower(evidence_hash)
    and evidence_hash ~ '^0x[0-9a-f]{64}$'
  ),
  check (
    resolution_document_hash is null
    or (
      resolution_document_hash = lower(resolution_document_hash)
      and resolution_document_hash ~ '^0x[0-9a-f]{64}$'
    )
  ),
  check (
    (status = 'resolved'
      and resolution_document_hash is not null
      and developer_amount_atomic is not null
      and sponsor_refund_atomic is not null
      and resolved_chain_transaction_id is not null
      and resolved_at is not null)
    or status <> 'resolved'
  ),
  check (
    developer_amount_atomic is null or developer_amount_atomic >= 0
  ),
  check (
    sponsor_refund_atomic is null or sponsor_refund_atomic >= 0
  )
);

create index disputes_status_opened_idx
  on public.disputes (status, opened_at);

create trigger set_disputes_updated_at
before update on public.disputes
for each row execute function public.set_updated_at();

create table public.dispute_evidence (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  submitted_by_user_id uuid not null
    references public.users(id) on delete restrict,
  evidence_type text not null check (
    evidence_type in (
      'statement',
      'github',
      'document',
      'timeline',
      'other'
    )
  ),
  title text not null check (char_length(title) between 1 and 200),
  source_url text,
  storage_path text,
  content_sha256 text check (
    content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'
  ),
  is_redacted_for_ai boolean not null default false,
  created_at timestamptz not null default now(),
  check (num_nonnulls(source_url, storage_path) >= 1)
);

create index dispute_evidence_dispute_created_idx
  on public.dispute_evidence (dispute_id, created_at);

create table public.case_actions (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  actor_user_id uuid references public.users(id) on delete set null,
  action_type text not null check (
    action_type in (
      'opened',
      'evidence_added',
      'comment_added',
      'ai_summary_requested',
      'ai_summary_completed',
      'admin_review_started',
      'resolution_proposed',
      'safe_transaction_submitted',
      'resolved'
    )
  ),
  body text,
  payload jsonb not null default '{}'::jsonb check (
    jsonb_typeof(payload) = 'object'
  ),
  created_at timestamptz not null default now()
);

create index case_actions_dispute_created_idx
  on public.case_actions (dispute_id, created_at, id);

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
) values (
  'dispute-evidence',
  'dispute-evidence',
  false,
  20971520,
  array[
    'application/pdf',
    'image/jpeg',
    'image/png',
    'text/plain'
  ]
) on conflict (id) do nothing;

create schema if not exists private;

create or replace function private.current_developer_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select developer.id
  from public.developers as developer
  where developer.user_id = (select auth.uid())
  limit 1;
$$;

create or replace function private.current_sponsor_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select sponsor.id
  from public.sponsors as sponsor
  where sponsor.user_id = (select auth.uid())
  limit 1;
$$;

create or replace function private.is_quest_sponsor(
  target_challenge_quest_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.challenge_quests as quest
    join public.challenges as challenge
      on challenge.id = quest.challenge_id
    join public.sponsors as sponsor
      on sponsor.id = challenge.sponsor_id
    where
      quest.id = target_challenge_quest_id
      and sponsor.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_challenge_sponsor(
  target_challenge_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.challenges as challenge
    join public.sponsors as sponsor
      on sponsor.id = challenge.sponsor_id
    where
      challenge.id = target_challenge_id
      and sponsor.user_id = (select auth.uid())
  );
$$;

create or replace function private.is_agreement_party(
  target_agreement_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.agreements as agreement
    left join public.sponsors as sponsor
      on sponsor.id = agreement.sponsor_id
    left join public.developers as developer
      on developer.id = agreement.developer_id
    where
      agreement.id = target_agreement_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  );
$$;

create or replace function private.is_agreement_milestone_party(
  target_agreement_milestone_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.agreement_milestones as milestone
    join public.agreements as agreement
      on agreement.id = milestone.agreement_id
    left join public.sponsors as sponsor
      on sponsor.id = agreement.sponsor_id
    left join public.developers as developer
      on developer.id = agreement.developer_id
    where
      milestone.id = target_agreement_milestone_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  );
$$;

create or replace function private.is_chain_transaction_party(
  target_chain_transaction_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.chain_transactions as transaction
    left join public.agreements as direct_agreement
      on direct_agreement.id = transaction.agreement_id
    left join public.agreement_milestones as milestone
      on milestone.id = transaction.agreement_milestone_id
    left join public.agreements as milestone_agreement
      on milestone_agreement.id = milestone.agreement_id
    left join public.sponsors as direct_sponsor
      on direct_sponsor.id = direct_agreement.sponsor_id
    left join public.developers as direct_developer
      on direct_developer.id = direct_agreement.developer_id
    left join public.sponsors as milestone_sponsor
      on milestone_sponsor.id = milestone_agreement.sponsor_id
    left join public.developers as milestone_developer
      on milestone_developer.id = milestone_agreement.developer_id
    where
      transaction.id = target_chain_transaction_id
      and (
        direct_sponsor.user_id = (select auth.uid())
        or direct_developer.user_id = (select auth.uid())
        or milestone_sponsor.user_id = (select auth.uid())
        or milestone_developer.user_id = (select auth.uid())
      )
  );
$$;

create or replace function private.is_dispute_party(
  target_dispute_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.disputes as dispute
    join public.agreement_milestones as milestone
      on milestone.id = dispute.agreement_milestone_id
    join public.agreements as agreement
      on agreement.id = milestone.agreement_id
    left join public.sponsors as sponsor
      on sponsor.id = agreement.sponsor_id
    left join public.developers as developer
      on developer.id = agreement.developer_id
    where
      dispute.id = target_dispute_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  );
$$;

create or replace function private.is_private_offer_party(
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
    left join public.sponsors as sponsor
      on sponsor.id = offer.sponsor_id
    left join public.developers as developer
      on developer.id = offer.developer_id
    where
      offer.id = target_private_offer_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  );
$$;

create or replace function private.is_payment_party(
  target_payment_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.payments as payment
    left join public.sponsors as sponsor
      on sponsor.id = payment.sponsor_id
    left join public.developers as developer
      on developer.id = payment.developer_id
    where
      payment.id = target_payment_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  );
$$;

create or replace function private.is_chain_payment_party(
  target_chain_transaction_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.chain_transactions as transaction
    join public.payments as payment
      on payment.id = transaction.payment_id
    left join public.sponsors as sponsor
      on sponsor.id = payment.sponsor_id
    left join public.developers as developer
      on developer.id = payment.developer_id
    where
      transaction.id = target_chain_transaction_id
      and (
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
      )
  );
$$;

revoke all on function private.current_developer_id() from public;
revoke all on function private.current_sponsor_id() from public;
revoke all on function private.is_quest_sponsor(uuid) from public;
revoke all on function private.is_challenge_sponsor(uuid) from public;
revoke all on function private.is_agreement_party(uuid) from public;
revoke all on function private.is_agreement_milestone_party(uuid) from public;
revoke all on function private.is_chain_transaction_party(uuid) from public;
revoke all on function private.is_dispute_party(uuid) from public;
revoke all on function private.is_private_offer_party(uuid) from public;
revoke all on function private.is_payment_party(uuid) from public;
revoke all on function private.is_chain_payment_party(uuid) from public;

grant usage on schema private to authenticated;
grant execute on function private.current_developer_id()
  to authenticated;
grant execute on function private.current_sponsor_id()
  to authenticated;
grant execute on function private.is_quest_sponsor(uuid)
  to authenticated;
grant execute on function private.is_challenge_sponsor(uuid)
  to authenticated;
grant execute on function private.is_agreement_party(uuid)
  to authenticated;
grant execute on function private.is_agreement_milestone_party(uuid)
  to authenticated;
grant execute on function private.is_chain_transaction_party(uuid)
  to authenticated;
grant execute on function private.is_dispute_party(uuid)
  to authenticated;
grant execute on function private.is_private_offer_party(uuid)
  to authenticated;
grant execute on function private.is_payment_party(uuid)
  to authenticated;
grant execute on function private.is_chain_payment_party(uuid)
  to authenticated;

drop policy if exists "Offer parties can read private offers"
  on public.private_offers;
create policy "Offer parties can read private offers"
on public.private_offers
for select
to authenticated
using (private.is_private_offer_party(id));

drop policy if exists "Offer parties can read milestones"
  on public.private_offer_milestones;
create policy "Offer parties can read milestones"
on public.private_offer_milestones
for select
to authenticated
using (private.is_private_offer_party(private_offer_id));

drop policy if exists "Offer parties can read responses"
  on public.private_offer_responses;
create policy "Offer parties can read responses"
on public.private_offer_responses
for select
to authenticated
using (private.is_private_offer_party(private_offer_id));

drop policy if exists "Payment parties can read settlements"
  on public.payments;
create policy "Payment parties can read settlements"
on public.payments
for select
to authenticated
using (private.is_payment_party(id));

drop policy if exists "Payment parties can read chain transactions"
  on public.chain_transactions;
create policy "Payment parties can read chain transactions"
on public.chain_transactions
for select
to authenticated
using (
  payment_id is not null
  and private.is_payment_party(payment_id)
);

drop policy if exists "Payment parties can read chain events"
  on public.chain_events;
create policy "Payment parties can read chain events"
on public.chain_events
for select
to authenticated
using (private.is_chain_payment_party(chain_transaction_id));

drop policy if exists "Developers can read own eligibility"
  on public.developer_eligibility;
create policy "Developers can read own eligibility"
on public.developer_eligibility
for select
to authenticated
using (developer_id = private.current_developer_id());

drop policy if exists "Developers can submit pending eligibility"
  on public.developer_eligibility;
create policy "Developers can submit pending eligibility"
on public.developer_eligibility
for insert
to authenticated
with check (
  status = 'pending'
  and verified_at is null
  and reviewed_by is null
  and developer_id = private.current_developer_id()
);

alter table public.wallet_verification_snapshots enable row level security;
alter table public.wallet_names enable row level security;
alter table public.quest_applications enable row level security;
alter table public.agreements enable row level security;
alter table public.agreement_milestones enable row level security;
alter table public.chain_sync_cursors enable row level security;
alter table public.milestone_submissions enable row level security;
alter table public.revision_requests enable row level security;
alter table public.disputes enable row level security;
alter table public.dispute_evidence enable row level security;
alter table public.case_actions enable row level security;

revoke all on table public.wallet_verification_snapshots from anon, authenticated;
revoke all on table public.wallet_names from anon, authenticated;
revoke all on table public.quest_applications from anon, authenticated;
revoke all on table public.agreements from anon, authenticated;
revoke all on table public.agreement_milestones from anon, authenticated;
revoke all on table public.chain_sync_cursors from anon, authenticated;
revoke all on table public.milestone_submissions from anon, authenticated;
revoke all on table public.revision_requests from anon, authenticated;
revoke all on table public.disputes from anon, authenticated;
revoke all on table public.dispute_evidence from anon, authenticated;
revoke all on table public.case_actions from anon, authenticated;

grant select on table public.wallet_verification_snapshots to authenticated;
grant select on table public.wallet_names to authenticated;

grant select, insert on table public.quest_applications to authenticated;
grant update (status) on table public.quest_applications to authenticated;

grant select on table public.agreements to authenticated;
grant select on table public.agreement_milestones to authenticated;
grant select on table public.milestone_submissions to authenticated;
grant insert (
  agreement_milestone_id,
  developer_id,
  submission_number,
  repository_url,
  commit_sha,
  pull_request_url,
  test_evidence,
  documentation_url,
  canonical_evidence,
  evidence_hash,
  chain_transaction_id
) on table public.milestone_submissions to authenticated;

grant select on table public.revision_requests to authenticated;
grant select on table public.disputes to authenticated;
grant insert (
  agreement_milestone_id,
  opened_by_user_id,
  opener_role,
  reason_code,
  statement,
  evidence_hash,
  opened_chain_transaction_id
) on table public.disputes to authenticated;

grant select on table public.dispute_evidence to authenticated;
grant insert (
  dispute_id,
  submitted_by_user_id,
  evidence_type,
  title,
  source_url,
  storage_path,
  content_sha256,
  is_redacted_for_ai
) on table public.dispute_evidence to authenticated;

grant select on table public.case_actions to authenticated;

create policy "Users read own wallet verification snapshots"
on public.wallet_verification_snapshots
for select
to authenticated
using (
  wallet_id in (
    select wallet.id
    from public.wallets as wallet
    where wallet.user_id = (select auth.uid())
  )
);

create policy "Users read own wallet names"
on public.wallet_names
for select
to authenticated
using (
  wallet_id in (
    select wallet.id
    from public.wallets as wallet
    where wallet.user_id = (select auth.uid())
  )
);

create policy "Developers read own quest applications"
on public.quest_applications
for select
to authenticated
using (developer_id = private.current_developer_id());

create policy "Quest sponsors read their applicants"
on public.quest_applications
for select
to authenticated
using (private.is_quest_sponsor(challenge_quest_id));

create policy "Eligible developers submit own quest applications"
on public.quest_applications
for insert
to authenticated
with check (
  status = 'submitted'
  and selected_at is null
  and developer_id = private.current_developer_id()
  and developer_wallet_id in (
    select wallet.id
    from public.wallets as wallet
    where
      wallet.user_id = (select auth.uid())
      and wallet.verified_at is not null
  )
  and eligibility_snapshot_id in (
    select eligibility.id
    from public.developer_eligibility as eligibility
    where
      eligibility.developer_id = private.current_developer_id()
      and eligibility.status = 'verified'
      and eligibility.eligible_until > now()
  )
);

create policy "Developers withdraw own submitted applications"
on public.quest_applications
for update
to authenticated
using (
  status = 'submitted'
  and developer_id = private.current_developer_id()
)
with check (
  status = 'withdrawn'
  and developer_id = private.current_developer_id()
);

create policy "Agreement parties read agreements"
on public.agreements
for select
to authenticated
using (private.is_agreement_party(id));

create policy "Agreement parties read milestones"
on public.agreement_milestones
for select
to authenticated
using (private.is_agreement_party(agreement_id));

create policy "Agreement parties read chain transactions"
on public.chain_transactions
for select
to authenticated
using (
  (
    agreement_id is not null
    and private.is_agreement_party(agreement_id)
  )
  or (
    agreement_milestone_id is not null
    and private.is_agreement_milestone_party(agreement_milestone_id)
  )
);

create policy "Agreement parties read chain events"
on public.chain_events
for select
to authenticated
using (private.is_chain_transaction_party(chain_transaction_id));

create policy "Agreement parties read milestone submissions"
on public.milestone_submissions
for select
to authenticated
using (private.is_agreement_milestone_party(agreement_milestone_id));

create policy "Developers append own milestone submissions"
on public.milestone_submissions
for insert
to authenticated
with check (
  developer_id = private.current_developer_id()
  and agreement_milestone_id in (
    select milestone.id
    from public.agreement_milestones as milestone
    join public.agreements as agreement
      on agreement.id = milestone.agreement_id
    where
      agreement.developer_id = private.current_developer_id()
      and agreement.state = 'active'
      and milestone.state in ('pending', 'revision_requested')
  )
);

create policy "Agreement parties read revision requests"
on public.revision_requests
for select
to authenticated
using (private.is_agreement_milestone_party(agreement_milestone_id));

create policy "Agreement parties read disputes"
on public.disputes
for select
to authenticated
using (private.is_agreement_milestone_party(agreement_milestone_id));

create policy "Agreement parties open their own disputes"
on public.disputes
for insert
to authenticated
with check (
  opened_by_user_id = (select auth.uid())
  and private.is_agreement_milestone_party(agreement_milestone_id)
  and (
    (
      opener_role = 'sponsor'
      and private.current_sponsor_id() is not null
    )
    or (
      opener_role = 'developer'
      and private.current_developer_id() is not null
    )
  )
);

create policy "Agreement parties read dispute evidence"
on public.dispute_evidence
for select
to authenticated
using (private.is_dispute_party(dispute_id));

create policy "Agreement parties append own dispute evidence"
on public.dispute_evidence
for insert
to authenticated
with check (
  submitted_by_user_id = (select auth.uid())
  and private.is_dispute_party(dispute_id)
);

create policy "Agreement parties read case timeline"
on public.case_actions
for select
to authenticated
using (private.is_dispute_party(dispute_id));

create policy "Users upload dispute evidence under own folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'dispute-evidence'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "Dispute parties read registered evidence"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'dispute-evidence'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or name in (
      select evidence.storage_path
      from public.dispute_evidence as evidence
      join public.disputes as dispute
        on dispute.id = evidence.dispute_id
      join public.agreement_milestones as milestone
        on milestone.id = dispute.agreement_milestone_id
      join public.agreements as agreement
        on agreement.id = milestone.agreement_id
      left join public.sponsors as sponsor
        on sponsor.id = agreement.sponsor_id
      left join public.developers as developer
        on developer.id = agreement.developer_id
      where
        sponsor.user_id = (select auth.uid())
        or developer.user_id = (select auth.uid())
    )
  )
);

-- Replace the original demo-wide public challenge policies with funded-only
-- policies. The SECURITY DEFINER helper exposes one boolean and no private
-- agreement data.
create or replace function public.is_funded_public_challenge(
  requested_challenge_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.agreements as agreement
    join public.challenge_quests as quest
      on quest.id = agreement.challenge_quest_id
    where
      quest.challenge_id = requested_challenge_id
      and agreement.source_type = 'open_rfp'
      and agreement.funded_at is not null
      and agreement.state in (
        'funded_unassigned',
        'assigned',
        'active',
        'completed'
      )
  );
$$;

revoke all on function public.is_funded_public_challenge(uuid) from public;
grant execute on function public.is_funded_public_challenge(uuid)
  to anon, authenticated;

drop policy "Public can read challenges" on public.challenges;
drop policy "Public can read challenge images" on public.challenge_images;
drop policy "Public can read challenge links" on public.challenge_links;
drop policy "Public can read challenge quests" on public.challenge_quests;
drop policy "Public can read challenge milestones"
  on public.challenge_milestones;

create policy "Public reads funded Open RFP challenges"
on public.challenges
for select
to anon, authenticated
using (public.is_funded_public_challenge(id));

create policy "Public reads funded Open RFP images"
on public.challenge_images
for select
to anon, authenticated
using (public.is_funded_public_challenge(challenge_id));

create policy "Public reads funded Open RFP links"
on public.challenge_links
for select
to anon, authenticated
using (public.is_funded_public_challenge(challenge_id));

create policy "Public reads funded Open RFP quests"
on public.challenge_quests
for select
to anon, authenticated
using (public.is_funded_public_challenge(challenge_id));

create policy "Public reads funded Open RFP milestones"
on public.challenge_milestones
for select
to anon, authenticated
using (
  challenge_quest_id in (
    select quest.id
    from public.challenge_quests as quest
    where public.is_funded_public_challenge(quest.challenge_id)
  )
);

create policy "Sponsors read own challenges"
on public.challenges
for select
to authenticated
using (sponsor_id = private.current_sponsor_id());

create policy "Sponsors read own challenge images"
on public.challenge_images
for select
to authenticated
using (private.is_challenge_sponsor(challenge_id));

create policy "Sponsors read own challenge links"
on public.challenge_links
for select
to authenticated
using (private.is_challenge_sponsor(challenge_id));

create policy "Sponsors read own challenge quests"
on public.challenge_quests
for select
to authenticated
using (private.is_challenge_sponsor(challenge_id));

create policy "Sponsors read own challenge milestones"
on public.challenge_milestones
for select
to authenticated
using (private.is_quest_sponsor(challenge_quest_id));

comment on table public.quest_applications is
  'Private Open RFP applications visible only to the applicant and owning sponsor.';

comment on table public.agreements is
  'Common direct-offer/Open-RFP projection bound to canonical documents and GIWA.';

comment on table public.milestone_submissions is
  'Append-only milestone evidence versions; earlier submissions are never overwritten.';

comment on table public.disputes is
  'Private human-arbitrated milestone dispute with non-authoritative AI metadata.';

comment on table public.chain_sync_cursors is
  'Trusted indexer cursor used to rebuild projections after a reorg or testnet reset.';
