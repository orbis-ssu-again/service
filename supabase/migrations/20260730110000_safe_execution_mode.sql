-- Record how a wallet intent is executed, so verification can check the right
-- shape.
--
-- /submitted and /confirm both assert tx.from == from_address,
-- tx.to == to_address and tx.input == calldata. That is exact and cheap for an
-- EOA calling the escrow directly. It is simply the wrong shape for a Gnosis
-- Safe execution, where from is the executing owner, to is the Safe, and input
-- is execTransaction(...) wrapping our calldata. resolve_dispute is Safe
-- executed -- resolveDispute is onlyRole(ARBITER_ROLE) and that role is held by
-- the Safe -- so the row could never leave 'wallet_confirming' and the dispute
-- could never be projected as resolved.
--
-- The mode is stored rather than derived from `action` on purpose: the
-- verification rule must be a fact the server wrote at prepare time. Deriving it
-- would mean that adding a second Safe-executed action later silently changes
-- how already-prepared rows are verified.

alter table public.chain_transactions
add column execution_mode text not null default 'eoa' check (
  execution_mode in ('eoa', 'safe')
);

update public.chain_transactions
set execution_mode = 'safe'
where action = 'resolve_dispute';

-- Bidirectional on purpose. resolve_dispute is always Safe executed, and
-- nothing else is yet, so a row that disagrees is a bug rather than a
-- configuration choice. The writer must set the column explicitly; the 'eoa'
-- default is only there so the ALTER above can run on existing rows.
alter table public.chain_transactions
add constraint chain_transactions_execution_mode_action_check check (
  (action = 'resolve_dispute' and execution_mode = 'safe')
  or (action <> 'resolve_dispute' and execution_mode = 'eoa')
);

comment on column public.chain_transactions.execution_mode is
  'eoa: the signer calls the escrow directly. safe: a Gnosis Safe executes the prepared calldata, so from/to/input equality does not hold and execTransaction must be decoded instead.';
