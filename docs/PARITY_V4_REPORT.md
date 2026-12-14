# Cashmemo Web Parity Report — Round 4 (Phases 28–35)

- **Android Spec Reference:** `https://github.com/decentyogi/Vishal_Nurshri_Cashmemo.git` (`d7d21e4`, `Merge branch 'feature/customer-profile-carryforward-photo' into main`)
- **Web Repository Branch:** `parity-v4` (branched cleanly from `parity-v3` @ `feeaf42`, left local / unmerged / unpushed per instructions)
- **Baseline Audit Result:** **B2 — v2 + v3 applied** (`/api/payments`, `js/draftStore.js`, and `js/billRenderer.js` already present; Round-1/v2 Settle Due UI active until removed in Phase 33)
- **Visual Design Policy:** Preserved `#8B1527` maroon, `#F8F5F0` cream, offline vendored `js/tailwind.js`, and all bill slip rendering while porting C1–C7 behavior and wording.

---

## 1. Commit Progression (Phases 28–35)

| Commit | Phase | Summary |
|---|---|---|
| `127b825` | Phase 28 | Pre-flight baseline audit (`B2`), baseline test counts (`46` pytest, `90` Node tests), and `docs/PARITY_PROGRESS.md`. |
| `155c548` | Phase 29 | Installed Appendix A–N modules (`js/rollForward.js`, `js/ledger.js`, `js/customerPhoto.js`, `js/customerUtils.js`, `cashmemo_rollforward.py`, `cashmemo_ledger.py`, `cashmemo_photo.py`), generated `ledger_vectors.json` & `photo_vectors.json`, replaced `round2` across `domain.js` / `billRenderer.js` with Kotlin BigDecimal `HALF_UP` parity (300k seeded parity tests), and delegated ledger math to `CashmemoLedger` / `cashmemo_ledger`. |
| `2c74ed2` | Phase 30 | Added startup/post-restore customer self-repair (`repair_inconsistent_customers_once()`, `repairInconsistentLocal()`), idempotent `POST /api/customers/<id>/receive-payment` & `DB.receivePayment`, `/pay` delegation, and `DELETE /api/payments/<id>` `{success, deleted}` + Undo tests. |
| `281ba28` | Phase 31 | Unified History KPIs (`computeAcrossMemos`), `Pending Due` / `Paid` filter chips, `"Carried To #N"` badges, day-group due sums, and Sales CSV (`BalanceDue = 0`, `Status = "Carried To #N"`) under shared `RollForward`. |
| `349e18d` | Phase 32 | Added isolated customer photo storage (`data/customer_photos.json`, `cashmemo.customerPhotos`), `/api/customer-photos`, `/api/customers/<id>/photo`, `?includePhotos=0`, backup v7 photo round-trip/orphan cleanup, delete cascade, 64-entry LRU cache, and Central Sync photo rules. |
| `8259c37` | Phase 33 | Redesigned Ledger → Customers card & `#customerProfileModal` (avatars, `"Carried To #N"` pills, `Billed`/`Paid` stat tiles, `Payments (N)`, per-bill `"Mark Bill #N As Paid?"` w/ 10 s Undo snackbar, photo sheet/preview/remove dialogs), removed `#paymentSettleModal` / `#btnProfileSettleDue` / `"₹ Pay"`, and verified all Section 33.5 workflows in headless Chrome. |
| `bcd3cbd` | Phase 34 | Added `CUSTOMER_PHOTO_PENDING` (`saveNow`) & `BILL_PAYMENT_CONFIRM` (debounced + non-blank ID guards) to `js/draftStore.js`, retired `SETTLE_DUE` (`readSettleDue()` always `null`, cleared on startup/purge), and wired full-reload profile overlay restoration preserving `pendingPaymentId`. |
| `HEAD` | Phase 35 | Codebase straggler sweep, Appendix SHA-256 verification, `README.md` update, and `docs/PARITY_V4_REPORT.md`. |

---

## 2. Feature & Change Parity Table (C1–C7)

