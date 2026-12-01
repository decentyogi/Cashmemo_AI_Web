# Cashmemo Web Parity Report (vs Android `Vishal_Nurshri_Cashmemo`)

- **Android Spec Reference:** `https://github.com/decentyogi/Vishal_Nurshri_Cashmemo.git` (commit `13549c7`)
- **Web App Target:** `Cashmemo_AI_Web` (branch `parity-v2`, Phases 10–18)
- **Visual Design:** Preserved (`#8B1527` maroon, `#F8F5F0` cream, offline vendored `js/tailwind.js`, Classic & Modern slip layouts).

---

## 1. Feature & Behavior Parity Matrix

| Area | Android Spec Source | Web Status | Notes / Verification |
|---|---|---|---|
| **Domain Math & Dates** | `MemoModels.kt`, `CustomerLedgerCalculator.kt`, `PaymentAllocator.kt`, `DateUtils.kt` | Complete | Ported identically to `cashmemo_domain.py` & `js/domain.js` (`round2` half-up, strict `dd/MM/yyyy` UTC-safe date comparison, `effectivePaid`, `effectiveDue`, `PlantRate.priceForTier`, `hasPriceForTier`). Verified by 18 shared fixtures (`tests/fixtures/ledger_vectors.jsonl`). |
| **Order Memos Lifecycle** | `MemoModels.kt`, `CashmemoRepository.kt`, `CashmemoViewModel.kt`, `ReviewEditorScreen.kt` | Complete | Isolated `nextOrderNumber` series (default `101`), `[Cash Memo | Order Memo]` sticky header pill, Expected Delivery date picker, `Pending` / `Delivered` / `Cancelled` status chips, Advance Paid (`""` = `0` rather than full), excluded from Sales KPIs / customer ledgers / Sales CSV, `"Deliver →"` flow prefilling new Cash Memo linked via `linkedMemoId`. |
| **Bill Slip Rendering (Classic & Modern)** | `BillDocumentRenderer.kt` | Complete | Both Classic Nursery Bill and Modern Receipt render `ORDER MEMO` / `Order #:`, optional delivery date, `Advance Paid` / `Balance:`, Order status badges (`ADVANCE PAID`, `DELIVERED`, `CANCELLED`), and export with `OrderMemo_<no>` prefixes. Uses `settings.upiDefaultNote` when set. |
| **Payments Ledger & Allocation** | `PaymentAllocator.kt`, `CashmemoRepository.kt`, `CatalogLedgerScreen.kt` | Complete | Customer KPI strip (Customers / Due count, Billed, Balance Due), `All | Due` filter, `Receive Payment` modal with max-due guard, oldest-first bill allocation (`PaymentAllocator`), selectable open-bill checkboxes + live preview, collapsible `Payments (N)` accordion in Customer Profile, delete payment + bill-due recalculation, manual `↻ Recalculate from bills`. |
| **History Sales/Orders Pager** | `HistoryDashboardScreen.kt`, `CashmemoViewModel.kt` | Complete | `Sales (N) | Orders (M)` tabs with swipe pager & compact sticky search + calendar picker + Date chip, Sales KPIs (`Today`, `This Month`, `Collected`, `Due` excluding `previousDues`), Order KPIs (`Pending Orders`, `Overdue`), collapsed-by-default date groups auto-expanding when filtering/searching, Sales/Orders status filters. |
| **Notes & To-Do Tab** | `NotesRepository.kt`, `NotesViewModel.kt`, `NotesScreen.kt` | Complete | 5th navigation tab (`📒 Notes`), `General Notes | To-Do` swipe pager, pinned-first sorting, `+ Date line` helper, `All | Pending | Overdue (N) | Done` filters, 6 due-date buckets (`Overdue`, `Today`, `Tomorrow`, `Upcoming`, `No due date`, `Done`), `Quick Reminder from Pending Order` chips. |
| **Review Editor Polish & Rate Linking** | `ReviewEditorScreen.kt`, `CashmemoViewModel.kt`, `MainActivity.kt` | Complete | Compact nav order (`Review, Ledger, Scan, History, Notes` + compact `⚙️` Settings), pointer-capture in-place DOM drag reorder + edge auto-scroll + `Alt+Up`/`Alt+Down`, ID-based active accordion row surviving reorder/clone/delete, missing-tier hint (`No wholesale/retail rate saved yet`), tier-specific quick rate save, custom-price preservation across tier toggle, `history.replaceState` on Save. |
| **Plant Rate Import Review & AI Scan** | `CatalogLedgerScreen.kt`, `ScannerScreen.kt`, `AiPasteSheet.kt`, `GeminiVisionService.kt` | Complete | `New` / `Will update` / `Duplicate in list` / `Name missing` / `Missing price` / `Check: wholesale higher than retail` badges, `new • update • need checking` summary, collapsible photo compare strip (`Tap photo to compare digits`), `Swap W <-> R`, `"More options"` -> `REPLACE_ALL` two-step `"Replace All Plant Rates?"` confirmation dialog, `"Save N plants"`. |
| **Settings & Backup v7** | `SettingsScreen.kt`, `CashmemoRepository.kt`, `app.py` | Complete | Collapsible sections, dirty bottom draft bar (`Save` / `Discard`) & leave-guard dialog, strict GSTIN validation (`"NaN"` -> `""`), `upiDefaultNote`, Flash quick preset chips & `Detect`, LAN server URLs, atomic JSON Backup v7 (bills, customers, rates, payments, notes, todos, settings) with merge-by-ID & typed-`REPLACE` + automatic safety snapshots (`max_keep=10`). |
| **Firebase Central Sync** | `domain/sync/*`, `data/sync/*`, `docs/SYNC.md` | Complete | Offline-bundled `@firebase/app`/`auth`/`firestore` (`vendor/firebase-sync.bundle.js`, zero CDN), **OFF by default** (`syncEnabled = false`), browser-only config storage (never saved in `data/settings.json`), Email/Password auth, First-Time Setup dry-run + `UPLOAD_THIS_DEVICE` / `JOIN` + safety snapshot, atomic `meta/counters` & `claims/{series}_{number}` numbering transactions, LWW resolution (+24h future clamp), FIFO offline outbox, duplicate conflict resolution UI, and `SYNC_WEB.md` setup guide. |

