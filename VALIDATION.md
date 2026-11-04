# Migration validation

Validated locally on 2 November 2026, with photo-reader checks updated on 4 November 2026:

- `npm test`: **56 tests pass**. The tests execute the SQL migrations against embedded PostgreSQL (PGlite), and verify core stock arithmetic, transaction rollback, normalized grade identity, opening replacement, negative sale/remainder transfer, entry amendment/deletion, permission enforcement, forced password gating, session revocation, rate limits and denied browser access to privileged tables/functions.
- Background photo job tests cover prompt 202 responses without calling Gemini, verified polling identity, missing migration 006, trusted same-deploy dispatch, failed-dispatch cleanup, private owner-only results, one-time worker claims, revocation, quota limits, image deletion, stalled/expired jobs and denied browser grants. Mocked worker tests verify extraction results, duplicate invocations and transient retry versus terminal quota errors. A simulated clock verifies polling can complete after 100 seconds, recover from transient gateway errors and stop on terminal errors, revocation, cancellation or its deadline. No real photo was submitted to Google. Hosted Netlify background invocation and real phone scanning still require the deployment acceptance checks in section L of DEPLOYMENT.md.
- Bulk entry edit tests cover date-only preservation, all Production/Purchase/Sale conversion directions, exact signed stock changes, repeated edits, later deletions, stale/deleted selections, invalid dates/types/selections, excluded Opening/Transfer entries, deleted-product history, audit snapshots, full rollback on audit failure, permission/session/password gates, and denied direct browser access. HTTP routing checks verified identity and missing migration 005 using mocked Supabase responses. No live business entries were edited. The selection/review UI typechecks and builds; browser/phone acceptance still needs checking because browser automation is unavailable in this session.
- Merge tests cover signed/zero balances, a chosen destination with different size/grade, conserved category/grand/daily totals, preserved history labels, incoming/outgoing transfer amendments, stale confirmations, duplicate requests, validation, permission/session/password gates, and complete rollback when audit insertion fails. The HTTP route is checked with mocked Supabase responses, including missing migration 004. Live Supabase merges were not performed.
- Merge UI typechecks and builds. Automated browser interaction could not be run because the browser tool failed to initialize; target selection, scrolling and final confirmation still need a browser/phone acceptance check. Do not use real stock as disposable test data.
- The website's Date fields use browser date pickers alongside manual DD-MM-YYYY input on item entry, multi/single entry, amendments and History filters. This is a frontend change with no database migration. TypeScript/build checks cover the web component; actual browser/phone picker interaction still needs acceptance testing because browser automation is unavailable in this session.
- History migration 003 is tested against pre-existing backdated entries: transaction date sorts newest first, creation time and ID break ties, sorting precedes the result limit, item history uses the same order, totals/records are preserved, and rerunning the migration retains the order and restricted permissions. Existing production databases still need this SQL migration applied explicitly.
- Photo extraction tests mock Google's responses to verify image submission, row normalization, grade reference hints without fuzzy substitutions, wrapped JSON handling, rejected-key/access/model/quota messages, timeouts while reading the response body, incomplete or blocked responses, oversized row lists, and omission of keys/images from diagnostic logs. Live Google requests are not covered by these tests.
- Camera preparation sizing tests cover landscape/portrait 12 MP dimensions, no upscaling of smaller images, and invalid dimensions. The browser tool failed to initialize during the 4 November camera investigation, so real-browser JPEG decoding, EXIF orientation and a live phone-camera scan remain unverified. No real register photo was submitted to Google during these tests.
- The tests also verify CSV/XLSX parsing, numeric Excel export and A4 settings, migration normalization, checksum-related totals validation, atomic migration rollback, repeated-import refusal, and the API's use of verified Supabase identity rather than caller-supplied user IDs. Hosted Auth responses in the API tests are mocked.
- `npm run typecheck`: server and frontend TypeScript pass.
- `npm run build`: Expo exports the browser production bundle into `frontend/dist`.
- `netlify functions:build --src netlify/functions --functions .netlify/functions`: function packaging passes.
- The generated function manifest marks `photo-scan-background` as `invocationMode: background` and `photo-cleanup` with hourly schedule `0 * * * *`.
- Local Netlify `/api/health`: HTTP 200 with the expected Supabase-backend response.
- Local `/history` deep link: HTTP 200.
- Browser checks: login renders, OWNER selects email/password, empty owner submission shows validation, and REQUEST ACCESS opens the staff request form. Checked the login at desktop and 390 × 844 phone size. Actual credentials were not entered.
- No Emergent auth/service URLs or integration package references were found in the production web bundle or new Netlify source.
- Python export script compiles successfully.

Not yet validated against the user's cloud resources:

- Real Supabase Auth login, token refresh, staff signup/approval/reset and account recovery.
- Importing the user's real backup and comparing it with the running original app.
- Actual Netlify hosted deployment, production secrets, DNS and HTTPS.
- Direct Gemini image extraction using the user's key and quota.

Those require the user's accounts, configuration and data. Complete the acceptance steps in [DEPLOYMENT.md](DEPLOYMENT.md) before canceling the original hosting.
