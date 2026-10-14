-- Replay-safe SIWE wallet linking and indexer-first event ingestion.

alter table public.wallets
drop column siwe_nonce_hash;

create table public.wallet_link_nonces (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  address text not null,
  chain_id bigint not null default 91342 check (chain_id = 91342),
  nonce_hash text not null check (nonce_hash ~ '^[0-9a-f]{64}$'),
  message text not null,
  domain text not null check (char_length(domain) between 1 and 255),
  uri text not null check (char_length(uri) between 1 and 2048),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  failed_attempts smallint not null default 0 check (
    failed_attempts between 0 and 5
  ),
  created_at timestamptz not null default now(),
  check (
    address = lower(address)
    and address ~ '^0x[0-9a-f]{40}$'
  ),
  check (expires_at > issued_at),
  check (expires_at <= issued_at + interval '10 minutes')
);

create unique index wallet_link_nonces_one_active_address_idx
  on public.wallet_link_nonces (user_id, address)
  where consumed_at is null;

create index wallet_link_nonces_expiry_idx
  on public.wallet_link_nonces (expires_at)
  where consumed_at is null;

alter table public.wallet_link_nonces enable row level security;
revoke all on table public.wallet_link_nonces from anon, authenticated;

create or replace function public.consume_wallet_link_nonce(
  requested_nonce_id uuid,
  requested_user_id uuid,
  requested_address text,
  requested_nonce_hash text,
  requested_chain_id bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked_wallet_id uuid;
  linked_wallet_user_id uuid;
  should_be_primary boolean;
begin
  if
    requested_chain_id <> 91342
    or requested_address <> lower(requested_address)
    or requested_address !~ '^0x[0-9a-f]{40}$'
    or requested_nonce_hash !~ '^[0-9a-f]{64}$'
  then
    return null;
  end if;

  update public.wallet_link_nonces as nonce
  set consumed_at = now()
  where
    nonce.id = requested_nonce_id
    and nonce.user_id = requested_user_id
    and nonce.address = requested_address
    and nonce.chain_id = requested_chain_id
    and nonce.nonce_hash = requested_nonce_hash
    and nonce.consumed_at is null
    and nonce.expires_at > now()
    and nonce.failed_attempts < 5;

  if not found then
    return null;
  end if;

  select wallet.id, wallet.user_id
  into linked_wallet_id, linked_wallet_user_id
  from public.wallets as wallet
  where
    wallet.chain_namespace = 'eip155'
    and wallet.address = requested_address
  for update;

  if linked_wallet_id is not null then
    if linked_wallet_user_id <> requested_user_id then
      raise exception 'Wallet address is already linked to another account'
        using errcode = '23505';
    end if;

    update public.wallets
    set
      verified_at = now(),
      siwe_chain_id = requested_chain_id,
      updated_at = now()
    where id = linked_wallet_id;

    return linked_wallet_id;
  end if;

  select not exists (
    select 1
    from public.wallets as wallet
    where
      wallet.user_id = requested_user_id
      and wallet.is_primary
  )
  into should_be_primary;

  insert into public.wallets (
    user_id,
    address,
    verified_at,
    is_primary,
    siwe_chain_id
  ) values (
    requested_user_id,
    requested_address,
    now(),
    should_be_primary,
    requested_chain_id
  )
  returning id into linked_wallet_id;

  return linked_wallet_id;
end;
$$;

create or replace function public.register_wallet_link_failure(
  requested_nonce_id uuid,
  requested_user_id uuid
)
returns smallint
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_attempts smallint;
begin
  update public.wallet_link_nonces as nonce
  set
    failed_attempts = least(nonce.failed_attempts + 1, 5),
    consumed_at = case
      when nonce.failed_attempts + 1 >= 5 then now()
      else nonce.consumed_at
    end
  where
    nonce.id = requested_nonce_id
    and nonce.user_id = requested_user_id
    and nonce.consumed_at is null
    and nonce.expires_at > now()
  returning failed_attempts into next_attempts;

  return next_attempts;
end;
$$;

revoke all on function public.consume_wallet_link_nonce(
  uuid,
  uuid,
  text,
  text,
  bigint
) from public, anon, authenticated;
revoke all on function public.register_wallet_link_failure(uuid, uuid)
  from public, anon, authenticated;

grant execute on function public.consume_wallet_link_nonce(
  uuid,
  uuid,
  text,
  text,
  bigint
) to service_role;
grant execute on function public.register_wallet_link_failure(uuid, uuid)
  to service_role;

-- An approved contract event may be observed before the submitted browser
-- transaction is reconciled. Keep the event and attach the transaction later.
alter table public.chain_events
alter column chain_transaction_id drop not null;

comment on table public.wallet_link_nonces is
  'Short-lived, one-time SIWE challenges. Raw nonces are never stored.';

comment on function public.consume_wallet_link_nonce(
  uuid,
  uuid,
  text,
  text,
  bigint
) is
  'Service-role-only atomic SIWE nonce consumption and wallet linking.';
