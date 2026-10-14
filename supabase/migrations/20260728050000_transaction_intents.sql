-- Trusted transaction intents bind browser wallet requests to the exact
-- calldata, expected escrow event, and authenticated GIDAN user.

alter table public.disputes
alter column opened_chain_transaction_id drop not null;

alter table public.chain_transactions
add column intent_nonce uuid not null default gen_random_uuid(),
add column calldata text,
add column expected_event_name text,
add column expected_event_args jsonb check (
  expected_event_args is null
  or jsonb_typeof(expected_event_args) = 'object'
),
add column source_record_type text check (
  source_record_type is null
  or source_record_type in (
    'milestone_submission',
    'revision_request',
    'dispute'
  )
),
add column source_record_id uuid,
add column verification_snapshot_id uuid
  references public.wallet_verification_snapshots(id) on delete restrict,
add column write_intent jsonb check (
  write_intent is null or jsonb_typeof(write_intent) = 'object'
);

update public.chain_transactions
set
  status = 'cancelled',
  failure_reason = coalesce(
    failure_reason,
    'Superseded by replay-safe transaction intents'
  )
where status = 'wallet_confirming';

alter table public.chain_transactions
add constraint chain_transactions_intent_nonce_key unique (intent_nonce),
add constraint chain_transactions_calldata_check check (
  calldata is null
  or (
    calldata = lower(calldata)
    and calldata ~ '^0x([0-9a-f]{2})+$'
  )
),
add constraint chain_transactions_expected_event_check check (
  (
    status = 'wallet_confirming'
    and transaction_hash is null
    and calldata is not null
    and expected_event_name is not null
    and expected_event_args is not null
    and write_intent is not null
  )
  or status <> 'wallet_confirming'
),
add constraint chain_transactions_source_record_check check (
  num_nonnulls(source_record_type, source_record_id) in (0, 2)
);

create index chain_transactions_submitter_status_idx
  on public.chain_transactions (
    submitted_by_user_id,
    status,
    created_at desc
  );

comment on column public.chain_transactions.calldata is
  'Exact server-prepared calldata that the browser wallet must submit.';

comment on column public.chain_transactions.expected_event_args is
  'Minimum decoded event arguments required before product state changes.';
