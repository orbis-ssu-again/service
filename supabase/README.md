# GIDAN Supabase workflow

The `supabase/` directory is the version-controlled source of truth for the
GIDAN database, local Auth configuration, and development seed data.

## Local commands

Docker Desktop or another Docker-compatible runtime is required by the local
Supabase stack.

```bash
pnpm supabase:start
pnpm supabase:status
pnpm supabase:reset
pnpm supabase:stop
```

`supabase:reset` rebuilds the local database from every migration in timestamp
order and then applies `supabase/seed.sql`.

## Team migration rules

1. Create schema changes as a new file in `supabase/migrations/`.
2. Keep one concern per migration and one migration concern per commit.
3. Test the complete history with `pnpm supabase:reset`.
4. Never edit the shared remote schema directly in Supabase Studio.
5. Only one agreed team member runs `supabase db push` for a release.
6. Never commit OAuth secrets, database passwords, secret keys, or wallet keys.

The current shared development database migration owner is **Jaechan Chu
(주재찬)**. Changing the owner requires an explicit team agreement.

Before every remote schema release, the migration owner must:

1. Rebase the migration branch onto the latest `dev`.
2. Run `supabase migration list --linked` and confirm local and remote history.
3. Run `supabase db push --dry-run --linked` and review the exact file list.
4. Apply the reviewed files with `supabase db push --linked`.
5. Run both checks again and confirm that the remote database is up to date.

If the history differs, a table already exists, or an unexpected migration is
listed, stop the release and notify the team. Never use the SQL Editor,
`migration repair`, `db reset --linked`, or destructive SQL to work around
drift without explicit team approval. Supabase Studio may still be used for
read-only inspection.

The migration history now covers identity profiles, sponsor verification,
versioned university eligibility, GitHub submissions and Gemini evaluations,
public developer evidence, wallets, Dojang and `up.id` snapshots, common
direct-offer/Open-RFP agreements, append-only milestone evidence, disputes,
GIWA transaction intents, and the indexer projection. Eligibility documents
and sponsor verification notes remain private; public views expose only
explicitly consented evidence.

The unversioned `packages/database/schema/` SQL drafts were removed. Git history
is the archive; only `supabase/migrations/` may be applied.

## Remote project setup

1. Create one Supabase project for the shared GIDAN development environment.
2. Copy its Project URL and publishable key into local `.env.local` files.
3. Keep the secret key in server-only environment variables. Never prefix it
   with `NEXT_PUBLIC_`.
4. Configure GitHub under Supabase Authentication Providers using a GitHub
   OAuth App client ID and secret.
5. Register localhost and Vercel callback URLs in both Supabase URL
   Configuration and the GitHub OAuth App.
6. Link the repository once with `supabase link`, then let one agreed team
   member apply reviewed migrations with `supabase db push`.

The application uses Supabase Auth for GitHub login. GitHub OAuth credentials
belong in the Supabase Dashboard and must not be duplicated in browser
environment variables.

## Remaining integration inputs

The MVP uses native GIWA Sepolia test ETH. Before the blockchain owner and web
team connect settlement, they must provide:

- deployed `GidanMilestoneEscrowV1` address and the approved Dojang verifier
- exact ABI and source version for both deployments
- deployed GIDAN Safe address, signer threshold, and assigned roles
- admin transfer delay and independent contract review approval

Gemini output is evidence for a human decision, not an automatic listing,
selection, payment, or dispute rule.
