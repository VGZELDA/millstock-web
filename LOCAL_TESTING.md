# Local verification: Changes 1–5

These changes were reviewed locally. The user requested release on 10 November 2026. The isolated preview below remains available for verification; production activation requires the updated Netlify deploy plus Supabase migrations 008 and 009. Remote migrations are applied separately, as described in DEPLOYMENT.md.

## Start the isolated preview

From `D:\stock-list-main\stock-list-main`, run:

```powershell
npm.cmd run preview:duplicates
```

Open **http://localhost:8082**. If the preview is already running, open that address without starting a second instance.

Choose **OWNER** and sign in with **owner@preview.local** / **preview-only**. For a staff test, choose STAFF and use **9876543210** / **preview-only**. These are disposable preview accounts.

The script runs the real SQL migrations against temporary, in-memory PostgreSQL and overrides the frontend API/Auth URLs with loopback addresses. It does not load real server credentials, contact Supabase/Google, or edit `.env` files. No Supabase migration or API key is required for this preview. Photo processing is disabled here, but photo-extracted rows use the same entry-save path as typed rows in the real app. The login screen may still load its public background image.

Fresh sample data includes today's Production entries for **1250x8, EN31, 1.250 MT** and **2.500 MT**, plus **1500x10, EN8** stock. There is also a distinct **1250x8x6000, EN31** item with **1.250 MT** Production for length-specific checks. Restarting the command resets all sample changes. Ctrl+C stops an instance started from your terminal. The normal `npm run dev` uses your existing Supabase configuration; use this isolated command while the connected project is unverified.

## Change 1: duplicate entry warning

Matching uses **date + Production/Purchase/Sale type + recorded dimensions/grade/category + weight rounded to the app's three MT decimals**. Note and operator do not affect matching. Grade case, punctuation and spaces are normalized. Both saved entries and later identical rows in the new batch are checked. Opening imports, stock transfers and edits to historical entries are outside this change.

1. Open **1250x8 / EN31** from Stock. Add Production of **1.250 MT**, leaving today's date. Choose **ADD PRODUCTION**. A duplicate warning must appear before anything is saved.
2. Choose **DISCARD**, then **CONFIRM CHOICES & SAVE**. The quantity must remain unchanged, with a message that nothing was saved.
3. Repeat and choose **KEEP**. The quantity must increase by exactly **1.250 MT**, with one additional history entry.
4. On **MULTI ENTRY**, enter two rows of **1250x8 / EN31 / 1.250**, plus one **1500x10 / EN8 / 4.000** row. Save. The warning must show both existing duplicates and that the second row repeats an earlier row in this submission.
5. Choose KEEP for one duplicate and DISCARD for the other. Confirm. Only the kept duplicate and the unique row should save: **5.250 MT** total added, with two new history entries.
6. Try **BACK TO FORM** from a warning. All typed data must remain and nothing should save.
7. Changing only the note must still warn. Changing date, type, weight or item to a combination not already saved should save normally.

Each warning needs an explicit Keep/Discard choice. Another user's newly matching saved entry, or changed submission data, invalidates the confirmation and requires a fresh review. All accepted rows save atomically. Discarding a single Sale also prevents its optional remainder transfer. Warnings never create products or modify stock/history. Matching uses recorded labels even if an old product was deleted/recreated or its history was remapped by a merge.

For the eventual release, **008_duplicate_entry_review.sql** and the updated frontend/API must be deployed together. The draft migration is prepared but has not been applied to the remote database.

## Change 2: Sign Out in the Stock header

1. Open **http://localhost:8082** and sign in with the preview credentials above.
2. On Stock, confirm **SIGN OUT** appears before **IMPORT** and **EXCEL**. The header wraps on narrow screens so actions remain reachable. Import/Excel retain their existing permission checks.
3. Press **SIGN OUT**. You should return to Login. Refreshing the page must keep you signed out; you can sign in again using the same preview account.

The button uses the existing Profile sign-out flow, including session revocation and clearing local authentication. Profile's Sign Out remains available. This change requires no database migration or new environment variable.

## Change 3: remove Select Shown from History

1. Sign in to the isolated preview and open **History**.
2. Choose **SELECT ENTRIES**. Confirm the toolbar shows the selection count and **EDIT SELECTED**, with no Select Shown button.
3. Tick individual Production/Purchase/Sale entries. Confirm the count updates and **EDIT SELECTED** opens the existing bulk date/type editor. Cancel the editor to leave the sample data unchanged.

The individual checkboxes and Cancel Selection remain available. This change requires no database migration or environment changes.

## Change 4: reset page state when navigating away

