import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Models = require('../../js/sync/syncModels.js');
const StoreMod = require('../../js/sync/syncStore.js');
const UiHelpers = require('../../js/sync/syncUiHelpers.js');

test('Default Central Sync UI state is OFF and empty', () => {
  const syncStore = new StoreMod.SyncStore();
  const s = syncStore.getState();
  assert.equal(s.syncEnabled, false);
  assert.equal(s.firebaseConfig, null);
  assert.equal(s.initialSetupDone, false);

  const ui = UiHelpers.createDefaultCentralSyncUiState();
  assert.equal(ui.syncEnabled, false);
  assert.equal(ui.status.kind, 'OFF');
  assert.equal(UiHelpers.resolveSectionSummary(ui), 'Off — local device only');
  assert.equal(UiHelpers.resolveChipSpec(ui).visible, false);
});

test('Sync status chip and settings summary reflect online/offline/syncing/attention states', () => {
  const base = {
    syncEnabled: true,
    hasFirebaseConfig: true,
    auth: { kind: 'SIGNED_IN', email: 'shop@nursery.in' },
    connection: 'ONLINE',
    status: { kind: 'SYNCED' }
  };
  assert.deepEqual(UiHelpers.resolveChipSpec(base), {
    visible: true, kind: 'SYNCED', label: 'Synced', tone: 'green'
  });
  assert.equal(UiHelpers.resolveSectionSummary(base), 'All changes synced across devices');

  const syncing = { ...base, status: { kind: 'SYNCING', pendingCount: 3 } };
  assert.equal(UiHelpers.resolveChipSpec(syncing).label, 'Syncing (3)');
  assert.equal(UiHelpers.resolvePlainStatusLine(syncing), 'Uploading 3 local changes…');

  const offline = { ...base, connection: 'OFFLINE' };
  assert.equal(UiHelpers.resolveChipSpec(offline).label, 'Offline');
  assert.equal(UiHelpers.resolvePlainStatusLine(offline), 'Offline — changes saved safely on this device');

  const signedOut = { ...base, auth: { kind: 'SIGNED_OUT', email: '' } };
  assert.equal(UiHelpers.resolveSectionSummary(signedOut), 'On — sign in required');
});

test('parseFirebaseConfig accepts JSON and Firebase Console JS snippets cleanly', () => {
  const snippet = `
    // Paste from Firebase Console
    const firebaseConfig = {
      apiKey: "AIzaFakeKey123",
      authDomain: "nursery-app.firebaseapp.com",
      projectId: "nursery-app",
      appId: "1:123:web:abc",
    };
  `;
  const ok = Models.parseFirebaseConfig(snippet);
  assert.equal(ok.error, null);
  assert.equal(ok.config.projectId, 'nursery-app');
  assert.equal(ok.config.apiKey, 'AIzaFakeKey123');

  const bad = Models.parseFirebaseConfig('{"apiKey": "onlyKey"}');
  assert.equal(bad.config, null);
  assert.match(bad.error, /Missing required/);
});

test('ConflictBillInfo and BillSyncBadge map CONFLICT & PROVISIONAL bills accurately', () => {
  const syncStore = new StoreMod.SyncStore();
  syncStore.upsertMeta({
    entityType: 'BILL',
    entityId: 'b_conf',
    localUpdatedAt: 5000,
    serverUpdatedAt: 0,
    deleted: false,
    pending: false,
    numberState: Models.NUMBER_STATE.CONFLICT,
    claimOwner: 'dev_other'
  });
  syncStore.upsertMeta({
    entityType: 'BILL',
    entityId: 'b_pend',
    localUpdatedAt: 6000,
    serverUpdatedAt: 0,
    deleted: false,
    pending: true,
    numberState: Models.NUMBER_STATE.PROVISIONAL,
    claimOwner: ''
  });

  const bills = [
    { id: 'b_conf', memoNumber: '1020', memoType: 'CASH', customerName: 'Customer Two', date: '29/11/2026', grandTotal: 900 },
    { id: 'b_pend', memoNumber: '1021', memoType: 'CASH', customerName: 'Pending Cust', date: '29/11/2026', grandTotal: 300, isSynced: false },
    { id: 'b_ok', memoNumber: '1019', memoType: 'CASH', customerName: 'Synced Cust', date: '28/11/2026', grandTotal: 450, isSynced: true }
  ];

  const uiMap = syncStore.getBillSyncMetaUiMap(bills);
  assert.equal(uiMap.b_conf.badge, Models.BILL_SYNC_BADGE.DUPLICATE);
  assert.equal(uiMap.b_pend.badge, Models.BILL_SYNC_BADGE.PENDING);
  assert.equal(uiMap.b_ok.badge, Models.BILL_SYNC_BADGE.SYNCED);

  const conflicts = syncStore.getConflictBills(bills, { nextMemoNo: 1022, nextOrderNo: 101 }, bills);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].suggestedNumber, 1022);
  assert.equal(conflicts[0].claimedBy, 'dev_other');
});