| Change | Scope & Android Source | Web Status | Web Files | Automated & Browser Tests |
|---|---|---|---|---|
| **C1 — `RollForward` & Kotlin `round2`** | `RollForward.kt`, `BigDecimal.HALF_UP` shortest-repr rounding | **Done** | `js/rollForward.js`, `cashmemo_rollforward.py`, `js/domain.js`, `cashmemo_domain.py`, `js/billRenderer.js`, `js/historyLogic.js`, `js/aiParser.js`, `js/db.js`, `js/app.js` | `tests/js/ledger.test.mjs`, `tests/js/round2_parity.test.mjs` (300k values), `tests/js/history_rollforward.test.mjs`, `tests/test_rollforward_ledger.py`, `tests/test_round2_parity.py` |
| **C2 — Derived Ledger `totalPaid` & Tie-Breaking** | `CustomerLedgerCalculator.kt`, `PaymentAllocator.kt` | **Done** | `js/ledger.js`, `cashmemo_ledger.py`, `js/domain.js`, `cashmemo_domain.py` | `tests/test_rollforward_ledger.py`, `tests/js/ledger.test.mjs`, `tests/test_phase30_ledger_api.py`, `tests/js/db_ledger.test.mjs` |
| **C3 — Start-Up & Post-Restore Self-Repair** | `CashmemoRepository.reconcileInconsistentCustomersOnce` | **Done** | `app.py` (`repair_inconsistent_customers_once`), `js/db.js` (`repairInconsistentLocal`), `cashmemo_ledger.py`, `js/ledger.js` | `tests/test_phase30_ledger_api.py` (verifies mtime no-op when consistent + repair after corrupt summary / v7 restore), `tests/js/db_ledger.test.mjs` |
| **C4 — Per-Bill Payment w/ Undo & Idempotency** | `recordCustomerPayment`, `deletePayment`, per-bill confirm dialog, `SettleDue` removed | **Done** | `app.py` (`/api/customers/<id>/receive-payment`), `js/db.js`, `js/customerUtils.js`, `index.html`, `js/app.js` | `tests/test_phase30_ledger_api.py`, `tests/js/db_ledger.test.mjs`, `tests/js/customerUtils.test.mjs`, Chrome CDP checks #3–#8 |
| **C5 — Customer Photos (256×256 JPEG ≤ 40 KB)** | `CustomerPhotoCodec.kt`, `CustomerPhotoProcessor.kt`, repo & Central Sync photo rules | **Done** | `js/customerPhoto.js`, `cashmemo_photo.py`, `app.py`, `js/db.js`, `js/sync/lwwResolver.js`, `js/sync/syncEngine.js`, `js/sync/syncController.js`, `index.html`, `js/app.js` | `tests/test_photo.py`, `tests/js/customerPhoto.test.mjs` (1 skipped block / 2 skipped canvas tests; EXIF-6 verified end-to-end in real Chrome), `tests/test_phase32_photos_api.py`, `tests/js/photos_db_sync.test.mjs`, Chrome CDP checks #9–#14 |
| **C6 — Customer Card & Profile Redesign** | `CustomerAvatar`, `CustomerStatusPill`, `CustomerCard`, `CustomerProfileHistoryDialog` | **Done** | `index.html`, `css/styles.css`, `js/app.js`, `js/customerUtils.js` | `tests/js/customerUtils.test.mjs`, Chrome CDP checks #1, #2, #15 (1280×900 + 360×800 responsive check) |
| **C7 — `DraftStore` v4 Additions** | `PendingCustomerPhotoDraft`, `BillPaymentConfirmDraft`, retired `SettleDueDraft` | **Done** | `js/draftStore.js`, `js/app.js` | `tests/js/draftStore_v4.test.mjs`, Chrome CDP check #16 |

---

## 3. Intentional Differences from Android

