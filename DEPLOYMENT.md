# MillStock: A-to-Z move from Emergent to your own website

This guide sets up **Netlify + Supabase**, with no Emergent subscription needed by the resulting application. You can use a Netlify address first and add your own domain later. Your existing mobile-friendly screens are retained; people open the website in their phone or computer browser.

The code is prepared locally. Creating your accounts, setting their private keys, importing your actual data and the live deployment still have to be completed. Do not cancel the old hosting until the final comparison and cutover are done.

## A. What you need

1. A Supabase account: [supabase.com](https://supabase.com/).
2. A Netlify account: [netlify.com](https://www.netlify.com/).
3. A private GitHub repository for this project. GitHub Desktop is an easy way to upload a local folder.
4. Node.js **22 LTS**, installed from [nodejs.org](https://nodejs.org/). Reopen PowerShell after installing it.
5. Python 3 for exporting the original data. Export by HTTP works with Python's standard library; the direct MongoDB route needs `pymongo` in the old backend environment.
6. Access to the running original app as its owner, or its MongoDB environment.
7. Optional: a domain such as `yourmill.com`. You do not need to buy one to test the website.

There are no SMS fees in this design. The staff phone number is only a username. Optional photo scanning uses your own Google AI account.

### Costs

Start by checking the current [Supabase plans](https://supabase.com/pricing) and [Netlify plans](https://www.netlify.com/pricing/). A small trial may fit free allowances; ongoing costs depend on usage and plan limits. Free Supabase projects can pause after inactivity, and backup features differ by plan. For a business inventory system, choose a plan and backup process that match your uptime needs. Set billing alerts and review usage after the first week. Domain registration and optional Gemini calls are separate costs. No particular monthly bill is guaranteed.

## B. Set up Supabase

1. Create a **new project dedicated to MillStock**. Choose a nearby region, such as Mumbai if available.
2. Save its database password in your password manager. The web app uses API keys rather than this password.
3. Open **SQL Editor** and create a new query.
4. Copy the complete contents of `supabase/migrations/001_millstock.sql`, paste and run it.
5. Run the remaining migrations in order: `002_legacy_import.sql`, `003_history_date_order.sql`, `004_stock_merge.sql`, `005_bulk_entry_edit.sql`, `006_photo_scan_jobs.sql`, `007_staff_multi_entry.sql`, `008_duplicate_entry_review.sql`, `009_consistent_size_matching.sql`, `010_weight_loss.sql`, `011_signed_weight_loss.sql`, `012_entry_weight_adjustment.sql`, `013_miss_roll.sql`, `014_entry_row_notes.sql`, `015_category_entries.sql`, then `016_furnace_loss_reporting.sql`, each in a new query.
6. Confirm that `profiles`, `app_sessions`, `rate_limits`, `stock_items`, `transactions` and `stock_merges` exist. RLS is enabled and browser database access is denied; application requests go through the server API.

Run each migration once, in numeric order. If something fails, inspect the error before continuing. Do not paste them repeatedly into a database that already contains the app.

For an existing installation that already ran 001 and 002, run only `003_history_date_order.sql` to activate newest-date-first History and item history. It updates the API function without rewriting stock or transactions. Backdated entries sort by their transaction date; creation time breaks ties within a date. GitHub/Netlify deployments do not automatically apply Supabase SQL migrations.

To enable Merge on an existing installation, run `004_stock_merge.sql` in Supabase SQL Editor, then deploy the new website/API. It creates a private audit table and an atomic merge function; applying the migration itself does not merge any stock. The API reports an incomplete setup if the migration has not been applied yet.

To enable bulk date/type changes, run `005_bulk_entry_edit.sql` in Supabase SQL Editor after the earlier migrations. It creates a private audit table and an atomic edit function, without changing existing entries. Deploy the updated website/API and refresh the app. The API reports an incomplete setup if update 005 is missing.

To enable background photo scans on an existing installation, run `006_photo_scan_jobs.sql` after the earlier migrations. This adds temporary private scan jobs without modifying stock or history. Deploy the updated code, confirm `photo-scan-background` and the scheduled `photo-cleanup` function appear in Netlify, then refresh the app. Missing migration 006 produces a clear setup error. See section L for activation checks.

To enable staff multi entry, run `007_staff_multi_entry.sql` after the earlier migrations. This removes the database's owner-only multi-row check while keeping the existing Production/Purchase/Sale permission checks, 200-row limit, atomic writes and newest-date-first History. It replaces only the API function and does not rewrite stock or history. Deploy the new frontend and refresh or sign in again as staff. A code deployment alone cannot remove the old database check. Do not rerun an earlier migration after 007, since it would restore that older API function.

### Activate Changes 1–5 on an existing installation

These instructions assume migrations 001–007 are already installed. Ask users to pause new entries during activation so the frontend/API and database rules switch together.

1. Let Netlify publish the new GitHub main deploy containing all five changes. Check that the deploy is **Published**. There are no new environment variables, dependencies to configure, or function names for this release; retain the existing build and Supabase settings.
2. In the same Supabase project configured for the live app, open **SQL Editor → New query**. Paste the complete contents of **008_duplicate_entry_review.sql** and run it.
3. In another new query, paste the complete contents of **009_consistent_size_matching.sql** and run it. Do not rerun 001–007: older migrations replace the API function with older behavior.
4. Refresh the live website (hard refresh if needed) and have users refresh their open app tabs. Verify the header Sign Out button, History's individual selection toolbar and page reset behavior.
5. With an authorized account and a controlled test entry, verify duplicate Keep/Discard behavior, then search the same size using `x`, `-`, `/` and spaces. Check that decimal values, number order and length remain distinct. See LOCAL_TESTING.md for a disposable local rehearsal.

Migration 008 adds duplicate detection before ordinary entry writes; HTTP 409 carries the review data and no writes occur until choices are confirmed. Migration 009 unifies separator handling in Stock/History search, ordinary entries, opening imports and duplicate checks. Both preserve existing stock/history; neither automatically merges records or changes their quantities. A code deployment alone does not activate those database changes. Changes 2–4 require only the frontend deployment. Forms now discard unsaved data when navigating away, as requested.

### Authentication settings

Under **Authentication → Sign In / Providers** (labels can vary):

- Enable email/password authentication.
- Disable **Allow new users to sign up** through the public Supabase Auth API. The app's controlled Netlify signup endpoint uses the server admin API and still creates pending staff requests.
- Google, phone/SMS and anonymous providers are not required.
- Configure Supabase's auth rate limits as appropriate for your number of users. The app also maintains its own shared signup/login limits.
- After Netlify deployment, set **URL Configuration → Site URL** to your production HTTPS address. The current password flow does not depend on an email redirect.

Keep the project dashboard accessible only to people who administer your business system. A profile's role is server-controlled; public registration never creates an owner.

### Copy the keys

Open the project's **Connect** dialog or **Project Settings → API / API Keys** and find:

| Value | Used where |
|---|---|
| Project URL, e.g. `https://abcd.supabase.co` | Browser and server |
| Publishable key, or legacy `anon` key | Browser and server auth client |
| Secret key, or legacy `service_role` key | Server functions and your local setup/import scripts only |

Supabase's [admin-user documentation](https://supabase.com/docs/reference/javascript/auth-admin-createuser) specifies that admin APIs belong on a trusted server. Never put the server secret into an `EXPO_PUBLIC_` variable, frontend source, a screenshot, GitHub, or chat.

## C. Prepare the project on your computer

Open PowerShell in the project folder:

```powershell
cd D:\stock-list-main\stock-list-main
npm.cmd ci
npm.cmd --prefix frontend ci
Copy-Item .env.example .env
Copy-Item frontend/.env.example frontend/.env
```

Open `.env` in your editor and fill in:

```dotenv
SUPABASE_URL=https://YOUR_PROJECT.supabase.co
SUPABASE_ANON_KEY=YOUR_PUBLIC_KEY
SUPABASE_SERVICE_ROLE_KEY=YOUR_SERVER_SECRET
APP_TIMEZONE=Asia/Kolkata
```

Open `frontend/.env` and fill in:

```dotenv
EXPO_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=YOUR_PUBLIC_KEY
EXPO_PUBLIC_BACKEND_URL=
```

Leave the backend URL blank. Netlify serves the site and `/api` on the same domain. Both real `.env` files are ignored by Git. The committed `.env.example` files contain placeholders only.

If PowerShell blocks `npm.ps1`, use `npm.cmd` as shown. Do not change machine-wide execution policy just for this app.

## D. Create your owner account

After running the database migrations:

```powershell
npm.cmd run setup:owner
```

Enter your real email, your name and a strong password of at least 12 characters. Password input is hidden. The script creates a confirmed Supabase Auth account and an approved owner profile. It refuses to overwrite an existing profile.

Save the password in your password manager. On the website, select **OWNER** and sign in with that email and password.

The setup script is privileged because it uses your server secret. Do not distribute your `.env` to staff. If Auth user creation succeeds but profile creation fails, the script attempts to remove the incomplete Auth account; inspect Authentication → Users before retrying after a network failure.

## E. Export your existing data

Make a practice export first, then make a **fresh final export after everyone stops entering data in the old app**. There is no automatic synchronization between the two systems.

The migration preserves opening/current balances, categories, transaction types, dates, notes, recorded operator names and history belonging to deleted products. It does not copy passwords or sessions.

### Option 1: from the original MongoDB environment

In Emergent's original project terminal, copy `scripts/export-legacy.py` into the project if needed and run from the root:

```sh
python scripts/export-legacy.py --output migration-data/millstock-export.json
```

The script reads `MONGO_URL` and `DB_NAME` from environment variables or `backend/.env`. If that path differs, supply `--env-file /actual/path/to/backend/.env`. It only reads MongoDB; it does not change stock.

Download **both** files to the new project's `migration-data` folder:

- `millstock-export.json`
- `millstock-export.json.sha256`

### Option 2: from the old app's public URL

Use this if you can log in as owner but cannot run code in the old project:

1. Open the original app in your browser and sign in as owner.
2. Open browser Developer Tools → Application/Storage → Local Storage for that exact origin.
3. Find the original `auth_token` value. It may be stored as a JSON string; copy the token without the surrounding quotation marks. This grants access to your inventory: do not share it in chat or commit it.
4. Run on your own computer, replacing the example with the original public app address:

```powershell
python scripts/export-legacy.py --api-url https://YOUR-OLD-APP.example --output migration-data/millstock-export.json
```

5. Paste the token at the hidden terminal prompt.

You may paste the full old page URL ending in `/stock`; the exporter automatically uses its origin and requests `/api/stock`. JSON-quoted `auth_token` values and an accidental `Bearer ` prefix are handled automatically. A 401 means the session was not accepted; a JSON 403 indicates API access denial, while a non-JSON 403 may indicate preview-host access restrictions. The script reports which route failed without printing your token.

This uses the existing API. It compares returned product/history counts to the old summary endpoints and refuses an incomplete export. If the original API caps the list or differs from this checkout, use the direct MongoDB option. The user reference from the HTTP option includes pending/approved staff exposed by the old API; the Mongo option retains the fuller reference.

Store an extra copy of both files somewhere safe outside this project. They contain your business data. `migration-data/` is excluded from Git.

## F. Dry-run and import the backup

Before adding products or sample entries to the **target** database, run:

```powershell
npm.cmd run migrate:data -- migration-data/millstock-export.json
```

This is a local **dry run**. It verifies the checksum, dates, IDs and quantities, normalizes grade identities, and prints the counts and category totals. Compare them with the original app. Equivalent grades such as `EN-31` and `en 31` are merged for the same size/category; their weights are added and transaction references are remapped.

If all totals match, apply the import:

```powershell
npm.cmd run migrate:data -- migration-data/millstock-export.json --apply
```

The database imports everything in one transaction and verifies category totals before commit. If validation fails, stock/history changes roll back. The target **stock and history must be empty**; the script refuses to overwrite records or append a second copy. Creating your owner profile beforehand is fine.

Do not delete existing target records to get past this guard. Use a separate new test Supabase project for a practice migration, then repeat setup and import into the final project using the final frozen export. Be careful that local `.env` and Netlify values point to the intended project.

### Staff accounts after migration

Staff request access again and choose new passwords. Approve them and restore permissions from `users_reference_only` in the JSON backup. Historical entries retain the original names and legacy user IDs even though their old logins no longer exist. Old Google owners use the new email/password owner account.

## G. Test locally

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run dev
```

Open [http://localhost:8888](http://localhost:8888). Use this address for the full app; the underlying Expo port alone does not provide the Netlify API. `Ctrl+C` stops the development server.

The dev command skips Netlify's short framework-port wait and runs Expo with `--offline` to avoid startup dependency/network checks. This affects Expo tooling only: the website still connects to Supabase normally. On a cold start, wait until Expo prints that it is ready before opening the page; an early browser request may briefly fail while Metro starts.

Verify owner login, migrated balances, history, search and Excel download. Use a separate test database for trial stock writes. The automated test suite uses embedded PostgreSQL and does not touch your real Supabase data.

## H. Put the source in a private GitHub repository

With GitHub Desktop:

1. Add this existing folder as a repository, or create a repository from it.
2. Review the proposed files before committing. Real `.env`, `node_modules`, `migration-data`, `.netlify` and generated `frontend/dist` must be excluded.
3. Commit the source, both `package-lock.json` files, SQL migrations and documentation.
4. Publish as a **private** repository.

The old `backend/` directory is retained for reference and migration. The Netlify build does not install or deploy it. You do not need MongoDB, a Python server, or any Emergent package for the new website.

## I. Deploy to Netlify

In Netlify, choose **Add new project → Import an existing project → GitHub**, then select your repository.

Use these settings (the committed `netlify.toml` already supplies them):

| Setting | Value |
|---|---|
| Base directory | Repository root; leave empty |
| Build command | `npm --prefix frontend ci && npm run build` |
| Publish directory | `frontend/dist` |
| Functions directory | `netlify/functions` |
| Node version | `22` |

Do not set the base directory to `frontend`: the function and server dependencies are in the root. Do not use a static-only folder drag-and-drop deployment; it would omit the API. Netlify supports these backend calls through [serverless functions](https://docs.netlify.com/build/functions/overview/).

Before the first working build, add environment variables under **Project configuration → Environment variables**:

| Variable | Value | Scope |
|---|---|---|
| `EXPO_PUBLIC_SUPABASE_URL` | Supabase project URL | Builds |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Public/publishable key | Builds |
| `SUPABASE_URL` | Same project URL | Functions |
| `SUPABASE_ANON_KEY` | Same public key | Functions |
| `SUPABASE_SERVICE_ROLE_KEY` | Server secret/service-role key | Functions only |
| `APP_TIMEZONE` | `Asia/Kolkata` | Functions |

Leave `EXPO_PUBLIC_BACKEND_URL` unset. If the UI does not offer scopes on your plan, add the variables using its available controls, while keeping the service key out of all frontend-prefixed names.

Prefer keeping production secrets in the **Production** deploy context. Give previews their own test Supabase project and keys, or leave preview secrets unset. Do not automatically connect untrusted pull-request previews to your live business database.

Deploy. Netlify supplies an address such as `https://your-project.netlify.app`. A change to an `EXPO_PUBLIC_` value needs a new build because it is bundled into the site. Server variable changes require a fresh deployment too.

## J. Check the deployed app

Open `/api/health` on your Netlify domain: it should return `{"status":"ok","backend":"supabase"}`. This proves the function is reachable; it does not test database credentials.

Then check:

1. Owner login and logout; reload the page while signed in.
2. Main, End Cutting, Under/Over and grand totals match the frozen original export.
3. Product count differences are exactly the reported grade merges. Zero-balance products are hidden from the stock list, but still exist for entry suggestions.
4. History contains old entries, including entries from deleted products. Compare a date range and its type totals. The screen defaults to the newest 500 entries; narrower filters help inspect old history.
5. Excel downloads and opens with the correct totals and weights.
6. Request staff access, approve one entry permission, and confirm the staff login can use only that action. Staff can enter one or multiple rows for each granted Production/Purchase/Sale type. With View stock, choose **MULTI ENTRY** on Stock; without it, use **ADD PRODUCTION / ADD PURCHASE / ADD SALE** on Entry to open the same multiple-row form. Enter two rows, save, and verify the quantities/operator in History from an authorized account. Photo scanning additionally requires Opening stock import permission; this update does not automatically grant it.
7. Remove that test staff account's access and verify its next action fails.
8. Open a deep link such as `/history` and reload; it should show the app rather than a hosting 404.
9. Open on both your phone and computer. Check camera/gallery behavior only if you enable photo scanning.

Trial production/sales alter real balances. Do write tests on a separate test project; after final import, verify production using real business entries you intend to record.

## K. Connect your own domain

After the Netlify address works:

1. Buy or use a domain you control.
2. Open Netlify **Domain management → Add a domain** and enter it.
3. Choose Netlify DNS or follow Netlify's exact records for your existing DNS provider. Use the records shown for your project; do not copy arbitrary IP addresses from an old tutorial.
4. Wait for DNS verification and HTTPS certificate provisioning.
5. Set the primary domain, and add the `www` alias if wanted.
6. Update Supabase's Site URL to the final `https://yourmill.com` address.
7. Test login, refresh, direct links, imports and export on the final domain.

Netlify's [domain setup guide](https://docs.netlify.com/manage/domains/get-started-with-domains/) explains the current DNS choices. No code change is needed when the domain changes because the app uses same-origin `/api` URLs. Users sign in again on the new domain because browser sessions are stored per origin.

## L. Optional photo scanning

Skip this section if Excel/CSV and manual entry are enough.

1. Create your own API key in [Google AI Studio](https://aistudio.google.com/).
2. Check its billing, quota and data-handling settings for your business.
3. Add `GEMINI_API_KEY` as a **Functions-only** Netlify secret.
4. Set `GEMINI_MODEL` to `gemini-3-flash-preview`, matching the original app's reader, or leave it unset to use that default. This is a public model ID: do not mark it as a secret. If a previous Netlify value still specifies `gemini-3.5-flash-lite` or `gemini-2.5-flash`, update or remove it; an environment override takes precedence over the code default. The full Flash model and high-resolution reading may use more API tokens than Lite. Check availability and current pricing in your Google AI project; the app does not silently fall back to Lite.
5. Run database migration `006_photo_scan_jobs.sql` if it has not been applied. Redeploy and check Netlify → Functions for **photo-scan-background** (Background) and **photo-cleanup** (hourly Scheduled), in addition to **api**. Keep the existing Supabase and Gemini keys in the Functions scope so the worker can use them. No additional secret is required.
6. Refresh the website and scan a small photo. The upload request `/api/entries/extract` should return **202** with a `job_id` promptly; it does not wait for Gemini. Short GET requests to `/api/entries/extract/<job_id>` report queued/running/succeeded/failed. Wait for the reviewed rows to appear, then check against the image before saving. Scanning itself never writes stock.
7. Repeat with the same camera photo that previously failed at about 30 seconds. It should remain on **Reading photo…** beyond that point and finish or display a specific extraction error. Inspect **photo-scan-background** logs for the final status and duration. A temporary failed polling request is retried without reuploading the image. Avoid refreshing/navigating away during a scan: this version stops polling on navigation and does not resume the result automatically.

This calls [Gemini's image API](https://ai.google.dev/gemini-api/docs/image-understanding) directly, without Emergent. It uses [Netlify Background Functions](https://docs.netlify.com/build/functions/background-functions/) so slow extraction does not hold open the upload request. These are available on credit-based plans (including Free) and Enterprise; a legacy plan may need account changes. If Netlify rejects deployment or dispatch of the background worker, review the plan's support before scanning. Increasing the foreground request timeout alone does not fix an earlier gateway cutoff.

Images are sent to Google and temporarily stored in the private Supabase `photo_scan_jobs` table for the worker. Browser database access is denied. Only the submitting account can poll its job through the authenticated API, with current permission/session checks. The worker uses a per-job secret token and claims the job only once. Netlify platform deploy metadata pins dispatch to the same deployment, keeping test preview jobs out of the production worker; Netlify Dev uses its local deployment URL.

Image data is cleared when a job completes or fails. Jobs/results expire after 10 minutes; the hourly cleanup function physically deletes expired rows, and scan requests/worker starts also clean them opportunistically. An abandoned/orphaned image may remain until the next hourly cleanup (up to roughly 70 minutes from submission). This is application-level deletion; database backups may retain earlier contents according to your Supabase backup policy. Check cleanup logs if it stops running. The upload limit remains 4 MB and the limit remains 30 new scan jobs per user per hour; status polling consumes no new scan quota. Poor images and provider failures can still require manual entry. If the API key is missing, the rest of the app continues to work.

Each Gemini attempt has a 90-second timeout, matching the original reader, with one automatic retry for transient connection/timeouts/provider unavailability. Quota, credentials, invalid output and content blocks are not automatically retried. Normal extraction therefore takes up to a few minutes; a transient retry can incur a second Google API charge. Stalled queued/running jobs show an explicit error instead of polling indefinitely. The browser stops checking after five minutes. Logs contain job IDs, final status, duration and safe provider reasons, without image contents or credentials.

For Gemini 3 text-output models, extraction explicitly uses `thinkingConfig.thinkingLevel: LOW` while keeping high image resolution and the grade-reading rules. Gemini 3 Flash defaults to high reasoning when unspecified; [Google recommends lower thinking levels for lower latency](https://ai.google.dev/gemini-api/docs/generate-content/thinking). This targets transcription latency without changing the selected model or cutting the output token allowance. Other model families retain their own defaults, avoiding unsupported Gemini 3 parameters. No environment-variable change or additional SQL migration is needed for this adjustment. Reduced reasoning is a latency mitigation, not a guarantee of speed or accuracy; compare the same original photo's rows and grades after deploying.

For diagnosis, open **Functions → photo-scan-background → runtime Logs**. Its request summary's **202 Accepted** and short duration only describe accepting the job. Runtime messages include **Photo extraction started** (actual model, reasoning level, input byte count, attempt), **headers received**, **response received** (elapsed time, finish reason and token counts), and **Photo job finished**. Timeout messages identify whether the worker was waiting for Google's response headers or reading the response body. No image, prompt, grade list, extracted rows or secret is logged. Two timeouts with about 181,000 ms total explain a roughly three-minute failure; a timeout alone does not establish that the image has too many rows.

Camera and saved images are decoded in the browser into upright JPEGs with a maximum long edge of 3,200 pixels and an upload budget of 3.5 MB. This removes reliance on the camera's format/EXIF metadata and keeps uploads within the serverless limit. If the browser cannot decode a format such as HEIC, it asks for a JPEG rather than submitting unsupported bytes. The reader receives only known grade names as reference (up to 200), not stock balances; it preserves matching grade spellings without fuzzy substitution and leaves uncertain grades blank for review. Responses use a JSON schema, and response-body timeouts are distinguished from malformed entry data. None of these changes proves accuracy on your real registers: compare the same original photo with its extracted rows before accepting it.

## M. Final cutover and canceling Emergent

1. Tell everyone the final time after which the old app must not receive entries.
2. Freeze old-app writes, export again, and store the checksum backup safely.
3. Import that final export into the empty production Supabase stock/history tables.
4. Compare totals, dates and representative entries; sign in on the final domain.
5. Give staff the new URL and approve their access requests.
6. Keep the original backup and an extra offline copy. There is no dual-write or automatic reconciliation.
7. Once the new app and your data are verified, cancel the Emergent hosting/subscription yourself. Retain the original source and data backups.

If cutover fails before people start writing to the new app, keep using the frozen original system while you investigate. Once the new app has received entries, do not casually switch back to the old app: export and reconcile those new entries first.

## N. Backups, updates and recovery

- A stock Excel statement is **not** a full database backup. Back up Supabase using its supported database backup/export tools and store copies outside the project. Review your plan's retention and practice restoring to a separate test project.
- Keep the final MongoDB JSON and checksum permanently as the migration source of truth.
- Keep your domain renewal, Netlify and Supabase accounts under your control, with account MFA enabled.
- Deploy source updates by pushing to GitHub. Check Deploys and Functions logs on Netlify, and database/auth logs on Supabase when troubleshooting.
- Keep a test project for migrations and dependency upgrades. A Netlify code rollback does not roll back database changes.
- If an owner forgets their password, a Supabase project administrator can issue the account recovery/reset from Supabase Authentication using its supported tools. Do not make a new public owner signup flow. If using email recovery, configure SMTP and implement/test the recovery callback flow before relying on in-app email links; this version uses administrator-assisted recovery.
- For staff password resets, use **Profile → People → person → Reset password**. Give the temporary password to that person directly. Their old app sessions are revoked and they must choose a new password.
- Product/history changes are shared across users when their screens refresh. This version does not add live push updates or offline editing.
- To date an entry, use the calendar icon beside its Date field or type DD-MM-YYYY. Single/multi entries start with today, amendments keep the entry's existing date, and dates read from a photo remain editable. History's From/To filters have the same picker; cancelling the calendar leaves the field unchanged. Calendar choices use the browser/phone's date UI and are converted to the app's DD-MM-YYYY display and ISO API format without UTC conversion.

### Change dates or types for multiple entries

In **History**, filter the list if needed, then choose **SELECT ENTRIES**. Tick the individual Production, Purchase and Sale entries you want to change (up to 500), then choose **EDIT SELECTED**. Pick a new date with the calendar, choose Production/Purchase/Sale, or change both. Blank date and KEEP TYPE retain each entry's corresponding value. Choose **REVIEW CHANGES**, check the entry counts and net stock adjustment, then **CONFIRM CHANGES**. Cancel saves nothing. Changing History filters clears the selection.

The owner and staff with `txn_edit` and `view_history` can use this option. Transfer and Opening entries are excluded. Quantities, products, notes and original operator names stay the same. Changing a 5 MT Production/Purchase entry to Sale reduces stock by 10 MT; switching it back increases stock by 10 MT. Negative stock remains supported. A date-only change has no stock effect. Type changes require the product to still exist; deleted-product history can still change date.

All selected entries and stock adjustments commit together with before/after snapshots in the private `entry_bulk_edits` table. If an entry was edited, deleted or remapped by a stock merge after selection, the entire batch fails and users must cancel, refresh and reselect. Historical BAL snapshots follow the existing amendment behavior: only each edited entry's snapshot is adjusted for its own change; later snapshots are not rebuilt into a running ledger.

### Merge stock items

On Stock, choose **SELECT ITEMS** or long-press a stock row. Select two or more items, then choose **MERGE** beside **MOVE**. Choose which selected item to keep, press **CONTINUE**, check the destination and combined balance, then confirm **MERGE … ITEMS**.

The retained item's size, grade and category stay as chosen. Balances, including negative balances, are added exactly; source stock rows are removed. Merging is within the current category. To combine items from different categories, use Move first, then select them together. A merge can produce a zero balance, which the normal Stock list hides.

Past entries keep their original labels, dates, notes and quantities and are linked to the retained item. Both incoming and outgoing transfer links are updated so subsequent entry amendments/deletions affect the correct stock. A private `stock_merges` record stores the source snapshots, destination before/after and operator. Merge does not create a production, purchase, sale or opening entry; daily totals and grand total are preserved. The app has no automatic undo for merging.

Owners can merge. Staff need **View stock**, **Add & edit products** and **Delete products**. Move continues to require Transfers. If a selected product changes after the confirmation opens, the server rejects the request; close the sheet, refresh and review the updated selection. Repeated requests cannot add the removed balances twice.

### Troubleshooting

| Symptom | Check |
|---|---|
| Local dev reports a timeout waiting for port 8081 | Use the updated `npm.cmd run dev` command, which skips Netlify's framework-port wait. Stop the previous dev command first. Wait for Expo to finish starting before opening localhost:8888. |
| Login page says Supabase settings are missing | Set both `EXPO_PUBLIC_` values in Netlify Builds and redeploy. |
| API says server not configured | Set all three server Supabase variables in Functions and redeploy. |
| SQL function/table not found | Run the migrations in numeric order on the same project used by Netlify. |
| Owner Auth login works but app refuses access | Confirm the matching approved `admin` row exists in `profiles`; use the owner setup script on a fresh account. |
| Staff cannot sign in | Check owner approval, password, account status and the 15-minute login window. Phone numbers are usernames, not OTP sign-ins. |
| New request fails | Check signup IP limits, Netlify function logs and existing phone usernames. Removed/rejected users can request again using their existing password; an unknown password needs administrator assistance. |
| Import refuses to run | Verify JSON + checksum, totals, and that target stock/history are empty. Do not bypass the guard. |
| Upload fails | Use `.xlsx`/CSV or JPEG/PNG/WEBP, keep the file below 4 MB, and split stock imports to at most 2,000 rows. |
| Photo call fails | Check your direct Gemini key, model availability, quota and timeout; enter rows manually if needed. |
| Photo scan reports Gemini quota, access or model errors | Read the displayed message and Netlify's `photo-scan-background` logs for Gemini errors; `api` logs cover upload/dispatch/polling. Logs contain safe status/reason codes and timings, without keys or image contents. |
| Photo upload returns 202 but never finishes | Confirm migration 006, check that `photo-scan-background` is marked Background, and inspect its logs. The upload should no longer stay open during Gemini processing. A failed dispatch reports a worker setup error; stalled jobs expire with a readable message. |
| Refresh on a deep link returns 404 | Deploy from repository root so `netlify.toml` and its SPA rewrite are used. |
| Wrong “today” totals | Verify `APP_TIMEZONE=Asia/Kolkata` in the Functions environment. |
| Website loads but buttons fail | Inspect `/api` responses and Netlify function logs; deploying only `dist` omits the backend. |
| Database has paused | Resume the Supabase project and review the plan's inactivity/uptime terms. |

## Validation performed in this checkout

The web production bundle, frontend/server TypeScript checks, Netlify function packaging and automated embedded-PostgreSQL tests can run without your cloud accounts. The live Supabase Auth flow, real backup import, custom domain, live Google API and deployed Netlify environment require your project settings and remain deployment acceptance checks above.


## Activate Weight Loss

After an explicitly requested push, deploy the new frontend in Netlify and run **supabase/migrations/010_weight_loss.sql** in Supabase SQL Editor after migration 009. Pause entries during activation and have users refresh once both steps are complete. Do not rerun older migrations, which replace the API with older behavior. No new environment variables or Netlify functions are needed.

Migration 010 adds the `weight_loss` transaction type. Apply `011_signed_weight_loss.sql` after 010 to enable signed losses. Item -> Move -> Weight Loss deducts positive amounts and adds back negative amounts. Leaving weight blank uses the full balance. A positive loss can leave a negative stock balance. It uses the existing Move (`transfer`) permission, supports the duplicate review, and has its own History filter and total. Amendments/deletions adjust the source balance; bulk conversion between Production/Purchase/Sale excludes losses.

Check one small loss on a test project: source and total stock both decrease by the same amount, other categories remain unchanged, and History -> Weight Loss shows the record. The isolated local preview already exercises this migration without using the live database.

## Activate entry weight adjustments

Apply `012_entry_weight_adjustment.sql` in the Supabase SQL Editor after migration 011, then deploy the updated frontend. In Amend Entry, **Adjust by Amount** adds the signed amount to the latest saved entry weight. The resulting weight follows the same rules as **Set Weight**.

## Activate Miss Roll

Run `supabase/migrations/013_miss_roll.sql` in the Supabase SQL Editor after migration 012. Deploy the matching build in Netlify. Miss Roll appears beside Under/Over MT on Import and counts toward total stock. Reimporting its mixed-size total replaces the previous amount.

## Activate per-entry notes

Apply `supabase/migrations/014_entry_row_notes.sql` after migration 013 before using the new Netlify build. Each Add entry can then save its own optional note. Existing entries keep their notes.

## Activate category entries on Add

Apply `supabase/migrations/015_category_entries.sql` after migration 014 and deploy the matching Netlify build. The selected date and entry type apply to both sized rows and category weights. Category weights affect the mixed-size item for End Cutting, Under/Over, or Miss Roll.

## Activate furnace loss reporting

Apply `supabase/migrations/016_furnace_loss_reporting.sql` after migration 015. On Add, the Production Weight Loss field records signed furnace loss under History → Furnace Loss. The production total includes sized rows, End Cutting, and Miss Roll. Furnace loss does not change stock.
