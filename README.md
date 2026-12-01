# Cashmemo AI Web

Offline-capable web billing, Order Memo management, Payments-ledger reconciliation, plant rate catalog, Notes & To-Do planner, AI rate/bill scanning, LAN REST sync, and optional Firebase Central Sync — built to match the native Android app ([`Vishal_Nurshri_Cashmemo`](https://github.com/decentyogi/Vishal_Nurshri_Cashmemo)) feature-for-feature while keeping the maroon & cream paper-slip design.

---

## Core Behavior & Features

### 1. Cash Memos, Order Memos & Review Editor
- **Dual Document Series (`CASH` | `ORDER`):** Switch between **Cash Memo** (`nextMemoNumber`, default `1001`) and **Order Memo** (`nextOrderNumber`, default `101`) from the sticky editor pill. Orders never affect customer ledgers, Sales KPIs, or Sales CSV exports.
- **Order Lifecycle & Delivery:** Orders support optional **Expected Delivery** (`dd/MM/yyyy`), `Pending` / `Delivered` / `Cancelled` status chips, Advance Paid (`""` = `0`), and one-tap **Deliver ->** conversion into a new linked Cash Memo (`linkedMemoId`).
- **Pointer Drag-Reorder & Active-Row Identity:** Drag item rows in place with edge auto-scroll or reorder the active row via `Alt + ArrowUp` / `Alt + ArrowDown`. Expanded accordion focus follows each row's ID across reorder, clone, and delete actions.
- **Retail | Wholesale Tiering:** Pinned header tier toggle re-prices linked non-custom rows while preserving custom price overrides, displays missing-tier hints (`No wholesale/retail rate saved yet`), allows tier-specific quick rate saving, and auto-applies a customer's remembered tier from prior bills.

### 2. Customer Ledger & Payments Allocation
- **Explicit Customer Profiles:** Saving, editing, or deleting a bill never auto-creates customers. Customers are added only via **Ledger -> Customers -> Add Customer** or the **`+ Add`** pill in the Review screen.
- **Payments Ledger (`PaymentAllocator` + `CustomerLedgerCalculator`):**
  - Filter customers by **All** or **Due**, with KPI totals for Customers/Due count, Total Billed, and Balance Due.
  - **Receive Payment** allocates oldest-first across open unpaid Cash Memos, supports selective bill checkboxes with live allocation preview, prevents over-entry beyond pending due, and allows deleting a recorded payment with full bill/customer recalculation.
  - Strictly excludes Order Memos from customer balances and open bills.

### 3. Plant Rate Catalog & AI Import Review
- **Plant Rates (`PlantNameMatcher`):** Supports **Add Plant**, **Scan list** (Gemini Vision), **Paste AI text**, **Import/Export JSON & UTF-8 BOM CSV**, sorting, category filter chips, and merge policies.
- **Rate Import Review:** Classifies rows (`New`, `Will update`, `Duplicate in list`, `Name missing`, `Missing price`, `Check: wholesale higher than retail`), offers a collapsible photo comparison bar and `Swap W <-> R`, and gates `REPLACE_ALL` behind a two-step `"Replace All Plant Rates?"` confirmation.

### 4. History Sales/Orders Pager, PDF, JPEG & Print
- **Sales / Orders Tabs & Swipe Pager:**
  - **Sales:** `Today`, `This Month`, `Collected`, and `Due` KPIs (excluding carried-forward `previousDues`), status chips (`All`, `Due`, `Paid`), search across memo #, customer, date, and line items, calendar date filter, and collapsed-by-default `Sales on dd/MM/yyyy` date groups.
  - **Orders:** `Pending Orders` and `Overdue` KPIs, status filters (`All`, `Pending`, `Delivered`, `Cancelled`), overdue highlighting, and quick **Deliver ->** action.
- **Offline Slip Rendering & Export:** Classic Nursery Bill and Modern Receipt layouts for HTML preview, `@media print`, multi-page Canvas JPEG export (`js/billRenderer.js`), pure-JS A4 PDF export (`js/pdfWriter.js`), text summary sharing, and UPI QR dialogs (`js/qrcode.min.js`) honoring `settings.upiDefaultNote`.

### 5. Notes & To-Do Tab
- **General Notes:** Pinned-first sorting, search across title/body/customer name, `+ Date line` helper, and unsaved-edit leave guard.
- **To-Do Tasks:** Filter chips (`All`, `Pending`, `Overdue`, `Done`), 6 due-date buckets (`Overdue`, `Today`, `Tomorrow`, `Upcoming`, `No due date`, `Done`), **Quick Reminder** chips pre-filled from Pending Orders, and priority/due controls.

### 6. Gemini Vision Scan & AI Text Paste
- **Browser-Direct Gemini Client (`js/geminiService.js`):** Compresses photos on Canvas, detects Flash models (with quick preset chips in Settings and inside `#geminiKeyModal`), parses bills and rate lists into an editable review sheet, and stores the Gemini API key only in browser `localStorage` (`cashmemo_gemini_api_key_local`).

### 7. Optional Central Sync (Firebase — Off by Default)
- **Zero CDN, Disabled by Default:** Firebase SDK packages (`@firebase/app`, `@firebase/auth`, `@firebase/firestore`) are bundled offline into `vendor/firebase-sync.bundle.js`. When Central Sync is off (`syncEnabled = false`), zero network calls or listeners run.
- **Browser-Only Config & Safe Onboarding:** Firebase Web Config stays in browser `localStorage` (`cashmemo_central_sync_state_v1`) and is stripped before saving server settings. Supports Email/Password sign-in, dry-run record comparison, **Upload this device** / **Download & merge** (with automatic safety snapshot), atomic Firestore `meta/counters` & `claims/{series}_{number}` numbering transactions, LWW reconciliation (+24h future clamp), FIFO offline queue (`Pending sync` / `Duplicate number` badges), and conflict resolution.
- See [`docs/SYNC_WEB.md`](docs/SYNC_WEB.md) for setup details and [`docs/PARITY_REPORT.md`](docs/PARITY_REPORT.md) for full parity notes.

### 8. Zero Hardcoded Defaults, LAN REST Compatibility & Data Safety
- **No Sample Data:** Blank store settings stay blank (legacy `"NaN"` GSTIN normalized to `""`).
- **Crash-Safe Storage & Backup v7:** Atomic writes via temp file + `flush()` + `os.fsync()` + `os.replace()`. Corrupt `data/*.json` files are copied to `*.corrupt-<timestamp>` rather than overwritten. `POST /api/backup` merges v6/v7 JSON backups by ID cleanly and takes automatic safety snapshots in `data/snapshots/` before `?mode=replace` or Central Sync cloud joins.
- **Android REST Compatibility:** Supports `GET/POST /api/settings`, `GET/POST /api/bills`, `GET/PUT/DELETE /api/bills/<id>`, `POST/PUT /api/orders/<id>/status`, `GET/POST /api/customers`, `POST /api/customers/<id>/pay`, `POST /api/customers/recalculate`, `DELETE /api/customers/<id>`, `GET/POST /api/payments`, `DELETE /api/payments/<id>`, `GET/POST /api/notes`, `DELETE /api/notes/<id>`, `GET/POST /api/todos`, `DELETE /api/todos/<id>`, `GET/POST /api/rates`, `POST /api/rates/import`, `DELETE /api/rates/<id>`, `GET/POST /api/backup`, `POST /api/snapshot`, and `GET /api/server-info`.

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
# Python backend & domain suite (41 tests)
pytest -v

# Node.js domain, UI logic & Central Sync suite (52 tests across 10 files)
node --test tests/js/domain.test.mjs tests/js/history.test.mjs tests/js/notes.test.mjs tests/js/orders.test.mjs tests/js/parity17.test.mjs tests/js/payments.test.mjs tests/js/review.test.mjs tests/js/sync_lww.test.mjs tests/js/sync_numbering.test.mjs tests/js/sync_ui.test.mjs
```

---

## Project Structure

```text
Cashmemo_Web/
├── app.py                          # Flask REST API server & atomic v7 JSON storage
├── cashmemo_domain.py              # Domain math, CustomerMatcher, PlantNameMatcher, PaymentAllocator & Ledger
├── index.html                      # Single-page UI (Review, Ledger, Scan, History, Notes, Settings)
├── css/
│   └── styles.css                  # Maroon/cream theme & multi-page @media print rules
├── docs/
│   ├── PARITY_REPORT.md            # Web-vs-Android parity matrix & verification summary
│   └── SYNC_WEB.md                 # Firebase Central Sync setup & architecture guide
├── js/
│   ├── aiParser.js                 # AiTextParser, AiPrompts & CSV/BOM exporters
│   ├── app.js                      # Main UI controller across all views & modals
│   ├── billRenderer.js             # Classic & Modern slip HTML/Canvas JPEG renderer
│   ├── db.js                       # Server API client with offline localStorage fallback
│   ├── domain.js                   # Client-side mirror of cashmemo_domain.py rules
│   ├── editorLogic.js              # Review draft state, rate matching & tier transitions
│   ├── geminiService.js            # Browser-direct Gemini Vision & model detection client
│   ├── historyLogic.js             # Sales/Orders filtering, KPIs & date grouping
│   ├── ledgerLogic.js              # Customer payment allocation preview & rate import classification
│   ├── notesLogic.js               # Notes search/pin sort & 6-bucket To-Do grouping
│   ├── numberToWords.js            # Indian Rupees/Paise words converter
│   ├── pdfWriter.js                # Offline multi-page A4 PDF 1.4 writer
│   ├── qrcode.min.js               # Offline UPI QR matrix generator
│   ├── reorderLogic.js             # Pointer drag-reorder & viewport edge auto-scroll math
│   ├── sampleData.js               # Clean blank profile schema & defaults
│   ├── shortcuts.js                # Global keyboard shortcut bindings
│   ├── tailwind.js                 # Vendored offline Tailwind engine (no CDN)
│   └── sync/
│       ├── firestoreRemoteStore.js # Firebase Auth & Cloud Firestore adapter (memoryLocalCache)
│       ├── lwwResolver.js          # LWW timestamps, clock guard & legacy matcher
│       ├── syncController.js       # Central Sync orchestrator (disabled by default)
│       ├── syncEngine.js           # First-time onboarding, pull/push, outbox & conflict resolution
│       ├── syncModels.js           # Sync enums, config parser, settings normalization & cursors
│       ├── syncNumberingCoordinator.js # All-reads-before-writes number claim & tombstone transactions
│       ├── syncStore.js            # Isolated sync state, FIFO outbox & entity metadata store
│       └── syncUiHelpers.js        # Status chip & settings summary string resolvers
├── vendor/
│   └── firebase-sync.bundle.js     # Offline bundle of @firebase/app, @firebase/auth, @firebase/firestore
├── tools/
│   └── build_sync_bundle.mjs       # Rebuilds vendor/firebase-sync.bundle.js locally via esbuild
├── data/                           # Live server-side JSON data (bills, customers, rates, settings, etc.)
└── tests/
    ├── fixtures/
    │   └── ledger_vectors.jsonl    # 18 cross-language financial parity vectors (Kotlin/Python/JS)
    ├── js/                         # Node.js unit test suites (*.test.mjs)
    └── test_phase*.py              # Pytest API, domain & backup regression suites
```
