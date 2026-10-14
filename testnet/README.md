# GIWA Sepolia E2E evidence

The P7 audit is a release gate, not a transaction list. It proves that the
eight required user journeys agree across the GIWA Sepolia contract and the
Supabase projection.

## Prepare the manifest

Copy `giwa-e2e-manifest.example.json` to the ignored
`giwa-e2e-manifest.json` file after deployment. Replace every example value
with actual evidence:

- the active escrow address and the exact approved source commit;
- each agreement's Supabase UUID and derived on-chain agreement ID;
- the final agreement and complete milestone state list;
- every transaction hash, intended action, receipt outcome, and required
  event;
- the final contract `claimable` value and scenario withdrawal total for each
  affected account;
- the exact global deposited, locked, claimable, and withdrawn totals.

The pre-acceptance Dojang case must prepare while verified, retain that intent
snapshot, then contain an actual reverted `accept_agreement` transaction after
revocation. The agreement must have no accepted snapshot and the developer
must currently be unverified. This exercises the contract's fail-closed check,
not only the server pre-check. The post-acceptance revocation case must retain
the verified acceptance snapshot while the same developer is currently
unverified, then prove that settlement and withdrawal still succeeded.

Expected event arguments may be added as an `args` object. The audit treats
them as a required subset of the decoded event:

```json
{
  "name": "MilestoneApproved",
  "args": {
    "agreementId": "0x...",
    "milestoneIndex": "0",
    "developerAmount": "1000000000000000"
  }
}
```

Use exact integer strings for every wei amount. Include each transaction hash
once; do not reuse one receipt as evidence for multiple scenarios.

## Run the gate

Validate the reusable evidence structure without network or secrets:

```bash
pnpm run contracts:audit-e2e:example
```

For the real audit, configure the approved GIWA RPC and server-only Supabase
credentials, then run:

```bash
pnpm run contracts:audit-e2e -- testnet/giwa-e2e-manifest.json
```

The command fails closed if the deployment record, source commit, receipt,
event, database projection, Dojang state, account amount, or global accounting
does not match. A passing JSON report includes Explorer links for every
audited transaction. Never commit the real manifest if it contains operational
identifiers that should remain private, and never commit the Supabase secret.
