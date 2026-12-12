# Cashmemo Web Parity Report — Round 3 (Phases 20–27)

- **Android Spec Reference:** `https://github.com/decentyogi/Vishal_Nurshri_Cashmemo.git` (`abc4082`)
- **Web Repository Branch:** `parity-v3` (Phases 20–27 implemented in order; commits below)
- **Visual Design Policy:** Preserved `#8B1527` maroon and `#F8F5F0` cream chrome while replacing the bill preview/print/export pipeline with a single literal Canvas port of `BillDocumentRenderer.kt` and porting Dec 1–4 reliability & UX improvements.

---

## 1. Commit Progression (Phases 20–27)

| Commit | Phase | Summary |
|---|---|---|
| `543656f` | Phase 20 | Vendored offline `BillSans` (Roboto) + `BillDeva` (Noto Sans Devanagari) `.woff2` fonts in `fonts/`, `css/billfonts.css`, and `scripts/vendor_fonts.mjs`. |
| `fba7934` | Phase 21 | Installed verbatim Canvas `BillDocumentRenderer` port (`js/billRenderer.js`), render fixture harness (`tools/render_bill_fixtures.cjs`), and unit tests (`tests/js/billRenderer.test.mjs`). |
| `5037ad4` | Phase 22 | Wired live preview, A4 `#billPrintSheet` `@media print`, async JPEG & PDF export to the single Canvas renderer; removed obsolete HTML `.cashmemo-slip` styles. |
| `085d835` | Phase 23 | Verified bill layout metrics, Hindi conjunct rendering, ₹ glyph fallback, offline behavior, and multi-page output in headless Chrome. |
| `88dcac7` | Phase 24 | Symmetric half-up `round2` (`-0` normalized), CSV injection guard & 14-column Sales CSV, single `CustomerMatcher` path everywhere, double-tap save guards, validated atomic restore (`v1–v7`) with counter bump, collision-proof `hex8` IDs, AI parser numeric guard, and Central Sync `JOIN` local-newer-wins upsert. |
| `d12ac2f` | Phase 25 | `DraftStore` (`js/draftStore.js`) across 10 keys, 500 ms debounced writes, 30d/+7d expiry cleanup, lifecycle flush (`pagehide`/`beforeunload`/`visibilitychange`), startup restoration, `↺ Draft Restored` / `Discard` inline chips, and shared `"Discard Changes?"` dialog. |
| `a5ee97b` | Phase 26.1 | Device-local `Appearance` (`js/appearance.js`): 80%–200% scaling (`5%` step) + `Follow Browser`, lazy-loaded 5 Devanagari UI fonts (`css/uifonts.css`), custom `.ttf/.otf/.woff2` IndexedDB upload + SFNT `cmap` Devanagari check. |
| `cf763d8` | Phase 26.2 | Title Case normalization (`js/uiText.js`) applied across buttons, headings, tabs, chips, and dialogs while skipping prose sentences, placeholders, Hindi, and bill text. |
| `d076ba2` | Phase 26.3 | Collapsible filter panels (`js/panelsLogic.js`) on History, Ledger → Customers, and Ledger → Plant Rates with `sessionStorage` persistence, `>= 44 px` chevron toggle buttons, and active filter dot badges. |
| `HEAD` | Phase 27 | Font-picker render-sequence fix (`js/app.js`), static codebase sweeps, full automated & Chrome E2E verification, `README.md`, and this report (`docs/PARITY_V3_REPORT.md`). |

---

## 2. Part A — Unified Bill Renderer Parity & Known Accepted Limits

### Verification Observed (Headless Chrome)
- **Single Pipeline:** Preview (`#slipPreviewContainer canvas.bill-page-canvas`), `#btnPrintPreview` / `Ctrl+P` (`#billPrintSheet` full-bleed A4 `@media print`), `CashMemo_<no>_P<page>.jpg` / `OrderMemo_<no>_P<page>.jpg`, and `CashMemo_<no>.pdf` / `OrderMemo_<no>.pdf` all render from `window.CashmemoBillRenderer` at logical `1800 × 2546` (export `2200 × 3111`).
- **Classic Nursery Bill (15 items/page):** Double maroon border, top-left flower & top-right sprout emblems, Hindi shop title flanked by flowers, English shop name in parens, 2 bold address lines, tagline, rule, tinted oval `नं०` + `Page n/N` box, table header (`क्रम.`, `सामग्री / पौधे का विवरण`, `संख्या`, `दाम (दर)`, `रू०`, `पै०`), sprout watermark, `आगे ले जाया गया (Carried Over P2) :-`, `शब्दों में:` amount in words, totals & payment settlement block, Paid / Balance Due stamp badge, final-page UPI QR block, `Digitally Signed` box, thanks note, and `हस्ताक्षर (Authorized Signatory)`.
- **Modern Receipt (16 items/page):** Thin border, `CASH MEMO` / `ORDER MEMO`, optional `GSTIN`, `Page n/N`, centered bilingual shop title, tagline, address/phone line, bold memo/date row, boxed customer line, `# | Item / Plant Description | Qty | Rate | Amount` pale-pink header, `In Words`, Paid/Due stamp, final-page UPI QR block (`Amount: ₹ ...`), totals column, thanks note, and `For <SIGNER>`.
- **Typography & Offline Guarantee:** `BillSans` (`Roboto`) renders Latin & `₹` (`latin-ext`), `BillDeva` (`Noto Sans Devanagari`) renders Hindi conjuncts (`क्र`, `श्र`, `र्स`, `ट्ट`), zero remote requests occur, and print/JPEG/PDF await `ensureFontsLoaded()`.

