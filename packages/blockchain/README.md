# GIWA blockchain adapter

This package owns GIWA chain configuration, transaction preparation, contract
ABIs, Dojang verification reads, `up.id` resolution, Flashblocks
preconfirmation, normal receipt verification, event decoding, and the bridge
between approved off-chain evidence and on-chain settlement.

The GIDAN MVP targets GIWA Sepolia:

- Chain ID: `91342`
- Native asset and gas token: `ETH`
- Explorer: `https://sepolia-explorer.giwa.io`

Do not add Kaia-specific dependencies or assumptions. GIWA is an EVM-compatible
OP Stack Layer 2, so the adapter must use standard EVM contract and wallet
interfaces.

Implementation rules:

- use Flashblocks only for interim UX and use normal receipts plus expected
  events for authoritative state;
- keep the official Dojang verifier and attester ID in environment-specific
  configuration;
- display an `up.id` only with its currently resolved checksummed address;
- export the ABI from the exact deployed escrow build;
- never place deployer, Safe signer, or user wallet private keys in this
  runtime package.

Implemented modules:

- `config.ts` validates the single supported GIWA Sepolia environment.
- `siwe.ts` creates and verifies five-minute, one-use, origin-bound wallet
  ownership messages.
- `dojang.ts` reads the configured verifier at one observed block and keeps the
  test-faucet assurance label distinct from UPBIT KOREA.
- `up-id.ts` accepts reverse `up.id` names only after a matching Ethereum ENS
  forward lookup.
- `escrow.ts` prepares explicit write intents and treats only a successful
  receipt from the configured contract containing the expected event as
  authoritative.
- `indexer.ts` and `indexer-service.ts` decode only the approved escrow ABI,
  deduplicate events, detect removed or changed logs in an overlap window, and
  rebuild affected agreement state from the contract after a reorg.

See [`docs/whitepaper.md`](../../docs/whitepaper.md) for the network facts, the
Supabase ownership boundary, and the on-chain / off-chain split.
