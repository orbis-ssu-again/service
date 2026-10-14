# Database

The active GIDAN database is Supabase PostgreSQL.

## Source of truth

Use [`../../supabase/migrations`](../../supabase/migrations) for every new
schema change. The old unversioned `schema/` drafts were removed on
2026-07-30 because they no longer represented the canonical agreement and RLS
model. They remain recoverable from Git history and must not be restored into
deployment or reset workflows.

The revised Supabase migrations add:

- Supabase Auth-linked users, developer profiles, and sponsor profiles
- versioned university-student and recent-graduate eligibility checks
- challenges, private offers, milestones, and payment state
- row-level security and safe public projections
- GitHub repository submissions, Gemini evaluation history, and listings
- verified wallet identities and GIWA Sepolia transaction projections
- primary-wallet SIWE assurance snapshots and optional `up.id` cache records
- Open RFP applications and a common direct-offer/Open-RFP agreement model
- append-only milestone submissions, revision requests, disputes, and evidence
- idempotent GIWA event cursors and party-scoped row-level access helpers

This package will contain typed repositories and transactional helpers as each
vertical workflow moves beyond the initial Next.js route boundary. Private
university evidence belongs in the `eligibility-evidence` Storage bucket; only
its verification result and integrity hash may be referenced outside Supabase.
Dispute files use the private `dispute-evidence` bucket.

`tests/database/schema-assertions.sql` verifies that the full migration chain
creates the required RLS tables and policies, preserves the idempotent event
key and primary-wallet invariant, allows both agreement parties to read their
records, blocks unrelated users, and exposes only funded Open RFPs publicly.

See [`../../supabase/README.md`](../../supabase/README.md) for setup and
migration commands.
