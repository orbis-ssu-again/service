-- GIDAN wallet identity and GIWA Sepolia transaction projection.
-- Smart contracts remain authoritative for escrow execution. These tables
-- retain the off-chain projection required by the web app and indexer.

create table public.wallets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.users(id) on delete cascade,
  address text not null,
  chain_namespace text not null default 'eip155' check (
    chain_namespace = 'eip155'
  ),
  verified_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    address = lower(address)
    and address ~ '^0x[0-9a-f]{40}$'
  ),
  unique (chain_namespace, address)
);

create table public.blockchain_contracts (
  id uuid primary key default gen_random_uuid(),
  chain_id bigint not null default 91342 check (chain_id = 91342),
  name text not null check (char_length(name) between 1 and 80),
  version text not null check (char_length(version) between 1 and 40),
  address text not null,
  source_commit_sha text check (
    source_commit_sha is null
    or source_commit_sha ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'
  ),
  deployed_block_number bigint check (
    deployed_block_number is null or deployed_block_number >= 0
  ),
  explorer_url text,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    address = lower(address)
    and address ~ '^0x[0-9a-f]{40}$'
  ),
  unique (chain_id, address),
  unique (chain_id, name, version)
);

create table public.chain_transactions (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references public.payments(id) on delete restrict,
  contract_id uuid references public.blockchain_contracts(id) on delete restrict,
  chain_id bigint not null default 91342 check (chain_id = 91342),
  action text not null check (
    action in (
      'fund_escrow',
      'approve_milestone',
      'release_payment',
      'refund_payment'
    )
  ),
  from_address text not null,
  to_address text not null,
  asset_type text not null check (asset_type in ('native', 'erc20')),
  token_address text,
  amount_atomic numeric(78, 0) not null check (amount_atomic > 0),
  token_decimals smallint not null check (
    token_decimals between 0 and 255
  ),
  transaction_hash text,
  replacement_for_id uuid
    references public.chain_transactions(id) on delete set null,
  status text not null default 'wallet_confirming' check (
    status in (
      'wallet_confirming',
      'submitted',
      'preconfirmed',
      'confirmed',
      'safe',
      'finalized',
      'failed',
      'replaced',
      'cancelled'
    )
  ),
  block_number bigint check (block_number is null or block_number >= 0),
  block_hash text check (
    block_hash is null
    or (
      block_hash = lower(block_hash)
      and block_hash ~ '^0x[0-9a-f]{64}$'
    )
  ),
  failure_reason text,
  wallet_requested_at timestamptz not null default now(),
  submitted_at timestamptz,
  preconfirmed_at timestamptz,
  confirmed_at timestamptz,
  safe_at timestamptz,
  finalized_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    from_address = lower(from_address)
    and from_address ~ '^0x[0-9a-f]{40}$'
  ),
  check (
    to_address = lower(to_address)
    and to_address ~ '^0x[0-9a-f]{40}$'
  ),
  check (
    transaction_hash is null
    or (
      transaction_hash = lower(transaction_hash)
      and transaction_hash ~ '^0x[0-9a-f]{64}$'
    )
  ),
  check (
    (asset_type = 'native' and token_address is null)
    or (
      asset_type = 'erc20'
      and token_address = lower(token_address)
      and token_address ~ '^0x[0-9a-f]{40}$'
    )
  ),
  check (replacement_for_id is null or replacement_for_id <> id),
  check (
    status in ('wallet_confirming', 'cancelled')
    or transaction_hash is not null
  ),
  unique (chain_id, transaction_hash)
);

create table public.chain_events (
  id uuid primary key default gen_random_uuid(),
  chain_transaction_id uuid not null
    references public.chain_transactions(id) on delete cascade,
  contract_address text not null,
  event_name text not null check (char_length(event_name) between 1 and 120),
  log_index integer not null check (log_index >= 0),
  block_number bigint not null check (block_number >= 0),
  block_hash text not null,
  decoded_payload jsonb not null default '{}'::jsonb check (
    jsonb_typeof(decoded_payload) = 'object'
  ),
  observed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (
    contract_address = lower(contract_address)
    and contract_address ~ '^0x[0-9a-f]{40}$'
  ),
  check (
    block_hash = lower(block_hash)
    and block_hash ~ '^0x[0-9a-f]{64}$'
  ),
  unique (chain_transaction_id, log_index)
);

create index blockchain_contracts_active_idx
  on public.blockchain_contracts (chain_id, is_active, name);

create index chain_transactions_payment_created_at_idx
  on public.chain_transactions (payment_id, created_at desc);

create index chain_transactions_status_submitted_at_idx
  on public.chain_transactions (status, submitted_at)
  where status in ('submitted', 'preconfirmed', 'confirmed', 'safe');

create index chain_events_block_number_idx
  on public.chain_events (block_number, log_index);

create trigger set_wallets_updated_at
before update on public.wallets
for each row execute function public.set_updated_at();

create trigger set_blockchain_contracts_updated_at
before update on public.blockchain_contracts
for each row execute function public.set_updated_at();

create trigger set_chain_transactions_updated_at
before update on public.chain_transactions
for each row execute function public.set_updated_at();

alter table public.wallets enable row level security;
alter table public.blockchain_contracts enable row level security;
alter table public.chain_transactions enable row level security;
alter table public.chain_events enable row level security;

revoke all on table public.wallets from anon, authenticated;
revoke all on table public.blockchain_contracts from anon, authenticated;
revoke all on table public.chain_transactions from anon, authenticated;
revoke all on table public.chain_events from anon, authenticated;

grant select on table public.wallets to authenticated;

grant select (
  id,
  chain_id,
  name,
  version,
  address,
  source_commit_sha,
  deployed_block_number,
  explorer_url,
  is_active,
  created_at,
  updated_at
) on table public.blockchain_contracts to anon, authenticated;

grant select on table public.chain_transactions to authenticated;
grant select on table public.chain_events to authenticated;

create policy "Users can read own verified wallet"
on public.wallets
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "Public can read active GIWA contracts"
on public.blockchain_contracts
for select
to anon, authenticated
using (is_active);

create policy "Payment parties can read chain transactions"
on public.chain_transactions
for select
to authenticated
using (
  payment_id in (
    select payment.id
    from public.payments as payment
    where payment.sponsor_id in (
      select sponsor.id
      from public.sponsors as sponsor
      where sponsor.user_id = (select auth.uid())
    )
    or payment.developer_id in (
      select developer.id
      from public.developers as developer
      where developer.user_id = (select auth.uid())
    )
  )
);

create policy "Payment parties can read chain events"
on public.chain_events
for select
to authenticated
using (
  chain_transaction_id in (
    select chain_tx.id
    from public.chain_transactions as chain_tx
    join public.payments as payment
      on payment.id = chain_tx.payment_id
    where payment.sponsor_id in (
      select sponsor.id
      from public.sponsors as sponsor
      where sponsor.user_id = (select auth.uid())
    )
    or payment.developer_id in (
      select developer.id
      from public.developers as developer
      where developer.user_id = (select auth.uid())
    )
  )
);

comment on table public.wallets is
  'Verified EVM wallet linked to the same GIDAN user as other auth identities.';

comment on table public.blockchain_contracts is
  'GIWA Sepolia deployment registry. ABI files remain versioned in source code.';

comment on table public.chain_transactions is
  'Rebuildable projection of GIWA transaction and finality state for a payment.';

comment on table public.chain_events is
  'Idempotent decoded GIWA contract events ingested by a trusted indexer.';