---

## 2. Gaps Discovered & Resolved in Phase 17 Sweep

1. **Settings & QR `upiDefaultNote` (`index.html`, `js/app.js`, `js/billRenderer.js`):**
   - Added `Default UPI note (optional)` input (`#cfgUpiDefaultNote`) under Settings → UPI & QR.
   - Wired `upiDefaultNote` into Settings draft snapshots/saves, `#upiQrModal` editable note field (`#upiQrNoteInput`), Share Sheet UPI action, and `BillRenderer` QR URI generation (falls back to `Memo #<no>` / `Order #<no>` when blank).
2. **Rate Import Review Modal Parity (`index.html`, `js/app.js`, `js/ledgerLogic.js`, `js/aiParser.js`):**
   - Added pure classification/summary logic (`buildRateReviewRows`, `classifyRateReviewRows`, `swapWholesaleRetailRows`) in `js/ledgerLogic.js`.
   - Retained `?` / `0`-price structured rows in `parseRateList` so invalid scanned/imported rows surface for correction instead of vanishing silently.
   - Added collapsible photo comparison strip (`Tap photo to compare digits`), per-row status badges, `"More options"` gate with two-step `"Replace All Plant Rates?"` confirmation for `REPLACE_ALL`, and `"Save N plants"` footer action.
3. **AI Scan & Review Editor Fixes (`index.html`, `js/app.js`):**
   - Fixed `applyAiScanReviewToBill` to reset Order state (`memoType = 'CASH'`, `orderStatus = 'PENDING'`, `dueDate = ''`, `linkedOrderId = ''`), generate stable row IDs, and set `state.activeItemId` (replacing a stale `activeItemIndex`-only assignment).
   - Added `+ Blank Memo` button, dynamic Gemini key/model status badge, Show/Hide key toggle, model input/preset chips, and `Check Key` inside `#geminiKeyModal`.
   - Updated `#shareSheetModal` print button label dynamically between `🖨️ Print Order` and `🖨️ Print Memo`.
   - Always displayed quick Flash model selection chips in Settings → AI scanning.

---

## 3. Intentional Web Adaptations & Android-Only Features

These Android features depend on native OS frameworks and have deliberate browser equivalents or omissions:

- **CameraX Live Viewfinder (`ScannerScreen.kt`):** Browsers use `<input type="file" capture="environment">` (`Take Photo`) and image upload (`Upload Photo`) rather than CameraX hardware binding / torch APIs.
- **Native Intent Sharing to External AI Apps (`AiPasteSheet.kt`):** Browsers copy prompts directly to clipboard (`navigator.clipboard`) and support Web Share API (`navigator.share`) where available, rather than Android package intents.
- **GitHub Releases APK Self-Updater (`SettingsScreen.kt`):** Android APK download/install prompts are omitted on web (Flask/browser always loads current assets).
- **Android UI Font-Scale Slider & Custom TTF Picker (`AppearanceSettings`):** Browsers rely on native OS/browser zoom and typography, while sharing the synced `billExportLayout` (`Classic Nursery Bill` / `Modern Receipt`).
- **Pre-Sync Snapshot Picker UI (`SettingsScreen.kt`):** Web server automatically creates atomic snapshots in `data/snapshots/` before destructive `?mode=replace` restores (accessible on disk & via `POST /api/snapshot`), without an in-app snapshot picker modal.

---

## 4. Verification Summary (Phases 10–19)

- **Python / Flask API & Domain Suite (`pytest -v`):** 41 passed, 0 failed (`tests/test_phase*.py`, cross-checked against 18 shared financial vectors in `tests/fixtures/ledger_vectors.jsonl`).
- **Node JS Domain, UI Logic & Central Sync Suite (`node --test`):** 52 passed across 10 files, 0 failed (`domain`, `history`, `notes`, `orders`, `parity17`, `payments`, `review`, `sync_lww`, `sync_numbering`, `sync_ui`).
- **Headless Chrome CDP End-to-End & Offline Verification (isolated `DATA_DIR`):**
  - Zero external CDN/network requests while Central Sync is off (`syncEnabled = false` by default).
  - Browser-only Firebase config storage (`POST /api/settings` strips `firebaseConfig`), clean Settings toggle UI, and offline `vendor/firebase-sync.bundle.js` initialization.
  - Mobile (`360x800`) and Desktop (`1280x800`) layout checks with `0px` horizontal overflow (`scrollWidth <= innerWidth + 1`).
  - Live Flask persistence + Android legacy REST sync endpoints (`/api/settings`, `/api/bills`, `/api/customers`, `/api/customers/<id>/pay`, `/api/rates`, `/api/payments`, `/api/notes`, `/api/todos`, `/api/backup`).
  - True browser offline `localStorage` fallback tested mid-session after stopping Flask (Order Memo & Note saved cleanly to `cashmemo_memos_v2` / `cashmemo_notes_v2` with `0` uncaught JS exceptions).