History, Profile, entry/product/import/amendment forms, People/person details and login/access/password pages mount fresh on return. Navigation containers, authentication and the shared query cache remain intact. Route parameters still provide the initial defaults (for example, an Add Purchase link opens Purchase, and an amendment opens the saved record's fields). Stock keeps its scroll position and filters while clearing bulk selection when you leave.

**Unsaved form input is discarded when you leave the page.** Saved records and your sign-in are retained. Opening/closing a dialog within the same page or switching browser windows does not count as leaving that app page. Photo/pending-review cleanup also runs when its page is left.

1. On Stock choose a grade, type a search and select an item. Go to History and back. Confirm the filters are retained and selection mode is off.
2. Scroll Stock, go to History and return. Confirm the list stays at the same place. Open a visible item, edit it, and return to Stock. Confirm the updated item appears and the list stays near the same row. Use a narrow browser window if the sample stock list fits without scrolling.
3. On History choose Production, open Filter, set a date range/grade/size and tick an entry. Leave for Stock and return. Confirm All types, no filters or selections, and the filter panel closed.
4. On an item page type an unsaved weight, note and different date. Open one of its history entries with Edit, then close the amendment screen. Confirm the item-entry fields are empty, its date defaults to today and stock is unchanged. Do not press Save during this check.
5. Scroll History down, leave and return. Confirm it starts at the top. Pages should still open the intended route when using Back, and you should remain signed in.

This change requires no database migration or environment settings.

## Change 5: interchangeable size separators

1. On Stock search `1250x8`, `1250-8`, `1250/8`, then `1250 8`. Each should find the same short and long example items. Searching with two dimensions can include all matching lengths; their saved identities remain distinct.
2. Search `1250-8-6000`. It should find only **1250 x 8 x 6000 mm**. Replacing separators with spaces or `/` must give the same result. `8x1250` must not match a reversed `1250x8` item.
3. Open Multi Entry and type `1250 8` with grade EN31. Suggestions must show the short and long sizes, with length visible. The exact typed two-number size's balance must refer to the short item.
4. Change the size to `1250-8-6000`, weight to `1.250`, grade EN31, with today's Production date. Saving must warn about the existing **long** size. Back to Form cancels without saving. A two-number entry must not be silently assigned to the long item.
5. On History → Filter, try the same separator variants in Size. They must find the same entries. Decimal values such as `1250.5-8.5` retain their decimal points and their written order.

CSV/XLSX and photo-result normalization have automated coverage. Ordinary entries/imports now preserve a third dimension instead of discarding it; blank mixed-size opening totals remain supported. Photo processing is disabled in this isolated preview. Production needs migration **009_consistent_size_matching.sql** after 008; neither migration has been applied to the remote project by this local work.


## Add tab: entries and products

Open http://localhost:8082 (start `npm.cmd run preview:duplicates` if needed). This isolated preview uses disposable sample data. Owner: `owner@preview.local` / `preview-only`; staff: `9876543210` / `preview-only`.

1. On Stock, confirm the floating Multi Entry and Add Product buttons are gone. Bottom navigation should read Add, Stock, History, Profile for the owner.
2. Click Add. Entries is selected, with the existing multi-row form, date picker and photo controls. Switch to Add Product to see the original product form. The bottom bar stays visible in both modes.
3. Type an unsaved field, switch modes and return. The form should be blank. Leave Add for another tab and return: Entries should be selected with fresh rows and today's date.
4. Save a typed entry with a unique weight, then check Stock and History. Save a new product via Add Product and check Stock (enable Show Zero if its opening weight is zero). After saving, the current form clears for another entry/product.
5. Try today's Production / `1250x8` / EN31 / `1.250`. The duplicate review must still open. Back to Form must keep the draft; Discard must not increase stock.
6. Sign in as preview staff. Add must show Entries only, without Add Product or Import. Existing Production/Purchase/Sale permissions still apply. With a product-only account, Add opens Add Product directly and Stock is hidden unless View stock is granted. With no creation/import permissions, Add is hidden.
7. Open an existing product's edit screen from its detail page. It must still show the saved values and Save Changes, separate from the new-product form.

Photo extraction is disabled in this isolated preview. This navigation change requires no additional Supabase migration or Netlify environment variables. It is committed locally and will only become public after an explicitly requested push and Netlify deployment.


## Weight Loss in an item's Move options

The isolated preview applies migrations automatically when started. If it was already running before this change, stop it with Ctrl+C and restart `npm.cmd run preview:duplicates`. Open http://localhost:8082 as the preview owner (`owner@preview.local` / `preview-only`). All sample changes disappear when the preview restarts.

1. Open `1250 x 8 mm` / EN31 from Stock. Select **Move**, then **Weight Loss**, to the right of Under/Over Size.
2. Enter `1.000` MT, check the date, optionally add a note, then click **Record Weight Loss**. From a fresh preview the item's 23.750 MT becomes 22.750 MT.
3. Go back to Stock: total 45.000 MT becomes 44.000 MT. End Cutting and Under/Over Size remain zero; no Weight Loss stock category or destination item is created.
4. Open History and select **Weight Loss**. Confirm the entry shows a minus weight, date, source item and note. With Amend/delete permission, changing the loss to 0.500 MT restores 0.500 MT; deleting it restores the remaining loss.
5. Enter `-1.000` MT to add 1.000 MT back. History should show a `+1.000` stock change. A positive loss greater than the current balance can leave stock negative. Zero is rejected. Leaving weight blank uses the full balance.
6. Repeat the same date/item/weight loss: the Keep/Discard duplicate warning must appear. Cancel or Discard must not deduct stock again. Keep records another loss if stock is sufficient.

Production activation for signed losses needs **011_signed_weight_loss.sql**, applied after migration 010 in Supabase SQL Editor, plus the new Netlify frontend deployment.

## Miss Roll opening stock

Restart `npm.cmd run preview:duplicates` to load migration 013. In the local preview, open **Import**, enter `2.500` in **Miss Roll MT** beside **Under/Over MT**, and select **Save Totals**. Return to **Stock → Miss Roll** and verify the `2.500 MT` mixed-size item and the increase in total stock. Import `4.000` into Miss Roll and check that it replaces `2.500`.
