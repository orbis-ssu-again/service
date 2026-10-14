# Contracts

The GIDAN MVP uses one non-upgradeable fund-custody contract,
`GidanMilestoneEscrowV1`, on GIWA Sepolia for both funded direct offers and
funded Open RFPs.

The contract holds the full milestone budget before an actionable offer or
public quest is made available, requires the assigned developer to accept,
records milestone submission/revision/approval/dispute state, and exposes
pull-based payouts and valid refunds.

The same contract directly queries the official GIWA
`DojangScroll/OnchainVerifier` with immutable verifier and attester settings
when a developer accepts an agreement. No second GIDAN policy contract is
deployed. Dojang does not prove university eligibility; that policy remains an
off-chain GIDAN eligibility snapshot.

A Dojang revocation before acceptance blocks acceptance. A revocation after
acceptance never traps submission, dispute, payout, or refund rights for that
agreement. Changing the accepted verifier or attester requires a reviewed V2
deployment rather than mutating V1.

For the MVP, a deliberately opened dispute is resolved by a disclosed human
GIDAN arbiter. The `ARBITER_ROLE` must be held by a Safe multisig, can act only
on the disputed milestone's remaining amount, and has no general withdrawal
authority. AI supplies non-binding, evidence-linked insight to the
administrator and never calls the contract.

See [`docs/whitepaper.md`](../docs/whitepaper.md) for the state machine,
parameter limits, trust boundary, and what the contract enforces.

An independent reviewer must record the reviewed commit, contract hash, ABI
hash, role configuration, and findings before the contract is treated as
audited.

## Local contract commands

```bash
pnpm run contracts:compile
pnpm run contracts:test
pnpm run contracts:export-abi
pnpm run contracts:check-dojang
```

The Hardhat 3 Node.js/Viem suite covers direct offers, Open RFP assignment,
Dojang failures and revocation, revisions, review timeout, disputes, refunds,
pause behavior, pull payments, reverting recipients, and accounting
invariants.

For GIWA Sepolia, copy
`ignition/parameters/giwaSepolia.example.json`, replace the Safe addresses,
set `GIWA_SEPOLIA_RPC_URL` and `GIWA_DEPLOYER_PRIVATE_KEY` locally, and run:

```bash
pnpm run contracts:check-deploy -- ignition/parameters/giwaSepolia.json
pnpm run contracts:deploy:giwa -- --parameters ignition/parameters/giwaSepolia.json --verify
```

After completing the eight handoff scenarios, copy the E2E manifest example,
record every transaction and expected database outcome, then validate the
manifest and run the live cross-system audit:

```bash
pnpm run contracts:audit-e2e:example
pnpm run contracts:audit-e2e -- testnet/giwa-e2e-manifest.json
```

The live audit requires `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SECRET_KEY`. It verifies successful and reverted receipts, required
contract events, indexed transaction/event rows, agreement and milestone
projections, Dojang acceptance snapshots and current revocation state,
per-account claimable/withdrawn amounts, and the global accounting invariant.
See [`testnet/README.md`](../testnet/README.md) for the evidence format.

Never commit the deployer key or add it to Vercel.
