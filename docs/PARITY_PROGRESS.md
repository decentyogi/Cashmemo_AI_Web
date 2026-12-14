# Cashmemo Web Parity Progress

## v4 (Phases 28–35 · Android `Vishal_Nurshri_Cashmemo` @ `d7d21e4`)

### Baseline Audit (Phase 28)
- **Classification:** **B2 — v2 + v3 applied** (`parity-v4` created from `parity-v3` @ `feeaf42`)
- **Android spec ref:** `d7d21e4` (`Merge branch 'feature/customer-profile-carryforward-photo' into main`, verified up to date with `origin/main`)
- **Existing Web baseline verified:**
  - `/api/payments` present in `app.py` (v2 payments store & ledger)
  - `js/draftStore.js` & `js/billRenderer.js` present (`v3` complete, `docs/PARITY_V3_REPORT.md` present)
  - Legacy Round-1/v2 UI entry points still active and scheduled for removal/redesign in Phase 33: `#customerProfileModal`, `#paymentSettleModal`, `#btnProfileSettleDue`
  - **Baseline test counts:** `python -m pytest -q` -> **46 passed**; `node --test` (all 16 files under `tests/js/`) -> **90 passed, 0 failed**
  - Working tree note: pre-existing untracked/unstaged edits in `data/*.json` are local runtime data and must never be committed.

### Phase Checklist
- [x] **Phase 28:** Pre-flight & baseline audit (`127b825`)
- [x] **Phase 29:** Install verified domain modules (`rollForward`, `ledger`, `customerPhoto`, `customerUtils`), shared vectors (`ledger_vectors.json`, `photo_vectors.json`), Kotlin-exact `round2` parity (`300k` seeded tests in JS & Python) & supersede old ledger (`js/domain.js`, `cashmemo_domain.py`, `js/billRenderer.js`, updated v2 `ledger_vectors.jsonl` lines 11/15 for `Billed - Paid == Outstanding`). Verified: `node --test` `117` total (`115 passed, 0 failed, 2 skipped` in `customerPhoto.test.mjs` due to optional `canvas` devDependency absent); `pytest -q` `98 passed`.
- [x] **Phase 30:** Ledger rules on server & client (`app.py`, `js/db.js`): `create_app()` + `ensure_data_files()` startup self-repair (`repair_inconsistent_customers_once()`, no-op mtime when consistent), post-restore repair check, `POST /api/customers/<id>/receive-payment` & `DB.receivePayment` (idempotent `paymentId`, `laterPaid` attached, carried-bill 0 allocations preserved, legacy `/pay` delegation), `DELETE /api/payments/<id>` returning `deleted: True|False`. Verified: `node --test` `119` total (`117 passed, 0 failed, 2 skipped`); `pytest -q` `101 passed`.
- [x] **Phase 31:** History, Dashboard & CSV unified `RollForward.computeAcrossMemos` (`js/historyLogic.js`, `js/aiParser.js`, `js/db.js`, `js/app.js`, `tests/js/history_rollforward.test.mjs`): memoized `getAcrossRollForwardTargets`, `"Pending Due"`/`"Paid"` chips, `"Carried To #N"` cream badge, `effectiveDueOf` in Dashboard KPI & day groups, CSV `BalanceDue=0` & `Status="Carried To #N"`. Verified: `node --test` `120` total (`118 passed, 0 failed, 2 skipped`); `pytest -q` `101 passed`.
- [x] **Phase 32:** Customer photos storage (`data/customer_photos.json`), API (`GET /api/customer-photos`, `GET/PUT/DELETE /api/customers/<id>/photo`, `GET /api/customers?includePhotos=0`), backup v7 photo preservation & replace cleanup, `js/db.js` offline store + 64-entry LRU cache (`getCustomerPhotoDataUrl`), & Central Sync photo rules (`lwwResolver.js`, `syncEngine.js`, `syncController.js`, `docs/SYNC_WEB.md`). Verified: `node --test` `122` total (`120 passed, 0 failed, 2 skipped` in `customerPhoto.test.mjs` due to optional `canvas` devDependency absent); `pytest -q` `103 passed`.
- [x] **Phase 33:** Customer card & Customer Profile redesign, per-bill payment with Undo (`#billPaymentModal`, `#profileSnackbarHost`), and Customer Photo flows (`#customerPhotoSheetModal`, `#customerPhotoPreviewModal`, remove confirm) in `index.html`, `css/styles.css`, `js/app.js`; removed old `#paymentSettleModal`, `#btnProfileSettleDue`, and `"₹ Pay"` card button (`js/ledgerLogic.js` domain functions preserved). Verified: headless Chrome CDP 15/15 Section 33.5 checks (`#1037/#1038/#1039` carried badge & single `Receive Payment`, `600` validation & `200` Undo -> `₹ 580.00`, full payment -> Settled, `#1038` uncarried on `#1039` edit, corrupt `.jpg` rejection, EXIF-6 rotated photo cropped upright 256×256 JPEG `1216 B <= 40960 B` w/ EXIF stripped, reload persistence, backup export `photoBase64` & restore, photo removal -> `KN`, 360px mobile overflow check), `node --test` `122` total (`120 passed, 0 failed, 2 skipped`), `pytest -q` `103 passed`.
- [ ] **Phase 34:** `DraftStore` v4 additions (`customer_photo_pending`, `bill_payment_confirm`, retire `settle_due`)
- [ ] **Phase 35:** Final sweep, `README.md`, `docs/PARITY_V4_REPORT.md` (leave branch `parity-v4` local)