### Accepted Limits (Not Modified)
1. **Devanagari Line Metrics:** Emulated in `js/billRenderer.js` via `DEVA_ASC = 1.069` and `DEVA_DESC = 0.293` em.
2. **Indian Digit Grouping:** Assumes parity with Android's ICU `DecimalFormat` (`12,34,567.50`).
3. **Checkmark & Arrow Glyphs:** `✓` and `→` are drawn as vector shapes because they are absent from the subset `.woff2` fonts.
4. **QR Mask Pattern:** Web UPI QR uses identical URI encoding (Java `URLEncoder` rules), ECC level `M`, and quiet zone; internal mask patterns may differ from ZXing while scanning identically.
5. **PDF Format:** Web PDFs embed lossless/high-quality `2200 × 3111` JPEG pages on A4 (`595.28 × 841.89 pt`), whereas Android draws vector PDF commands.

### Flagged Intentional Exception
- **`BILL_DEFAULTS` in `js/billRenderer.js`:** Retains Vishal Nursery's default printed fallback strings (Hindi/English shop name, address, tagline, footer note, signer) strictly when the corresponding `settings` fields are blank—mirroring Android's `BillDocumentRenderer.kt`. All UI forms, API responses, and storage remain blank by default.

### Items Left For Owner Verification
- **Mozilla Firefox:** Not installed in the test environment (`C:\Program Files\Mozilla Firefox\firefox.exe` absent), so print preview and rendering in Firefox should be spot-checked by the owner.
- **Native App Exports Comparison (`tests/reference/`):** `tests/reference/` (`classic.jpg`, `modern.jpg`) was absent in this workspace, so visual comparison was verified against the owner-supplied `docs/bill_reference/` fixtures (`media_...` renders matched); final side-by-side comparison against fresh native phone exports is left to the owner.

---

## 3. Part B — Dec 1–4 Changes & Title Case Audit Table

### Phase 24–26 Summary
- **Phase 24:** Symmetric half-up `round2` (`cashmemo_domain.py` & `js/domain.js`), CSV injection escaping (`escapeCsvCell` on text columns only; raw numeric decimals), strict single `CustomerMatcher` path across all modules, async save double-tap guards, all-or-nothing validated Backup restore (`v1–v7`) with exact error strings and `max + 1` counter bumps, collision-proof `<prefix>_<epochMs>_<hex8>` IDs, AI parser numeric fallback handling, and Central Sync `JOIN` local-newer-wins `UPSERT` queueing.
- **Phase 25:** 10-key debounced `DraftStore` with secret stripping (`SETTINGS_FORM` never saves `geminiApiKey` / Firebase secrets), 30-day / +7-day expiry purge, startup restore of view/tabs/editor/dialogs, `↺ Draft Restored` chip + `Discard`, and `"Discard Changes?"` dialog (`Keep Editing` / `Discard`).
- **Phase 26:** Device-local `Appearance` (`cashmemo.appearance.v1`, excluded from `/api/settings` and `/api/backup`, zero extra font loads on `Default (System)`), 5 offline Devanagari UI fonts, custom `.ttf/.otf/.woff2` IndexedDB import, Title Case UI normalization, and collapsible filter panels (`Show Filters`/`Hide Filters`, `Show Customer Filters`/`Hide Customer Filters`, `Show Plant Rate Tools`/`Hide Plant Rate Tools`).

### Curated Title Case Conversions (`index.html`, `js/app.js`, `js/sync/syncUiHelpers.js`)

