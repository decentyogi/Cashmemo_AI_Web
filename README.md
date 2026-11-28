# Cashmemo AI Web

Offline-capable web billing, customer ledger, plant rate catalog, AI rate/bill scanning, and local LAN sync server designed to match the native Android app ([`Vishal_Nurshri_Cashmemo`](https://github.com/decentyogi/Vishal_Nurshri_Cashmemo)) and sync with it seamlessly.

---

## Core Behavior & Features

### 1. Customer Ledger & Exact Reconciliation
- **Explicit Customer Profiles:** Saving, editing, or deleting a bill never auto-creates a customer record. Customers exist in the Ledger only when explicitly created via **Ledger -> Customers -> Add Customer** or the **`+ Add`** pill beside Customer Name on the Review editor.
- **Deterministic Matching (`CustomerMatcher`):** Matches on phone number when both records have a phone number, otherwise case-insensitive trimmed customer name (consistent between Flask backend `cashmemo_domain.py` and browser offline fallback `js/domain.js`).
- **Bill-Derived Totals (`reconcileCustomerFromMemos`):** Editing, deleting, or reassigning bills recomputes `totalPurchased`, `totalPaid`, `outstandingBalance` (handling carry-forward `previousDues`), `lastTransactionAt`, and `lastPromiseNote` for existing Ledger customers instead of double-counting deltas.
- **Per-Customer Profile & Settle Due:** Tapping a customer opens their profile with Billing History, **Settle Due** (`Paid in Cash` default), **Edit Profile**, and **Create New Bill for this Customer**.

### 2. Plant Rate Catalog & Billing Autosuggest
- **Plant Rates Tab (`PlantNameMatcher`):** Supports **Add Plant**, **Scan list** (camera/gallery via Gemini Vision), **Paste AI text**, **Import/Export JSON & UTF-8 BOM CSV** (`PlantName,Category,RetailPrice,WholesalePrice`), sort modes, category filter chips (when 2+ categories exist), and duplicate/merge policies (`ADD_NEW_AND_UPDATE_EXISTING`, `ADD_NEW_ONLY`, `REPLACE_ALL`) with a live review summary.
- **Review Editor Autosuggest:** Matches `startsWith` -> `contains` -> `category`, up to 8 items with `W: ₹...` and `R: ₹...` chips, links the row to the catalog rate, tracks custom overrides vs saved prices with one-tap reset, and offers **Save '<name>' to Plant Rates** for unmatched priced items.
- **Retail | Wholesale Tiering:** Pinned header toggle re-prices linked non-custom rows while preserving manual overrides, and automatically applies a customer's remembered tier from their previous bill.

### 3. History, Printing, JPEG & Multi-Page A4 PDF
- **History View:** KPI totals (`Total Sales`, `Collected`, `Carry Forward`), search across memo #, customer, date, and line items, calendar date filter, `All` / `Pending Due` / `Paid` chips, collapsed date groups (`Sales on dd/MM/yyyy`), per-bill actions (Edit, Duplicate, Print, JPEG, PDF, Share Text, Delete), CSV export, and JSON backup.
- **Two Exact Bill Layouts:** **Classic Nursery Bill** (15 items/page, `रुपये` / `पैसे` columns, watermark, Hindi+English labels) and **Modern Receipt** (16 items/page, compact header, optional `GSTIN` omitted when blank/`NaN`).
- **Offline Document Export:** Pure-JS Canvas JPEG renderer (`js/billRenderer.js`) and standalone A4 PDF 1.4 writer (`js/pdfWriter.js`), plus `@media print` multi-page rules and UPI QR dialog (`js/qrcode.min.js`).

### 4. Gemini Vision Scan & AI Text Paste
- **Browser-Direct Gemini Client (`js/geminiService.js`):** Compresses images on Canvas, auto-detects available Flash models, handles fallback on 404 model aliases, and feeds the editable review sheet before applying items to the bill or rate catalog.
- **Local-Only API Key:** Stored strictly in browser `localStorage` (`cashmemo_gemini_api_key_local`). Stripped automatically from server `POST /api/settings`, `settings.json`, and JSON backups.

### 5. Zero Hardcoded Defaults & Data Safety
- **Zero Sample/Fallback Data:** Blank store profile fields stay blank unless entered in Settings (no fallback address, phone, UPI ID, or `"Walk-in Customer"`). Legacy `"NaN"` GSTIN values are normalized to `""`.
- **Crash-Safe Storage:** Writes go to a temporary file + `flush()` + `os.fsync()` + atomic `os.replace()`.
- **Corrupt JSON Protection:** If a `data/*.json` file fails JSON parsing, `read_json()` copies it to `*.corrupt-<timestamp>` and returns HTTP 500 without overwriting user data.
- **Safe Merge & Snapshot Backups:** `POST /api/backup` merges records by ID using newest `updatedAt` / `lastTransactionAt` by default; `?mode=replace` requires typing `REPLACE` in the Settings UI and creates a snapshot under `data/snapshots/` (retaining the latest 10 snapshots).

### 6. Android Sync Compatibility
- Compatible with Android Retrofit DTOs across `GET/POST /api/settings`, `GET/POST /api/bills`, `PUT/DELETE /api/bills/<id>`, `GET/POST /api/customers`, `POST /api/customers/<id>/pay`, `POST /api/customers/recalculate`, `DELETE /api/customers/<id>`, `GET/POST /api/rates`, `POST /api/rates/import`, `DELETE /api/rates/<id>`, `GET/POST /api/backup`, and `GET /api/server-info`.
- Preserves client `createdAt`, `updatedAt`, `lastTransactionAt`, and `isWholesale` fields for idempotent two-way sync.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl + Enter` / `Cmd + Enter` | Save memo and open print preview |
| `Alt + S` | Save memo |
| `Alt + N` | Add new billing row |
| `Alt + H` | Toggle History view |
| `Alt + C` | Open Ledger -> Customers |
| `Alt + R` | Open Ledger -> Plant Rates |
| `Escape` | Close active dropdown/modal or prompt before leaving dirty Settings |

---

## Running & Testing

```bash
# Start Flask server (default port 8080; override data directory with CASHMEMO_DATA_DIR)
python app.py
```

Open **`http://localhost:8080`** in a browser (100% offline-capable; falls back to browser `localStorage` when the server is unreachable).

Run automated Python tests:

```bash
pytest -v
```

---

## Project Structure

```text
Cashmemo_Web/
├── app.py                     # Flask REST API server & atomic JSON storage
├── cashmemo_domain.py         # CustomerMatcher, PlantNameMatcher, reconcile & settings helpers
├── index.html                 # Single-page UI (Review, Ledger, History, Scan, Settings)
├── css/
│   └── styles.css             # Theme styles and multi-page @media print rules
├── js/
│   ├── aiParser.js            # AiTextParser, AiPrompts, CSV/BOM rate & bill exporters
│   ├── app.js                 # UI controller, Review editor, Ledger, History, Scan & Settings
│   ├── billRenderer.js        # Classic & Modern HTML/Canvas bill & multi-page JPEG exporter
│   ├── db.js                  # Server API client with offline localStorage fallback
│   ├── domain.js              # Client-side mirror of CustomerMatcher, PlantNameMatcher & reconcile
│   ├── geminiService.js       # Browser-direct Gemini Vision client & model detector
│   ├── numberToWords.js       # Indian Rupees/Paise words converter
│   ├── pdfWriter.js           # Offline multi-page A4 PDF 1.4 writer
│   ├── qrcode.min.js          # Offline UPI QR matrix generator
│   ├── sampleData.js          # Clean blank profile schema & defaults
│   ├── shortcuts.js           # Global keyboard shortcut bindings
│   └── tailwind.js            # Vendored offline Tailwind engine (no CDN)
├── data/                      # Live server-side JSON data (bills, customers, rates, settings)
└── tests/                     # Pytest regression suites
```
