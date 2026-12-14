# Cashmemo AI Web

Offline-capable web billing, Order Memo management, Payments-ledger reconciliation, plant rate catalog, Notes & To-Do planner, AI rate/bill scanning, LAN REST sync, and optional Firebase Central Sync — built to match the native Android app ([`Vishal_Nurshri_Cashmemo`](https://github.com/decentyogi/Vishal_Nurshri_Cashmemo)) feature-for-feature while keeping the maroon & cream paper-slip design.

---

## Core Behavior & Features

### 1. Cash Memos, Order Memos & Review Editor
- **Dual Document Series (`CASH` | `ORDER`):** Switch between **Cash Memo** (`nextMemoNumber`, default `1001`) and **Order Memo** (`nextOrderNumber`, default `101`) from the sticky editor pill. Orders never affect customer ledgers, Sales KPIs, or Sales CSV exports.
- **Order Lifecycle & Delivery:** Orders support optional **Expected Delivery** (`dd/MM/yyyy`), `Pending` / `Delivered` / `Cancelled` status chips, Advance Paid (`""` = `0`), and one-tap **Deliver ->** conversion into a new linked Cash Memo (`linkedMemoId`).
- **Pointer Drag-Reorder & Active-Row Identity:** Drag item rows in place with edge auto-scroll or reorder the active row via `Alt + ArrowUp` / `Alt + ArrowDown`. Expanded accordion focus follows each row's ID across reorder, clone, and delete actions.
- **Retail | Wholesale Tiering:** Pinned header tier toggle re-prices linked non-custom rows while preserving custom price overrides, displays missing-tier hints (`No wholesale/retail rate saved yet`), allows tier-specific quick rate saving, and auto-applies a customer's remembered tier from prior bills.

### 2. Customer Ledger, Carry-Forward (`RollForward`), Payments & Photos
- **Explicit Customer Profiles:** Saving, editing, or deleting a bill never auto-creates customers. Customers are added only via **Ledger -> Customers -> Add Customer** or the **`+ Add`** pill in the Review screen.
- **Unified Carry-Forward & Ledger Calculator (`cashmemo_rollforward.py`, `cashmemo_ledger.py`, `js/rollForward.js`, `js/ledger.js`):**
  - Strictly guarantees **`Billed - Paid == Outstanding`** (`totalPaid = round2(max(0, Billed - Outstanding))`), breaks equal-timestamp ties using numeric memo numbers, and never shows `"Fully Paid"` when balance due `> 0.009`.
  - Kotlin-exact `HALF_UP` shortest-representation `round2` across Python & JS (verified across 300,000 seeded values and shared `ledger_vectors.json` / `ledger_vectors.jsonl` fixtures).
  - One shared **`RollForward`** rule drives open-bill allocation (`PaymentAllocator`), Customer Profile cards (`"Carried To #N"` / `"Carried forward into #N"`), History filters (`Pending Due` / `Paid`) & badges, Dashboard KPIs (`computeAcrossMemos`), and Sales CSV exports (`BalanceDue = 0`, `Status = "Carried To #N"`). Order Memos are strictly excluded.
  - **Self-Repair:** At server start-up (`ensure_data_files()`), browser boot (`repairInconsistentLocal()`), and post-backup-restore, customers whose stored summary violates the ledger rules are repaired atomically without rewriting consistent rows.
- **Redesigned Customer Card, Profile & Per-Bill Payment w/ Undo (`js/customerUtils.js`):**
  - Customer list cards render a 36 px circular avatar (`photo`, `initialsFor(name)`, or person silhouette), due red left accent, `"Due"` / `"Settled"` status pills, sticky note row, and a top-right `⋮` **More Options** menu (`Delete Customer`).
  - Full-height/sheet Customer Profile displays a 56 px avatar + 22 px camera badge, `Outstanding Due` + **`Recalculate From Bills`** + **`Billed`** / **`Paid`** stat tiles, **`Create New Bill For This Customer`**, collapsed-by-default **`Payments (N)`** accordion (with payment delete + balance recalculation), **`Billing History (N)`** cards, and a profile-internal **Snackbar**.
  - Per-bill **Receive Payment** button appears only on actively due bills (`!carried && effectiveDue > 0.009`), opens **`Mark Bill #N As Paid?`** with idempotent `paymentId` (`pay_<ms>_<6hex>`) via `POST /api/customers/<id>/receive-payment`, live decimal validation (`<= billDue`), `Saving…` double-tap lock, and a 10 s **Undo** snackbar (`DELETE /api/payments/<id>`).
- **Customer Photos (`256×256` JPEG ≤ 40 KB, EXIF/GPS Stripped):**
  - `CashmemoPhoto.processImage` center-crops and compresses picked/captured photos through a size/quality ladder down to `<= 40 KB` (`40,960` bytes) with EXIF/GPS stripped (preserving upright orientation).
  - Stored isolated from `customers.json` in `data/customer_photos.json` on the server and `localStorage['cashmemo.customerPhotos']` offline, paired with a 64-entry browser LRU cache (`peekCustomerPhotoDataUrl` / `getCustomerPhotoDataUrl`). Web lists fetch `/api/customers?includePhotos=0` to stay light, while `/api/backup`, Android legacy sync (`GET /api/customers`), and Central Sync include validated `photoBase64`.

### 3. Plant Rate Catalog & AI Import Review
- **Plant Rates (`PlantNameMatcher`):** Supports **Add Plant**, **Scan list** (Gemini Vision), **Paste AI text**, **Import/Export JSON & UTF-8 BOM CSV**, sorting, category filter chips, and merge policies.
- **Rate Import Review:** Classifies rows (`New`, `Will update`, `Duplicate in list`, `Name missing`, `Missing price`, `Check: wholesale higher than retail`), offers a collapsible photo comparison bar and `Swap W <-> R`, and gates `REPLACE_ALL` behind a two-step `"Replace All Plant Rates?"` confirmation.

### 4. History Sales/Orders Pager, PDF, JPEG & Print
- **Sales / Orders Tabs & Swipe Pager:**
  - **Sales:** `Today`, `This Month`, `Collected`, and `Due` KPIs (excluding carried-forward `previousDues`), status chips (`All`, `Due`, `Paid`), search across memo #, customer, date, and line items, calendar date filter, and collapsed-by-default `Sales on dd/MM/yyyy` date groups.
  - **Orders:** `Pending Orders` and `Overdue` KPIs, status filters (`All`, `Pending`, `Delivered`, `Cancelled`), overdue highlighting, and quick **Deliver ->** action.
- **Unified Canvas Slip Renderer & Exports (`BillDocumentRenderer`):** One offline Canvas renderer (`js/billRenderer.js`, fixed 1800×2546 logical pages using vendored `BillSans` Roboto + `BillDeva` Noto Sans Devanagari in `fonts/` + `css/billfonts.css`) drives the on-screen preview, `@media print` A4 sheets, 2200×3111 JPEG exports, and pure-JS A4 PDF exports (`js/pdfWriter.js`) for both Classic Nursery Bill (15 items/page) and Modern Receipt (16 items/page), with text wrapping/ellipsis, Indian digit grouping, rupee/paise columns, amount in words, Order Memo delivery/advance wording, and UPI QR (`js/qrcode.min.js`) honoring `settings.upiDefaultNote`.

### 5. Notes & To-Do Tab
- **General Notes:** Pinned-first sorting, search across title/body/customer name, `+ Date line` helper, and unsaved-edit leave guard.
- **To-Do Tasks:** Filter chips (`All`, `Pending`, `Overdue`, `Done`), 6 due-date buckets (`Overdue`, `Today`, `Tomorrow`, `Upcoming`, `No due date`, `Done`), **Quick Reminder** chips pre-filled from Pending Orders, and priority/due controls.

### 6. Gemini Vision Scan & AI Text Paste
- **Browser-Direct Gemini Client (`js/geminiService.js`):** Compresses photos on Canvas, detects Flash models (with quick preset chips in Settings and inside `#geminiKeyModal`), parses bills and rate lists into an editable review sheet, and stores the Gemini API key only in browser `localStorage` (`cashmemo_gemini_api_key_local`).

### 7. Optional Central Sync (Firebase — Off by Default)
- **Zero CDN, Disabled by Default:** Firebase SDK packages (`@firebase/app`, `@firebase/auth`, `@firebase/firestore`) are bundled offline into `vendor/firebase-sync.bundle.js`. When Central Sync is off (`syncEnabled = false`), zero network calls or listeners run.
- **Browser-Only Config & Safe Onboarding:** Firebase Web Config stays in browser `localStorage` (`cashmemo_central_sync_state_v1`) and is stripped before saving server settings. Supports Email/Password sign-in, dry-run record comparison, **Upload this device** / **Download & merge** (with automatic safety snapshot), atomic Firestore `meta/counters` & `claims/{series}_{number}` numbering transactions, LWW reconciliation (+24h future clamp), FIFO offline queue (`Pending sync` / `Duplicate number` badges), and conflict resolution.
- See [`docs/SYNC_WEB.md`](docs/SYNC_WEB.md) for setup details and [`docs/PARITY_REPORT.md`](docs/PARITY_REPORT.md) for full parity notes.

### 8. Draft Recovery, Device-Local Appearance & Collapsible Filter Panels
- **Persistent UI Drafts (`js/draftStore.js`):** Automatically debounces (500 ms) in-progress drafts to browser `localStorage` (`cashmemo.draft.*`) across navigation, editor, customer/plant/bill-payment-confirm/note/todo dialogs, immediate `saveNow` pending customer photo preview/remove confirmation (`customer_photo_pending`), AI scanner/rate-import dialogs, and settings (strictly stripping secrets); retires `settle_due` (`readSettleDue()` always returns `null`); expires drafts after 30 days or +7 days future skew, flushes synchronously on `pagehide`/`beforeunload`/`visibilitychange`, surfaces an inline `↺ Draft Restored` chip with `Discard`, preserves `pendingPaymentId` across reloads inside restored payment dialogs, and guards dirty dialogs via `"Discard Changes?"`.
- **Device-Local Appearance (`js/appearance.js`):** Browser-local Settings → **Appearance** accordion (`localStorage['cashmemo.appearance.v1']`, excluded from server settings, backups, and sync) with UI scaling (`80%–200%` in `5%` steps or `Follow Browser`), 5 lazy-loaded offline Devanagari UI fonts (`Poppins`, `Hind`, `Martel Sans`, `Vesper Libre`, `Yantramanav` in `css/uifonts.css` + `fonts/`, loaded zero extra bytes on `Default (System)`), and IndexedDB custom `.ttf`/`.otf`/`.woff2` font upload with SFNT `cmap` Devanagari glyph checks.
- **Collapsible Filter Panels & Title Case UI (`js/panelsLogic.js`, `js/uiText.js`):** History, Ledger → Customers, and Ledger → Plant Rates filter/tool panels start collapsed with `sessionStorage` state and 44 px+ chevron toggles showing an active maroon indicator dot (`hasActiveFilter && !expanded`). Multi-word UI labels follow Title Case while preserving acronyms (`GSTIN`, `UPI`, `QR`, `CSV`, `JSON`, `PDF`, `JPEG`, `AI`), Hindi text, and sentences.

### 9. Zero Hardcoded Defaults, LAN REST Compatibility & Data Safety
- **No Sample Data:** Blank store settings stay blank (`NaN` GSTIN normalized to `""`). When rendering blank Settings fields onto a bill slip, `BILL_DEFAULTS` in `js/billRenderer.js` mirrors Android's own printed fallback strings (all other screens/APIs stay blank by default).
- **Crash-Safe Storage, Guards & Backup v7:** Symmetric half-up `round2` (`-0` normalized to `0`), CSV formula-injection guard (`escapeCsvCell` on text columns, `BalanceDue=0` / `Status="Carried To #N"` for carried bills), single `CustomerMatcher` rule everywhere, double-tap save guards, collision-proof IDs (`Domain.newId`), validated all-or-nothing Backup v1–v7 restores (preserving customer photos when legacy exports omit `photoBase64` and cleaning orphan photos on replace) with atomic temp-file swaps, counter bumping (`nextMemoNumber`, `nextOrderNumber`), corrupt `*.corrupt-<timestamp>` preservation, start-up/post-restore customer ledger self-repair, and Central Sync `JOIN` local-newer-wins resolution.
- **Android REST Compatibility:** Supports `GET/POST /api/settings`, `GET/POST /api/bills`, `GET/PUT/DELETE /api/bills/<id>`, `POST/PUT /api/orders/<id>/status`, `GET/POST /api/customers` (`?includePhotos=0` omits embedded photos for light UI reads), `POST /api/customers/<id>/receive-payment` (idempotent per-bill allocation), `POST /api/customers/<id>/pay` (delegates to shared payment handler), `POST /api/customers/recalculate`, `DELETE /api/customers/<id>` (cascades photo delete), `GET /api/customer-photos` (metadata timestamps), `GET/PUT/DELETE /api/customers/<id>/photo`, `GET/POST /api/payments`, `DELETE /api/payments/<id>`, `GET/POST /api/notes`, `DELETE /api/notes/<id>`, `GET/POST /api/todos`, `DELETE /api/todos/<id>`, `GET/POST /api/rates`, `POST /api/rates/import`, `DELETE /api/rates/<id>`, `GET/POST /api/backup`, `POST /api/snapshot`, and `GET /api/server-info`.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl + Enter` / `Cmd + Enter` | Save memo and open print dialog |
| `Alt + S` | Save memo |
| `Alt + N` | Insert new billing row |
| `Alt + ArrowUp` | Move active row up |
| `Alt + ArrowDown` | Move active row down |
| `Alt + H` | Switch to History view |
| `Alt + C` | Switch to Ledger -> Customers |
| `Alt + R` | Switch to Ledger -> Plant Rates |
| `Escape` | Close active dropdown/modal or guard dirty Settings |

---

## Running & Testing

```bash
# Start Flask server (default port 8080; override data dir with CASHMEMO_DATA_DIR)
python app.py
```

Open **`http://localhost:8080`** in a browser (100% offline-capable; automatically falls back to browser `localStorage` if the Flask backend is unreachable).

Run automated Python and Node.js test suites:

```bash
# Python backend & domain suite (103 tests)
python -m pytest -q   # (or python3 -m pytest -q on Linux/macOS)

# Node.js domain, RollForward, ledger, photo, DraftStore, UI & Sync suite (125 tests across 20 files; 2 optional node-canvas tests skipped when `canvas` is not installed)
node --test "tests/js/*.test.mjs"
```

*(On Windows PowerShell where `*.test.mjs` does not auto-glob, pass `$tests = @(Get-ChildItem -Path tests\js -Filter *.test.mjs | Sort-Object Name | ForEach-Object { $_.FullName }); node --test $tests`.)*

---

## Project Structure

```text
Cashmemo_Web/
├── app.py                          # Flask REST API server, photo isolation & atomic v7 JSON storage
├── cashmemo_domain.py              # Domain math, CustomerMatcher, PlantNameMatcher & DateUtils
├── cashmemo_rollforward.py         # Shared RollForward & Kotlin HALF_UP round2 engine
├── cashmemo_ledger.py              # Ledger calculator, PaymentAllocator & customer self-repair
├── cashmemo_photo.py               # Strict base64 & 40 KB JPEG/PNG/WebP header validation
├── index.html                      # Single-page UI (Review, Ledger, Scan, History, Notes, Settings)
├── css/
│   ├── billfonts.css                 # @font-face declarations for offline BillSans / BillDeva
│   ├── styles.css                    # Maroon/cream theme, panel chevrons, snackbar & A4 @media print rules
│   └── uifonts.css                   # Lazy-loaded @font-face rules for 5 bundled Devanagari UI fonts
├── docs/
│   ├── PARITY_PROGRESS.md            # Phase progression & baseline audit ledger
│   ├── PARITY_REPORT.md              # v2 Web-vs-Android parity matrix & verification summary
│   ├── PARITY_V3_REPORT.md           # v3 Bill renderer port & Dec 1-4 audit verification report
│   ├── PARITY_V4_REPORT.md           # v4 Customer Profile, RollForward, Per-Bill Pay & Photos report
│   └── SYNC_WEB.md                   # Firebase Central Sync setup & architecture guide
├── fonts/                            # Vendored offline .woff2 fonts (Roboto, Noto Sans Devanagari + 5 UI fonts)
├── js/
│   ├── aiParser.js                   # AiTextParser, AiPrompts & formula-safe CSV/BOM exporters
│   ├── app.js                        # Main UI controller across all views, modals & sync
│   ├── appearance.js                 # Device-local UI scaling, lazy fonts & custom IndexedDB font loader
│   ├── billRenderer.js               # Literal BillDocumentRenderer canvas port (Classic & Modern)
│   ├── customerPhoto.js              # Customer photo center-crop (256x256 JPEG <= 40 KB) & base64 codec
│   ├── customerUtils.js              # Customer card/profile pills, initials, badges & payment math
│   ├── db.js                         # Server API client, 64-entry photo LRU cache & offline localStorage fallback
│   ├── domain.js                     # Client-side mirror of cashmemo_domain.py rules
│   ├── draftStore.js                 # Debounced & immediate localStorage draft persistence & expiry guard
│   ├── editorLogic.js                # Review draft state, rate matching & tier transitions
│   ├── geminiService.js              # Browser-direct Gemini Vision & model detection client
│   ├── historyLogic.js               # Sales/Orders filtering, RollForward KPIs & date grouping
│   ├── ledger.js                     # RollForward-backed CustomerLedgerCalculator, PaymentAllocator & repair
│   ├── ledgerLogic.js                # Customer payment allocation preview & rate import classification
│   ├── notesLogic.js                 # Notes search/pin sort & 6-bucket To-Do grouping
│   ├── numberToWords.js              # Indian Rupees/Paise words converter
│   ├── panelsLogic.js                # Collapsible filter panel badge predicates & sessionStorage helpers
│   ├── pdfWriter.js                  # Offline multi-page A4 PDF 1.4 writer
│   ├── qrcode.min.js                 # Offline UPI QR matrix generator
│   ├── reorderLogic.js               # Pointer drag-reorder & viewport edge auto-scroll math
│   ├── rollForward.js                # Unified carry-forward rule & Kotlin HALF_UP round2
│   ├── sampleData.js                 # Clean blank profile schema & defaults
│   ├── shortcuts.js                  # Global keyboard shortcut bindings
│   ├── tailwind.js                   # Vendored offline Tailwind engine (no CDN)
│   ├── uiText.js                     # Title Case helper preserving acronyms, Hindi & sentences
│   └── sync/
│       ├── firestoreRemoteStore.js # Firebase Auth & Cloud Firestore adapter (memoryLocalCache)
│       ├── lwwResolver.js          # LWW timestamps, clock guard, photo rules & legacy matcher
│       ├── syncController.js       # Central Sync orchestrator (disabled by default)
│       ├── syncEngine.js           # First-time onboarding, pull/push, outbox & conflict resolution
│       ├── syncModels.js           # Sync enums, config parser, settings normalization & cursors
│       ├── syncNumberingCoordinator.js # All-reads-before-writes number claim & tombstone transactions
│       ├── syncStore.js            # Isolated sync state, FIFO outbox & entity metadata store
│       └── syncUiHelpers.js        # Status chip & settings summary string resolvers
├── vendor/
│   └── firebase-sync.bundle.js     # Offline bundle of @firebase/app, @firebase/auth, @firebase/firestore
├── tools/
│   ├── build_sync_bundle.mjs       # Rebuilds vendor/firebase-sync.bundle.js locally via esbuild
│   ├── gen_ledger_vectors.py       # Generates shared cross-language RollForward/ledger vectors
│   └── gen_photo_vectors.py        # Generates shared cross-language photo validation vectors
├── data/                           # Live server-side JSON data (bills, customers, customer_photos, rates, etc.)
└── tests/
    ├── fixtures/
    │   ├── ledger_vectors.json     # Shared v4 RollForward/ledger/allocator vectors
    │   ├── ledger_vectors.jsonl    # Cross-language financial parity vectors (Kotlin/Python/JS)
    │   └── photo_vectors.json      # Shared customer photo header/base64 validation vectors
    ├── js/                         # Node.js unit test suites (*.test.mjs)
    └── test_*.py                   # Pytest API, domain, photo, round2 & backup regression suites
```