1. **Camera Permission Flow:** No custom `"Camera Permission Required"` modal is shown; the browser manages OS/site camera & file permissions natively behind `<input type="file" accept="image/*" capture="environment">` (`Take Photo`) and `<input type="file" accept="image/*">` (`Choose From Gallery`).
2. **HEIC / AVIF Decode Support:** Decoding uncommon phone container formats depends on the host browser's image decoder; unsupported or unreadable image files fail cleanly inside `CashmemoPhoto.processImage` and surface the snackbar `"Could not read selected image. Try another photo."`.
3. **No Temp File / `FileProvider` Cleanup:** Android copies gallery URIs and writes cropped temporary files via `FileProvider`; the browser processes blobs entirely in memory via `Blob`, `createImageBitmap` / `HTMLImageElement`, and `Canvas` -> `Uint8Array`, so no temporary files remain on disk.
4. **Large Font-Scale Layouts:** Android's explicit font-scale Compose branches (`fontScale >= 1.3f`) are handled via responsive CSS flex-wrap layouts, `min-h-[44px]` touch targets, and fullscreen (`100dvh`) sheets at `360px` mobile width rather than Compose density branches.
5. **Retired Dead Dialog Removed:** Android's `@Suppress("UNUSED") SettleDueDialog` (dead code in `CatalogLedgerScreen.kt`) was intentionally omitted, and the legacy web `#paymentSettleModal`, `#btnProfileSettleDue`, `"₹ Pay"` card button, `openSettleDueModal`, and `submitSettleDue` entry points were deleted. *(Domain helpers inside `js/ledgerLogic.js` remain intact so existing unit tests stay backward-compatible.)*

---

## 4. Test Counts (Before vs. After)

