# Infrastructure

The GIDAN MVP uses Vercel for the Next.js web application and Supabase for
authentication and PostgreSQL.

## Vercel project settings

Use the following settings for the repository root:

- Framework Preset: `Next.js`
- Root Directory: `.`
- Install Command: automatic, or `pnpm install --frozen-lockfile`
- Build Command: automatic, or `pnpm run build`
- Output Directory: Next.js default; do not override it with `dist`
- Node.js: a version compatible with `package.json` (`>=22.13.0`)

The default `dev`, `build`, and `start` scripts use native Next.js so that
Vercel receives the output it expects.

## Pre-push checks

```bash
pnpm lint
pnpm build
pnpm test
```
