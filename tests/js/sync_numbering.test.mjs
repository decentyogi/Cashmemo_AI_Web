import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Models = require('../../js/sync/syncModels.js');
const Numbering = require('../../js/sync/syncNumberingCoordinator.js');
const StoreMod = require('../../js/sync/syncStore.js');
const EngineMod = require('../../js/sync/syncEngine.js');

function createFakeStore() {
  const s = {
    counters: null,
    bills: new Map(),
    claims: new Map(),
    customers: new Map(),
    plantRates: new Map(),
    payments: new Map(),
    notes: new Map(),
    todos: new Map(),
    settings: null,
    seq: 0,
    async runTransaction(fn) {
      const tx = {
        getCounters: async () => (s.counters ? { ...s.counters } : null),
        getBill: async (id) => s.bills.get(id) || null,
        getClaim: async (series, number) => s.claims.get(Models.claimDocId(series, number)) || null,
        getEntityMeta: async (type, id) => (type === 'BILL' ? s.bills.get(id) || null : null),
        setCounters: async (c) => { s.counters = { ...c }; },
        setClaim: async (c) => { s.claims.set(Models.claimDocId(c.series, c.number), { ...c }); },
        setBill: async (id, env) => { s.bills.set(id, { ...env, serverCursor: { seconds: 100 + (++s.seq), nanoseconds: 0 } }); },
        setCustomer: async () => {},
        setPlantRate: async () => {},
        setPayment: async () => {},
        setNote: async () => {},
        setTodo: async () => {},
        setShopSettings: async () => {},
        setDeletedTombstone: async () => {}
      };
      return fn(tx);
    },
    isTransientError: () => true,
    mapFirestoreError: (e) => e.message
  };
  return s;
}

function testBill(id, number = '') {
  return {
    id,
    memoNumber: number,
    date: '29/11/2026',
    customerName: 'Walk-in Buyer',
    grandTotal: 500,
    paidAmount: 500,
    balanceDue: 0,
    memoType: 'CASH'
  };
}

