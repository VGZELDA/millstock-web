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
5. Run the remaining migrations in order: `002_legacy_import.sql`, `003_history_date_order.sql`, `004_stock_merge.sql`, then `005_bulk_entry_edit.sql`, each in a new query.
6. Confirm that `profiles`, `app_sessions`, `rate_limits`, `stock_items`, `transactions` and `stock_merges` exist. RLS is enabled and browser database access is denied; application requests go through the server API.

Run each migration once, in numeric order. If something fails, inspect the error before continuing. Do not paste them repeatedly into a database that already contains the app.

For an existing installation that already ran 001 and 002, run only `003_history_date_order.sql` to activate newest-date-first History and item history. It updates the API function without rewriting stock or transactions. Backdated entries sort by their transaction date; creation time breaks ties within a date. GitHub/Netlify deployments do not automatically apply Supabase SQL migrations.

To enable Merge on an existing installation, run `004_stock_merge.sql` in Supabase SQL Editor, then deploy the new website/API. It creates a private audit table and an atomic merge function; applying the migration itself does not merge any stock. The API reports an incomplete setup if the migration has not been applied yet.

To enable bulk date/type changes, run `005_bulk_entry_edit.sql` in Supabase SQL Editor after the earlier migrations. It creates a private audit table and an atomic edit function, without changing existing entries. Deploy the updated website/API and refresh the app. The API reports an incomplete setup if update 005 is missing.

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
6. Request staff access, approve one entry permission, and confirm the staff login can use only that action. Multi-entry remains owner-only.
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
5. Redeploy and test with a small photo. Users review extracted rows before saving; the extraction call itself does not write stock.

This calls [Gemini's image API](https://ai.google.dev/gemini-api/docs/image-understanding) directly, without Emergent. Images are sent to Google for processing and are not stored by this app. The upload limit is 4 MB, with a per-user scan limit. Poor images or service timeouts may require retrying or manual entry. If the API key is missing, the rest of the app continues to work.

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

In **History**, filter the list if needed, then choose **SELECT ENTRIES**. Tick Production, Purchase and Sale entries, or use **SELECT SHOWN** for eligible rows currently loaded (up to 500; this does not select hidden history). Choose **EDIT SELECTED**. Pick a new date with the calendar, choose Production/Purchase/Sale, or change both. Blank date and KEEP TYPE retain each entry's corresponding value. Choose **REVIEW CHANGES**, check the entry counts and net stock adjustment, then **CONFIRM CHANGES**. Cancel saves nothing. Changing History filters clears the selection.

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
| Photo scan reports Gemini quota, access or model errors | The app now distinguishes rejected keys, Google access denial, unavailable models, quota/rate limits and timeouts. Read the displayed message and Netlify's `api` function logs. Logs include only the upstream HTTP status and a safe reason code, without the key or image. |
| Refresh on a deep link returns 404 | Deploy from repository root so `netlify.toml` and its SPA rewrite are used. |
| Wrong “today” totals | Verify `APP_TIMEZONE=Asia/Kolkata` in the Functions environment. |
| Website loads but buttons fail | Inspect `/api` responses and Netlify function logs; deploying only `dist` omits the backend. |
| Database has paused | Resume the Supabase project and review the plan's inactivity/uptime terms. |

## Validation performed in this checkout

The web production bundle, frontend/server TypeScript checks, Netlify function packaging and automated embedded-PostgreSQL tests can run without your cloud accounts. The live Supabase Auth flow, real backup import, custom domain, live Google API and deployed Netlify environment require your project settings and remain deployment acceptance checks above.
