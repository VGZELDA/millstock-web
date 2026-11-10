# MillStock Web

Rolling-mill stock management in a browser, hosted on **Netlify**, with **Supabase Auth + PostgreSQL**. The deployed website does not use Emergent, FastAPI or MongoDB.

Start with **[DEPLOYMENT.md](DEPLOYMENT.md)** for account setup, migrating existing data, deploying, connecting a domain and everyday operation.

## Architecture

```text
Browser (Expo / React Native Web)
  ├── Supabase Auth: persist and refresh login session
  └── /api/* → Netlify Function → Supabase PostgreSQL
                                └── optional direct Gemini photo extraction
```

- `frontend/app/`: existing stock, history, entry, import and people screens.
- `frontend/src/auth.tsx`: Supabase session management; owner email/password and staff phone usernames.
- `netlify/functions/api.ts`: authenticated API, account administration, uploads and export.
- `netlify/lib/`: import/export and validation utilities.
- `supabase/migrations/`: database tables, access restrictions and transactional business operations.
- `scripts/`: owner creation, read-only old-data export and verified import.
- `tests/web/`: PostgreSQL-backed business logic, migration and file tests, without a cloud account.
- `backend/`, `backend/tests/`, `.emergent/`, `TEMPLATE.md`, old reports and `plan/`: original app reference; **not used by the new deployment**. Old platform instructions in these files do not apply to the Netlify app.

## Local commands

Install Node.js 22 and run from the repository root:

```sh
npm ci
npm --prefix frontend ci
```

Copy `.env.example` to `.env`, and `frontend/.env.example` to `frontend/.env`; fill in your own Supabase values. Never commit real credentials.

```sh
npm run dev          # Netlify proxy + Expo web at http://localhost:8888
npm run typecheck
npm test
npm run build       # deployable static site in frontend/dist
npm run setup:owner # interactive; requires the Supabase migrations first
```

`netlify.toml` builds the website and deploys the serverless API. Deploy the **whole repository**, not just `frontend/dist`, because uploads, stock writes, approvals and exports need the function.

## Behavior

- Staff still use a 10-digit Indian phone number as a username, with a password and owner approval. No SMS, OTP or phone-verification subscription is needed.
- Staff can submit one or multiple rows for their granted Production/Purchase/Sale permissions. Apply migration 007 and deploy the frontend to remove the former owner-only restriction. Photo reading still additionally requires Opening stock import permission.
- New Production/Purchase/Sale entries offer per-entry Keep/Discard review for duplicates, including repeated rows within a batch. Requires migration 008 and the updated frontend/API. See [LOCAL_TESTING.md](LOCAL_TESTING.md) for the isolated sample-data preview.
- Sign Out appears before Import in the Stock header, reusing the existing session-clearing flow. Header actions wrap on narrow screens.
- History uses individual checkboxes before Edit Selected; Select Shown has been removed.
- Pages reset local filters, selections, scroll and unsaved form state when navigating away, while retaining saved data, authentication and navigation history.
- Size separators are interchangeable across searches, suggestions, entries, imports, photo rows and duplicate checks: `1250x8`, `1250-8`, `1250/8` and `1250 8` match. Number order, decimals and optional length are preserved. Requires migration 009; existing records are not rewritten or merged.
- Owner accounts are explicitly created using the setup script. Public sign-up never grants owner access.
- All database tables have RLS enabled, with no direct browser grants. The service key stays in server functions. Every API operation verifies user access and permissions.
- Stock movements and their history records commit together in PostgreSQL. Weights use exact numeric values with three decimal places; negative stock is supported.
- History and item history show newer transaction dates first, then newer creation times within a date. Apply migration 003 to existing databases to activate this order.
- History offers SELECT ENTRIES → EDIT SELECTED for up to 500 Production/Purchase/Sale entries. Change their date, type, or both, review the stock adjustment, then confirm. Requires entry-edit permission and migration 005; updates commit atomically with private before/after audit snapshots.
- Stock selection offers Move and Merge. Merge combines two or more items within a category into a chosen selected item, preserving total weight and historical entries. Requires edit/delete product rights and database migration 004; source snapshots are stored in the private `stock_merges` audit table.
- Business-day totals use `APP_TIMEZONE`, default `Asia/Kolkata`.
- Stock's grade buttons suggest matches as you type in Search, ignoring case, spaces and punctuation. Exact matches come first, then prefixes, then other matches. ALL GRADES and the selected grade remain available; clearing Search restores the full list.
- Entry dates, entry amendments and History date filters have a calendar icon on the website. Users can pick dates or type DD-MM-YYYY; new entries still start with today's date, and amended/scanned dates are retained.
- Excel/CSV import replaces existing balances. Formatted Excel statements remain available for download and sharing.
- Photos are optional: set your own `GEMINI_API_KEY` or use manual entries and Excel/CSV. Uploads are limited to 4 MB. Apply migration 006 for background photo jobs: the upload returns promptly while the app polls for extraction, avoiding the observed 30-second gateway cutoff. Private temporary images are cleared after processing; expired jobs are deleted hourly. See DEPLOYMENT.md for retention and activation checks.
- Gemini 3 register extraction uses LOW reasoning with high image resolution to reduce unnecessary reasoning latency. Worker runtime logs show the actual model, attempt timings and safe token counts for diagnosing slow scans.
- Access removal and password reset revoke the app's sessions, including already-issued access tokens. Permissions are rechecked on every request.

## Migration limitations

The migration preserves stock balances, categories, item/transaction IDs (remapping duplicate grade identities), dates, notes, historical operator names and deleted-product history. It verifies per-category totals and imports atomically into an empty stock/history database.

Old passwords and login sessions are not copied. Staff request access again and the owner reapplies permissions using the exported user reference. Keep the original JSON backup: it includes historical metadata even when there is no corresponding new Supabase login.

This is a connected web app; it needs internet access. It does not add offline stock editing or an app-store package.

Entry and product creation are available under **Add**, before Stock in the bottom navigation. Add opens Entries by default; users with product-edit permission can switch to Add Product. Form drafts reset when switching modes or leaving the tab.

Items support **Move -> Weight Loss**: a separately recorded stock deduction without any destination balance. History includes a Weight Loss filter; migration 010 enables this behavior.