test('autoClaim initializes counter and creates claim doc', async () => {
  const remote = createFakeStore();
  const coord = new Numbering.SyncNumberingCoordinator(remote);

  const res = await coord.claimNumberAndSave({
    bill: testBill('bill_a'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    deviceId: 'dev_1',
    localUpdatedAt: 1000,
    initialLocalCounters: { nextMemoNo: 1017, nextOrderNo: 101 },
    expectedUiNumber: 1017
  });

  assert.deepEqual(res, { kind: 'SAVED', number: 1017, wasBumped: false });
  assert.equal(remote.counters.nextMemoNo, 1018);
  assert.equal(remote.claims.get('cash_1017').billId, 'bill_a');
  assert.equal(remote.bills.get('bill_a').data.memoNumber, '1017');
});

test('autoClaim bumps cleanly when another device claimed previous number first', async () => {
  const remote = createFakeStore();
  remote.counters = { nextMemoNo: 1017, nextOrderNo: 101 };
  const coord = new Numbering.SyncNumberingCoordinator(remote);

  const resA = await coord.claimNumberAndSave({
    bill: testBill('bill_a'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    deviceId: 'dev_a',
    localUpdatedAt: 1000,
    initialLocalCounters: { nextMemoNo: 1001, nextOrderNo: 101 },
    expectedUiNumber: 1017
  });
  const resB = await coord.claimNumberAndSave({
    bill: testBill('bill_b'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    deviceId: 'dev_b',
    localUpdatedAt: 1005,
    initialLocalCounters: { nextMemoNo: 1001, nextOrderNo: 101 },
    expectedUiNumber: 1017
  });

  assert.deepEqual(resA, { kind: 'SAVED', number: 1017, wasBumped: false });
  assert.deepEqual(resB, { kind: 'SAVED', number: 1018, wasBumped: true });
  assert.equal(remote.counters.nextMemoNo, 1019);
  assert.equal(remote.claims.get('cash_1017').billId, 'bill_a');
  assert.equal(remote.claims.get('cash_1018').billId, 'bill_b');
});

test('exactClaim returns TAKEN without overwriting existing owner & retries are idempotent', async () => {
  const remote = createFakeStore();
  remote.counters = { nextMemoNo: 1017, nextOrderNo: 101 };
  const coord = new Numbering.SyncNumberingCoordinator(remote);

  const first = await coord.claimNumberAndSave({
    bill: testBill('bill_a'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'EXACT', number: 1017 },
    deviceId: 'dev_a',
    localUpdatedAt: 1000,
    initialLocalCounters: { nextMemoNo: 1001, nextOrderNo: 101 }
  });
  assert.deepEqual(first, { kind: 'SAVED', number: 1017, wasBumped: false });

  // Retry on same billId never burns a second number
  const retry = await coord.claimNumberAndSave({
    bill: testBill('bill_a'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    deviceId: 'dev_a',
    localUpdatedAt: 1001,
    initialLocalCounters: { nextMemoNo: 1001, nextOrderNo: 101 },
    expectedUiNumber: 1017
  });
  assert.deepEqual(retry, { kind: 'SAVED', number: 1017, wasBumped: false });
  assert.equal(remote.counters.nextMemoNo, 1018);

  const taken = await coord.claimNumberAndSave({
    bill: testBill('bill_b'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'EXACT', number: 1017 },
    deviceId: 'dev_b',
    localUpdatedAt: 2000,
    initialLocalCounters: { nextMemoNo: 1001, nextOrderNo: 101 }
  });
  assert.equal(taken.kind, 'TAKEN');
  assert.equal(taken.requested, 1017);
  assert.equal(taken.suggestion, 1018);
  assert.equal(taken.claimedByDeviceId, 'dev_a');
  assert.equal(remote.bills.has('bill_b'), false);
});

test('offline provisional save enqueues CLAIM, flags CONFLICT when taken, and resolves cleanly', async () => {
  const remote = createFakeStore();
  remote.counters = { nextMemoNo: 1017, nextOrderNo: 101 };

  // Another device claims #1017 online
  const coord = new Numbering.SyncNumberingCoordinator(remote);
  await coord.claimNumberAndSave({
    bill: testBill('bill_online'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    deviceId: 'dev_a',
    localUpdatedAt: 1000,
    initialLocalCounters: { nextMemoNo: 1017, nextOrderNo: 101 }
  });

  // Web device saves offline #1017
  const localDb = {
    settings: { nextMemoNumber: 1017, nextOrderNumber: 101 },
    bills: [],
    customers: [],
    rates: [],
    payments: [],
    notes: [],
    todos: []
  };
  const syncStore = new StoreMod.SyncStore();
  syncStore.setSyncEnabled(true);

  const engine = new EngineMod.SyncEngine({
    store: syncStore,
    remoteStore: remote,
    adapter: {
      getSnapshot: () => localDb,
      applyRemotePatch: (p) => { if (p.settings) localDb.settings = p.settings; },
      markBillSynced: (id, num, synced) => {
        const b = localDb.bills.find(x => x.id === id);
        if (b) {
          if (num != null) b.memoNumber = num;
          b.isSynced = synced;
        }
      }
    }
  });

  const saveLocal = async (payload) => {
    const idx = localDb.bills.findIndex(b => b.id === payload.id);
    if (idx >= 0) localDb.bills[idx] = payload;
    else localDb.bills.push(payload);
    return payload;
  };

  const offRes = await engine.claimNumberAndSave({
    bill: testBill('bill_offline', ''),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    expectedUiNumber: 1017,
    canActOnline: false,
    onSaveLocalBill: saveLocal
  });
  assert.equal(offRes.kind, 'OFFLINE');
  assert.equal(offRes.number, 1017);
  assert.equal(syncStore.getOutbox().length, 1);

  // Flush when back online -> detects conflict cleanly without dropping local bill
  const flushRes = await engine.flushOutbox({ canActOnline: true });
  assert.equal(flushRes.flushedAll, true);
  assert.equal(flushRes.conflictEvents.length, 1);
  assert.equal(syncStore.getOutbox().length, 0);

  const meta = syncStore.getMeta('BILL', 'bill_offline');
  assert.equal(meta.numberState, Models.NUMBER_STATE.CONFLICT);
  assert.equal(meta.claimOwner, 'dev_a');

  const conflicts = syncStore.getConflictBills(localDb.bills, { nextMemoNo: 1018, nextOrderNo: 101 }, localDb.bills);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].suggestedNumber, 1018);

  // User picks suggested 1018 -> resolves conflict & syncs
  const resolved = await engine.resolveConflict({
    billId: 'bill_offline',
    newNumber: 1018,
    canActOnline: true,
    onSaveLocalBill: saveLocal
  });
  assert.equal(resolved.kind, 'SAVED');
  assert.equal(resolved.number, 1018);
  assert.equal(syncStore.getMeta('BILL', 'bill_offline').numberState, Models.NUMBER_STATE.CONFIRMED);
  assert.equal(remote.bills.get('bill_offline').data.memoNumber, '1018');
});

test('Cash and Order number series stay independent', async () => {
  const remote = createFakeStore();
  remote.counters = { nextMemoNo: 1010, nextOrderNo: 105 };
  const coord = new Numbering.SyncNumberingCoordinator(remote);

  const cashRes = await coord.claimNumberAndSave({
    bill: testBill('cash_1'),
    series: Models.NUMBER_SERIES.CASH,
    mode: { type: 'AUTO' },
    deviceId: 'dev_a',
    localUpdatedAt: 1000,
    initialLocalCounters: remote.counters
  });
  const ordRes = await coord.claimNumberAndSave({
    bill: { ...testBill('ord_1'), memoType: 'ORDER' },
    series: Models.NUMBER_SERIES.ORDER,
    mode: { type: 'AUTO' },
    deviceId: 'dev_a',
    localUpdatedAt: 1010,
    initialLocalCounters: remote.counters
  });

  assert.equal(cashRes.number, 1010);
  assert.equal(ordRes.number, 105);
  assert.equal(remote.counters.nextMemoNo, 1011);
  assert.equal(remote.counters.nextOrderNo, 106);
});