| Area | Before | After |
|---|---|---|
| Review Editor | `Expected Delivery (optional)` | `Expected Delivery (Optional)` |
| Review Editor | `Paid (blank = full)` | `Paid (Blank = Full)` |
| Review Editor | `Advance Paid (optional)` / `Order Note (optional)` | `Advance Paid (Optional)` / `Order Note (Optional)` |
| Review Banner | `Keep mine` / `Load their version` | `Keep Mine` / `Load Their Version` |
| Customer Profile | `Recalculate from bills` | `Recalculate From Bills` |
| Customer Profile | `Create New Bill for this Customer` | `Create New Bill For This Customer` |
| Receive Payment / Modals | `Note (optional)` / `Category (optional)` / `Payment Note (optional)` | `Note (Optional)` / `Category (Optional)` / `Payment Note (Optional)` |
| Plant Rates Toolbar & Empty State | `Scan list`, `Take photo`, `Choose image`, `Paste AI text`, `Name style:`, `As written`, `Scan a list`, `+ Add manually` | `Scan List`, `Take Photo`, `Choose Image`, `Paste AI Text`, `Name Style:`, `As Written`, `Scan A List`, `+ Add Manually` |
| Plant Rates Sort | `Sort: A to Z` / `Recently updated` / `Price low to high` / `Price high to low` | `Sort: A To Z` / `Recently Updated` / `Price Low To High` / `Price High To Low` |
| Rate Import Review | `Select all` / `Select none`, `Add new + update existing` / `Add new only`, `More options`, `Replace all plant rates (destructive)`, `Save N plants` | `Select All` / `Select None`, `Add New + Update Existing` / `Add New Only`, `More Options`, `Replace All Plant Rates (Destructive)`, `Save N Plants` |
| History | `Filter by Calendar Date` | `Filter By Calendar Date` |
| Scan & Settings Chips | `English only` / `Hindi only` | `English Only` / `Hindi Only` |
| Settings Sections | `Shop & bill`, `AI scanning`, `Central sync (Firebase)`, `Server & sync`, `Backup & restore` | `Shop & Bill`, `AI Scanning`, `Central Sync (Firebase)`, `Server & Sync`, `Backup & Restore` |
| Settings Labels & Actions | `Default UPI note (optional)`, `GSTIN (optional, 15 characters)`, `Share data between my devices`, `Recalculate all customers from bills`, `Unsaved changes`, `Keep editing` | `Default UPI Note (Optional)`, `GSTIN (Optional, 15 Characters)`, `Share Data Between My Devices`, `Recalculate All Customers From Bills`, `Unsaved Changes`, `Keep Editing` |
| Notes & To-Do | `+ Date line`, `Task description *`, `Due Date (optional)`, `Customer (optional)`, `Quick Reminder from Pending Order` | `+ Date Line`, `Task Description *`, `Due Date (Optional)`, `Customer (Optional)`, `Quick Reminder From Pending Order` |
| Share & AI Paste Dialogs | `A4 Multi-page`, `Print dialog`, `Preview prompt` | `A4 Multi-Page`, `Print Dialog`, `Preview Prompt` |
| Central Sync UI | `Off — local device only`, `On — sign in required`, `Sign in & connect`, `Sign out`, `Sync now`, `First-time setup…`, `Duplicate number`, `Pending sync`, `Needs attention`, `Keep as is`, `Choose new number`, `Share anyway`, `Number not confirmed yet`, `Upload this device as starting data`, `Download & merge with cloud` | `Off — Local Device Only`, `On — Sign In Required`, `Sign In & Connect`, `Sign Out`, `Sync Now`, `First-Time Setup…`, `Duplicate Number`, `Pending Sync`, `Needs Attention`, `Keep As Is`, `Choose New Number`, `Share Anyway`, `Number Not Confirmed Yet`, `Upload This Device As Starting Data`, `Download & Merge With Cloud` |

*(Sentences, Hindi phrases, placeholders, status descriptions, and printed bill strings were intentionally left unchanged.)*

---

## 4. Phase 27 Verification Results

- **Python Test Suite (`pytest -q`):** `46 passed, 0 failed` (`test_phase1_customers.py`, `test_phase2_rates.py`, `test_phase8_sync_and_safety.py`, `test_phase10_domain.py`, `test_phase11_api_v7.py`, `test_phase12_orders.py`, `test_phase13_payments.py`, `test_phase15_notes.py`, `test_phase24_audit.py`).
- **Node.js Test Suite (`node --test` over `tests/js/*.test.mjs`):** `90 passed, 0 failed, 0 skipped` across 16 files (`appearance`, `audit`, `billRenderer`, `domain`, `draftStore`, `history`, `notes`, `orders`, `panels`, `parity17`, `payments`, `review`, `sync_lww`, `sync_numbering`, `sync_ui`, `titlecase`).
- **Static Codebase Sweeps:**
  - `slip-` / `cashmemo-slip`: `0` hits
  - External CDN links (`fonts.googleapis`, `cdn.jsdelivr`, `unpkg.com`, `cdnjs.cloudflare`): `0` hits
  - Legacy 4-char random IDs (`substring(2, 6)`): `0` hits
  - Inline phone comparisons bypassing `CustomerMatcher` (`phoneNumber ===`, `customerMobile ===`): `0` hits
- **Headless Chrome E2E (`verify_phase27_e2e.py`, isolated Flask `DATA_DIR`):** Verified zero UI font requests on default boot, canvas preview rendering, collapsible panel defaults + dot badges + `sessionStorage` retention, Title Case Settings headers, Appearance `110%` scale + lazy-loaded `Vesper Libre` persisting across reload while staying excluded from `exportFullBackup()`, `DraftStore` reload restore + discard, `0` JS exceptions, `0` console errors, and `0` external URLs.
