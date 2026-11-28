# Olutech Cyberworld DigitalHub

Assisted online services platform. One Next.js application (public site, customer area, later the admin console)
on Supabase (Postgres, sign-in, file storage). The design is in the Consolidated Design Specification v1.0.

Status: phase 1 (foundation) is built. See `docs/PHASE-1-NOTE.md` for what exists and how to run it,
`docs/SETUP.md` for the one-time account setup, and `docs/OPEN-ITEMS-STATUS.md` for the specification's open items.

Quick commands: `npm run dev` (run locally), `npm run check` (type-check, lint, tests), `npm run build`,
`npm run test:sql` (database access tests, needs a throwaway local Postgres),
`npm run preview` (run in the Cloudflare Workers runtime locally), `npm run deploy` (publish to Cloudflare).
See `docs/CHANGELOG.md` for the order patches were applied.

This repository uses Next.js 16. Its conventions differ from earlier versions (for example `src/proxy.ts` replaces
middleware). Cache Components is off because the Cloudflare adapter does not fully support it yet. Read `node_modules/next/dist/docs/` before changing routing or data code.
