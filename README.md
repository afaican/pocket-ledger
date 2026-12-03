# Pocket Ledger

A household money app: spending, subscriptions found automatically, a safe-to-spend number and monthly insights,
with daily bank sync through Plaid. Installs to a phone's home screen (PWA). Runs entirely on free tiers.

| Piece | Where it runs | Cost |
|---|---|---|
| App (React + Vite PWA) | GitHub Pages | free |
| Database, sign-in, live updates | Supabase | free tier |
| Bank connection and sync | Supabase Edge Functions + Plaid Trial (up to 10 bank logins) | free |
| Daily sync timer | Supabase `pg_cron` job `daily-bank-sync` (6:38 AM New York) | free |

## How it fits together

- `supabase/migrations/` – tables for households, members, transactions, subscriptions and settings. Row level security
  means each person only sees households they belong to. Bank access tokens live in `plaid_items`, which the app can never read.
- `supabase/functions/` – `plaid-link` starts a Plaid Hosted Link session, `plaid-exchange` saves the finished connection,
  `plaid-sync` pulls new transactions and the checking balance (called by the "Sync now" button and by the daily job).
- `src/lib/finance.ts` – subscription detection, safe-to-spend and insights. `src/lib/csv.ts` – Chase CSV import.

## Setup

1. **Supabase**: create a free project. Then, with the Supabase CLI:
   ```
   supabase link --project-ref <ref>
   supabase db push
   supabase functions deploy plaid-link plaid-exchange plaid-sync
   supabase secrets set PLAID_CLIENT_ID=... PLAID_SECRET=... PLAID_ENV=production APP_URL=https://<user>.github.io/<repo>/ CRON_SECRET=<random>
   ```
   In Authentication → URL Configuration, set the Site URL to the app's address.
   Schedule the daily sync with `pg_cron` + `pg_net`, calling `plaid-sync` with header `x-cron-secret`.
2. **GitHub**: Settings → Pages → Source: GitHub Actions. Put the project URL and publishable key in `.env.production`.
3. Push to `main`. The app deploys to `https://<user>.github.io/<repo>/`.

## Local development
```
cp .env.example .env.local   # fill in your Supabase URL and anon key
npm install
npm run dev
```
