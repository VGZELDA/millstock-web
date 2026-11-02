# MillStock — PRD

## Original problem statement
Mobile app: stock list of steel flat products of a rolling mill, of various sizes and grades, having weight in metric tons, adding daily production and subtracting sale, and giving an option to transfer remaining weight after sale to either end cutting or under/over size category.

User choices: Emergent-managed Google login, no AI, default design (industrial / brutalist light, orange accent).

## Architecture
- Expo Router app (tabs: Stock, History, Profile; Add Product modal; Item detail /item/[id])
- FastAPI + MongoDB. Collections: users, user_sessions, stock_items (size+grade+category unique), transactions
- Atomic weight updates ($inc pipeline with $round), conditional on enough stock

## Implemented (2026-06)
- Google sign-in with gate, logout
- Stock list per category (Main / End Cutting / Under-Over Size) with totals, today's production/sale, search, grade chips
- Add product (thickness x width x optional length, grade, category, opening stock)
- Item screen: production (+), sale (−) with option to transfer the remaining weight to End Cutting or Under/Over, manual transfer, item history, delete
- Global history with type filters; profile with stock summary
- (Iteration 14) DD-MM-YYYY date format everywhere (display + input; API stays ISO). Grade dropdown while typing on Add/Amend Product, Import photo rows, Multi Entry (spaces/dots ignored)
- (Iteration 12) Bug fix: photo opening-stock save no longer blocked by client validation (valid rows saved, bad rows kept for fixing). History filters (date range + quick ranges, category, grade, size) with per-type totals on chips (GET /api/transactions/summary)
- (Iteration 11) Opening stock via photo on Import screen (AI reads size/grade/MT/category → editable rows → POST /api/stock/import-rows, replace logic)
- (Iteration 10) Multi-select on Stock list (SELECT TO MOVE / long-press) → move full balances of many items to another category in one step (POST /api/stock/transfer-bulk)
- (Iteration 9) Negative stock can be moved between Main / End Cutting / Under-Over (transfer & sale-remainder); blank transfer = full balance (any sign)
- (Iteration 8) Read entries from photo (Gemini 3 Flash via Emergent LLM key, POST /api/entries/extract) → fills Multi Entry rows, type and date for review
- (Iteration 7) Multi Entry rows: type size (width x thickness) + grade with live dropdown suggestions; unknown combos auto-create Main products; NaN/Infinity rejected (422)
- (Iteration 6) Multi Entry sheet: many sizes in one sheet for production / purchase / sale (POST /api/entries/bulk); real-date validation; local default date
- (Iteration 5) One-tap A4 PDF stock statement (expo-print + share sheet for WhatsApp; web prints via iframe); entries of deleted products can be deleted
- (Iteration 4) Edit/Delete buttons side by side on item screen, entry rows, amend screen
- (Iteration 3) Import opening stock from Excel/CSV (Size "width<sep>thickness", Grade, Weight MT, optional Category; length ignored);
  existing size+grade+category gets weight REPLACED; logged as "opening" entries (deletable); skipped rows reported
- (Iteration 2) Purchase entries add to stock; sales/dispatch may exceed stock (negative balance allowed);
  size shown width x thickness x length; amend/delete product; amend/delete any entry (stock auto-adjusted)

## Backlog
- P1: Export stock / daily report (PDF/Excel), date-range reports
- P1: Edit product size/grade; undo last transaction
- P2: Roles (admin vs operator), low-stock alerts, party/customer on sale

## Update (Oct 2026): Single-page PDF + grade/size ordering
- GET /api/stock now sorts grade (case-insensitive) → width → thickness → length ascending; Stock screen + PDF use this order.
- PDF flows rows into 1–4 columns and auto-zooms so the whole statement fits on ONE A4 page; a thick line separates grade groups.
- Grades matched by grade_key (uppercase, letters+digits only) everywhere: create, edit, import, bulk entry, filters, search. Existing spelling is reused. Startup migration normalize_grades merged duplicate items (backup: backup_stock_items_premerge / backup_transactions_premerge).
- PDF: no serial no.; top tiles with Main / End Cutting / Under-Over totals + grand total; only Main items listed.
- PDF: party/brand grades (no digit, not in metallurgical letter-grade allowlist in stock-pdf.ts) listed last, no heading.
- PDF: Main sizes with zero balance are hidden (negatives still shown).

## Update: Phone sign-up, owner approval, 11 permissions (Phase 1 DONE)
- users: role admin|staff, status pending|approved|rejected|removed, perms[], phone, password_hash (bcrypt), must_change_password. Existing Google users migrated to admin. New Google accounts refused when an admin exists.
- Endpoints: /auth/signup, /auth/login (5 fails → 15 min lock), /auth/change-password, /admin/users..., /catalog. All stock/txn routes enforce perms via need().
- Frontend: login phone form, request-access, change-password (forced after reset), people (requests/people), person/[id] ticks; tabs/buttons hidden by perms; Entry home when no view_stock.
- Phase 2: name on every entry + by-person filter/totals. Phase 3: activity log + second owner.
- Multi entry (many rows + photo scan) is OWNER ONLY. Staff get a one-entry form (same bulk-entry screen, single row, no photo); server rejects >1 row for staff; /entries/extract needs opening_import.
- PDF REPLACED by Excel: GET /api/stock/export.xlsx (perm export_pdf, label "Export stock Excel"); bold black text, full grid borders, gray headers, summary on top, Main sizes in 1-4 side-by-side blocks, zero hidden, party grades last, A4 fit-to-one-page with gridlines. Frontend src/utils/stock-excel.ts (web download / native File.downloadFileAsync + share). stock-pdf.ts removed.
- Entry dropdowns: compact 40px rows, max height 160 with inner scroll; balances shown to all inputters (size option MT; grade option = MT of typed size or whole grade). /catalog now includes weight_mt.
- Dropdowns: 62% width (size left, grade right) leaving free space to scroll page; max 3 rows; options use onPress (scroll no longer picks); blur delay 400ms. Selected size+grade shows black 'STOCK X MT · Category' badge for everyone.
- Opening stock for End Cutting / Under-Over without size/grade: blank size rows in those categories become one lump item (0x0, grade MIXED, label 'Mixed sizes'); Import Stock screen has 'TOTAL ONLY' fields (replace semantics).
- Stock screen hides zero-balance items (useQuery select); entry suggestions still include them.
