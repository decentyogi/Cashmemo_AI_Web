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
- [x] **Phase 28:** Pre-flight & baseline audit
- [ ] **Phase 29:** Install verified domain modules (`rollForward`, `ledger`, `customerPhoto`, `customerUtils`), shared vectors, Kotlin-exact `round2` parity & supersede old ledger
- [ ] **Phase 30:** Ledger rules on server & client, start-up self-repair, idempotent `/api/customers/<id>/receive-payment`
- [ ] **Phase 31:** History, Dashboard, CSV unified `RollForward.computeAcrossMemos`
- [ ] **Phase 32:** Customer photos storage (`data/customer_photos.json`), API, backup, cleanup, LRU cache & Central Sync rules
- [ ] **Phase 33:** Customer card & Customer Profile redesign, per-bill payment with Undo, photo flows + browser E2E checks
- [ ] **Phase 34:** `DraftStore` v4 additions (`customer_photo_pending`, `bill_payment_confirm`, retire `settle_due`)
- [ ] **Phase 35:** Final sweep, `README.md`, `docs/PARITY_V4_REPORT.md` (leave branch `parity-v4` local)