| Suite | Before v4 (Phase 28 Baseline) | After v4 (Final Verified Run) | Notes |
|---|---|---|---|
| **Python (`python -m pytest -q`)** | `46 passed` | **`103 passed`** (`0 failed`) | Covers domain math, 300k `round2` parity, `RollForward`, `CustomerLedgerCalculator`, `PaymentAllocator`, `/receive-payment` idempotency, startup self-repair, photo APIs, backup v1–v7, and strict photo validation. |
| **Node (`node --test` across `tests/js/*.test.mjs`)** | `90 passed, 0 failed` (16 files) | **`125 tests: 123 passed, 0 failed, 2 skipped`** (20 files) | The `2 skipped` tests are the optional `node-canvas` integration cases in `tests/js/customerPhoto.test.mjs` (`require('canvas')` is not installed as a devDependency); end-to-end canvas decode/EXIF-6 rotation/256×256 crop/40 KB JPEG encoding was executed in real headless Chrome instead (Check #10 below). |
| **Headless Chrome CDP E2E (`chrome_phase33_verify.py`)** | N/A | **`16 / 16 passed`** (`0` exceptions, `0` console errors) | Executed against isolated temporary `CASHMEMO_DATA_DIR` on Flask `127.0.0.1` across desktop `1280×900` and mobile `360×800`. |

---

## 5. Final Verification Outputs (Observed Verbatim)

### 5.1 Straggler Greps
```text
=== GREP 1: removed Settle Due / old totalPaid formula ===
domain.js:444: matched.totalPaid = 0;
domain.js:453: matched.totalPaid = summary.totalPaid;
cashmemo_ledger.py:155: totalPaid=s["totalPaid"], lastPromiseNote=s["lastStatusNote"],

=== GREP 2: History / Dashboard / CSV / Profile carry-forward usage ===
aiParser.js:306: const hasDue = !carriedTarget && (Domain ? Domain.hasEffectivePendingDue(m) : dueAmt > 0.009);
historyLogic.js:33: memos.reduce((sum, m) => sum + (RF ? RF.effectiveDueOf(m, targets) : Domain.effectiveDue(m)), 0)
historyLogic.js:81: const pending = RF ? RF.isBillPendingDue(m, targets) : Domain.hasEffectivePendingDue(m);
historyLogic.js:133: dayMemos.reduce((s, m) => s + (RF ? RF.effectiveDueOf(m, targets) : Domain.effectiveDue(m)), 0)
customerUtils.js:89: if (RF.isBillPendingDue(memo, targets)) return { kind: 'due', label: `Due ${formatMoney(RF.effectiveDue(memo))}` };
```
No live references remain to `Settle Due`, `paymentSettleModal`, `btnProfileSettleDue`, `openSettleDueModal`, `₹ Pay`, or old incremental `totalPaid +=` formulas.

### 5.2 Appendix Core Module SHA-256 Hashes (Verified Against Appendix Z)
```text
c18685ae9f449d461bbfa6ca8dd77e6e3281e90550f2e8c2b7121e7caca52f05  js/rollForward.js
9671f3d94dc1b08824ad4dd4cebd60fa3603b22fe332e31bb5b305094004fc51  js/ledger.js
0b8f19fa2438a24fe3326aed79f5d8e8a03bf1ed8788f8584a9b2a23d4fec289  js/customerPhoto.js
dbb8e8f9d86bac757f4e08e32be5530874efa86b3d83ce827a41937b99cfd174  js/customerUtils.js
0c718e197a0b69699782e77c20f36a5c70300dca5900a019cca170e1be1ef43b  cashmemo_rollforward.py
03c636e6fd5f9400d2b621b0584efbf66bbd538fb3afbc47429012894852cdda  cashmemo_ledger.py
992d9d69f6e3973136a0b361b61175f3711a3d2b235b8df8bc0200d378122abc  cashmemo_photo.py
```

### 5.3 Real-Browser Section 33.5 & DraftStore v4 Walkthrough Output (Headless Chrome CDP)
```text
1. Customer card shows Due + ₹ 580.00, More Options menu, and no Pay button: PASS
2. Profile shows ₹ 580.00 due, ₹ 4,239.00 billed, ₹ 3,659.00 paid, Billing History (3), #1038 Carried To #1039 & Carried forward into #1039, and exactly 1 Receive Payment button: PASS
3. Mark Bill #1039 As Paid? prefilled with 580: PASS
4. Typing 600 shows exceeds error and disables Confirm: PASS
5. Typing 200 shows partial remaining text ('380.00 stays due on this bill.'): PASS
6. Partial confirm + Undo restores ₹ 580.00 ('Payment undone.'): PASS
7. Full payment shows 'Bill #1039 marked as paid', status becomes Settled (0.00), and #1038 keeps 'Carried To #1039' while carried by #1039: PASS
8. #1038 loses Carried badge when #1039 no longer carries previousDues: PASS
9. Invalid .txt-as-.jpg photo rejected with snackbar ('Could not read selected image. Try another photo.'): PASS
10. EXIF-6 photo processed upright (256x256, 1216 B <= 40960, top=(219, 25, 25), bot=(24, 185, 45), EXIF stripped) & avatars updated live: PASS
11. Reload persistence ({'hasProfileImg': True, 'hasCardImg': True}): PASS
12. Backup export contains customer's photoBase64: PASS
13. Remove Photo returns initials 'KN': PASS
14. Backup replace restore brings customer photoBase64 back: PASS
15. 360px mobile viewport layout check (no horizontal overflow, sheet=360x800): PASS
16. DraftStore v4 reload restore (bill_payment_confirm pid=pay_1797233348191_2b7777 preserved + customer_photo_pending preview restored + readSettleDue()===null): PASS
```

### 5.4 Automated Unit/API Suites Summary
```text
Node (--test across all 20 files under tests/js/*.test.mjs):
# tests 125
# suites 0
# pass 123
# fail 0
# cancelled 0
# skipped 2
# todo 0

Pytest (python -m pytest -q):
103 passed
```

---

## 6. Owner Questions & Items Left for Optional Owner Spot-Check

- **Branch Handling:** Per instructions, `parity-v4` is committed locally and neither merged to `main` nor pushed to GitHub. Would you like `parity-v4` merged/pushed once you review it?
- **Hardware Camera / Live Firebase Cloud Test:** In automated headless Chrome we tested `<input type="file">` with an EXIF-6 rotated JPEG (`Take Photo` maps to `capture="environment"` in the DOM) and simulated Firebase Central Sync via unit tests (`tests/js/photos_db_sync.test.mjs`). Would you like to spot-check hardware mobile camera capture and a live Firebase device-to-web photo sync on your phone?
