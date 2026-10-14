# GitHub integration

This package owns the Supabase-backed GitHub identity and public repository API
boundary for the GIDAN developer flow.

## MVP flow

GitHub is **not** a sign-in method. Login is wallet-first (Sign in with
Ethereum at `/login`), and GitHub is an additional identity that developers
link afterwards. There is deliberately no `/api/auth/github` sign-in route: a
GitHub-only sign-in would create accounts with no wallet and would re-introduce
implicit developer roles.

1. `/login` authenticates the wallet with `signInWithWeb3({ chain: 'ethereum' })`.
2. `/onboarding` asks the user to pick the developer or sponsor role. Sponsors
   stop here — they never need GitHub.
3. `/developer/onboarding` creates the `developers` row through
   `PUT /api/developer/profile`, which requires an explicit acknowledgement.
   This is the only writer of the `developers` table.
4. `/api/auth/github/link` calls `supabase.auth.linkIdentity` to attach GitHub
   to the existing wallet session.
5. GitHub returns to the Supabase Auth callback URL. Supabase then redirects to
   `/api/auth/callback/github`, which synchronizes verified GitHub identity
   metadata into `github_accounts` and nothing else. It never grants a role.
6. GitHub provider tokens are not copied into GIDAN product tables or used for
   public repository reads. Supabase Auth remains responsible for its session.
7. `/developer/github` lists the connected user's public, non-fork,
   non-archived repositories, or shows the GitHub link step when the identity is
   not attached yet.
8. `/developer/github/submit` resolves the default branch head and presents the
   immutable commit SHA that will later be stored with the evaluation request.

## Required Supabase Dashboard configuration

The Web3 (Sign in with Ethereum) provider must be enabled in Supabase Auth, in
addition to the GitHub provider used for identity linking.

## Required local environment

Copy `.env.example` to `.env.local` and set:

```text
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
SUPABASE_SECRET_KEY
```

The GitHub OAuth App callback URL is the Supabase Auth callback shown in the
Supabase GitHub provider settings:

```text
https://<project-ref>.supabase.co/auth/v1/callback
```

Add the application callback to the Supabase redirect allow list:

```text
http://localhost:3000/api/auth/callback/github
https://<vercel-domain>/api/auth/callback/github
```

The GitHub Client ID and Client Secret belong in the Supabase Dashboard only.
Never commit `.env.local`, the Supabase secret key, or any OAuth client secret.
