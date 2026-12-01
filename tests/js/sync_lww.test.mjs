import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Models = require('../../js/sync/syncModels.js');
const Lww = require('../../js/sync/lwwResolver.js');
const Numbering = require('../../js/sync/syncNumberingCoordinator.js');
const StoreMod = require('../../js/sync/syncStore.js');
const EngineMod = require('../../js/sync/syncEngine.js');
const Domain = require('../../js/domain.js');

function createFakeRemoteStore() {
  const store = {
    counters: null,
    bills: new Map(),
    customers: new Map(),
    plantRates: new Map(),
    payments: new Map(),
    notes: new Map(),
    todos: new Map(),
    claims: new Map(),
    settings: null,
    serverSeq: 1,
    _nextStamp() {
      this.serverSeq += 1;
      return { seconds: 1700000000 + this.serverSeq, nanoseconds: 0 };
    },
    async runTransaction(fn) {
      const tx = {
        getCounters: async () => store.counters ? { ...store.counters } : null,
        getBill: async (id) => store.bills.get(id) || null,
        getClaim: async (series, number) => store.claims.get(Models.claimDocId(series, number)) || null,
        getEntityMeta: async (entityType, docId) => {
          if (entityType === 'SETTINGS') return store.settings;
          const coll = ({
            BILL: store.bills,
            CUSTOMER: store.customers,
            PLANT_RATE: store.plantRates,
            PAYMENT: store.payments,
            NOTE: store.notes,
            TODO: store.todos
          })[entityType];
          return coll ? (coll.get(docId) || null) : null;
        },
        setCounters: async (c) => { store.counters = { ...c }; },
        setClaim: async (c) => { store.claims.set(Models.claimDocId(c.series, c.number), { ...c }); },
        setBill: async (id, env) => { store.bills.set(id, { ...env, serverCursor: store._nextStamp() }); },
        setCustomer: async (id, env) => { store.customers.set(id, { ...env, serverCursor: store._nextStamp() }); },
        setPlantRate: async (id, env) => { store.plantRates.set(id, { ...env, serverCursor: store._nextStamp() }); },
        setPayment: async (id, env) => { store.payments.set(id, { ...env, serverCursor: store._nextStamp() }); },
        setNote: async (id, env) => { store.notes.set(id, { ...env, serverCursor: store._nextStamp() }); },
        setTodo: async (id, env) => { store.todos.set(id, { ...env, serverCursor: store._nextStamp() }); },
        setShopSettings: async (env) => { store.settings = { ...env, serverCursor: store._nextStamp() }; },
        setDeletedTombstone: async (entityType, docId, deletedAt, deviceId) => {
          const map = ({
            BILL: store.bills,
            CUSTOMER: store.customers,
            PLANT_RATE: store.plantRates,
            PAYMENT: store.payments,
            NOTE: store.notes,
            TODO: store.todos
          })[entityType];
          if (map) {
            map.set(docId, {
              id: docId,
              data: null,
              updatedAt: deletedAt,
              deleted: true,
              deletedAt,
              deviceId,
              serverCursor: store._nextStamp()
            });
          }
        }
      };
      return fn(tx);
    },
    async commitBatchChunked(ops) {
      await store.runTransaction(async (tx) => {
        for (const op of ops) {
          if (op.kind === 'SetBill') await tx.setBill(op.envelope.id, op.envelope);
          else if (op.kind === 'SetClaim') await tx.setClaim(op.claim);
          else if (op.kind === 'SetCounters') await tx.setCounters(op.counters);
          else if (op.kind === 'SetCustomer') await tx.setCustomer(op.envelope.id, op.envelope);
          else if (op.kind === 'SetPlantRate') await tx.setPlantRate(op.envelope.id, op.envelope);
          else if (op.kind === 'SetPayment') await tx.setPayment(op.envelope.id, op.envelope);
          else if (op.kind === 'SetNote') await tx.setNote(op.envelope.id, op.envelope);
          else if (op.kind === 'SetTodo') await tx.setTodo(op.envelope.id, op.envelope);
          else if (op.kind === 'SetShopSettings') await tx.setShopSettings(op.envelope);
        }
      });
    },
    async fetchCounters() { return store.counters ? { ...store.counters } : null; },
    async fetchShopSettings() { return store.settings; },
    async fetchAllClaims() { return Array.from(store.claims.values()); },
    async fetchAllBills(inc) { return Array.from(store.bills.values()).filter(e => inc || !e.deleted); },
    async fetchAllCustomers(inc) { return Array.from(store.customers.values()).filter(e => inc || !e.deleted); },
    async fetchAllPlantRates(inc) { return Array.from(store.plantRates.values()).filter(e => inc || !e.deleted); },
    async fetchAllPayments(inc) { return Array.from(store.payments.values()).filter(e => inc || !e.deleted); },
    async fetchAllNotes(inc) { return Array.from(store.notes.values()).filter(e => inc || !e.deleted); },
    async fetchAllTodos(inc) { return Array.from(store.todos.values()).filter(e => inc || !e.deleted); },
    async fetchChangesSince(entityType, cursor) {
      const map = ({
        BILL: store.bills, CUSTOMER: store.customers, PLANT_RATE: store.plantRates,
        PAYMENT: store.payments, NOTE: store.notes, TODO: store.todos
      })[entityType];
      if (!map) return [];
      return Array.from(map.values()).filter(e => !cursor || Models.compareCursors(e.serverCursor, cursor) > 0);
    },
    isTransientError: () => true,
    mapFirestoreError: (e) => e.message
  };
  return store;
}

test('LWW tie-breaks deterministically by deviceId and respects tombstones', async () => {
  assert.equal(Lww.shouldRemoteWin(5000, 'dev_a', 5000, 'dev_b'), true);
  assert.equal(Lww.shouldRemoteWin(5000, 'dev_b', 5000, 'dev_a'), false);
  assert.equal(Lww.shouldRemoteWin(4000, 'dev_z', 5000, 'dev_a'), true);

  const remoteStore = createFakeRemoteStore();
  const coord = new Numbering.SyncNumberingCoordinator(remoteStore);
  remoteStore.notes.set('note_1', {
    id: 'note_1',
    data: { id: 'note_1', title: 'Stock alert', updatedAt: 1000 },
    updatedAt: 1000,
    deleted: false,
    deviceId: 'dev_a'
  });

  const delOutcome = await coord.pushDeleteTombstoneWithLww('NOTE', 'note_1', 2000, 'dev_b', async (tx) => {
    await tx.setDeletedTombstone('NOTE', 'note_1', 2000, 'dev_b');
  });
  assert.equal(delOutcome, 'APPLIED');
  assert.equal(remoteStore.notes.get('note_1').deleted, true);

  const staleOutcome = await coord.pushUpsertWithLww('NOTE', 'note_1', 1500, 'dev_a', async (tx) => {
    await tx.setNote('note_1', { id: 'note_1', data: { id: 'note_1', title: 'Stale' }, updatedAt: 1500, deviceId: 'dev_a' });
  });
  assert.equal(staleOutcome, 'DROPPED_REMOTE_WINS');
  assert.equal(remoteStore.notes.get('note_1').deleted, true);
});

test('Customer derived ledger fields are stripped on remote push and recomputed locally on pull', () => {
  const dirty = {
    id: 'cust_1',
    name: 'Ramesh',
    phoneNumber: '9876543210',
    address: 'Sasaram',
    outstandingBalance: 9999,
    totalPurchased: 15000,
    totalPaid: 5001,
    lastPromiseNote: 'Tomorrow',
    lastTransactionAt: 123456,
    createdAt: 1000
  };
  const sanitized = Lww.sanitizeCustomerForRemote(dirty);
  assert.equal(sanitized.outstandingBalance, 0);
  assert.equal(sanitized.totalPurchased, 0);
  assert.equal(sanitized.totalPaid, 0);
  assert.equal(sanitized.lastPromiseNote, '');
  assert.equal(sanitized.lastTransactionAt, 0);
  assert.equal(sanitized.name, 'Ramesh');

  const merged = Lww.mergeRemoteCustomerPreservingDerived(
    { id: 'cust_1', name: 'Ramesh Kumar', phoneNumber: '9876543210', address: 'Gaya', outstandingBalance: 8888, totalPurchased: 9999 },
    dirty
  );
  assert.equal(merged.name, 'Ramesh Kumar');
  assert.equal(merged.address, 'Gaya');
  assert.equal(merged.outstandingBalance, 9999);
});

test('ShopSettings allowlist strips sensitive keys and preserves local counters', () => {
  const local = {
    shopNameEnglish: 'My Nursery',
    gstin: 'NaN',
    geminiApiKey: 'AIzaSecretLocalKey',
    firebaseConfig: { apiKey: 'secret' },
    nextMemoNumber: 1050,
    nextOrderNumber: 120,
    upiDefaultNote: 'Walk-in QR'
  };
  const shop = Models.toShopSettings(local);
  assert.equal(shop.gstin, '');
  assert.equal(shop.upiDefaultNote, 'Walk-in QR');
  assert.equal('geminiApiKey' in shop, false);
  assert.equal('firebaseConfig' in shop, false);
  assert.equal('nextMemoNumber' in shop, false);

  const remerged = Models.mergeShopSettingsIntoLocal({ ...shop, shopNameEnglish: 'Synced Nursery', gstin: 'N/A' }, local);
  assert.equal(remerged.shopNameEnglish, 'Synced Nursery');
  assert.equal(remerged.gstin, '');
  assert.equal(remerged.geminiApiKey, 'AIzaSecretLocalKey');
  assert.equal(remerged.nextMemoNumber, 1050);
  assert.equal(remerged.nextOrderNumber, 120);
});

test('JOIN onboarding deduplicates legacy records, preserves local safety backup & recalculates ledgers', async () => {
  const remoteStore = createFakeRemoteStore();
  remoteStore.counters = { nextMemoNo: 1020, nextOrderNo: 105 };
  remoteStore.bills.set('remote_bill_1', {
    id: 'remote_bill_1',
    updatedAt: 5000,
    deviceId: 'phone_1',
    deleted: false,
    serverCursor: { seconds: 1700000001, nanoseconds: 0 },
    data: {
      id: 'remote_bill_1',
      memoNumber: '1015',
      memoType: 'CASH',
      date: '14/05/2026',
      customerName: 'Sita Devi',
      grandTotal: 400,
      paidAmount: 100,
      balanceDue: 300,
      createdAt: 4000,
      updatedAt: 5000,
      items: [{ description: 'Rose', quantity: 4, rate: 100, amount: 400 }]
    }
  });
  remoteStore.customers.set('remote_cust_1', {
    id: 'remote_cust_1',
    updatedAt: 5000,
    deviceId: 'phone_1',
    deleted: false,
    serverCursor: { seconds: 1700000002, nanoseconds: 0 },
    data: { id: 'remote_cust_1', name: 'Sita Devi', phoneNumber: '9876543210', address: 'Sasaram', createdAt: 4000 }
  });

  const localDb = {
    settings: { nextMemoNumber: 1016, nextOrderNumber: 101 },
    bills: [{ id: 'legacy_bill_id', memoNumber: '1015', memoType: 'CASH', date: '14/05/2026', customerName: 'sita devi', grandTotal: 400, paidAmount: 100, balanceDue: 300, createdAt: 3000, updatedAt: 3000 }],
    customers: [{ id: 'legacy_cust_id', name: 'Sita Devi', phoneNumber: '9876543210', address: 'Old Addr' }],
    rates: [],
    payments: [],
    notes: [],
    todos: []
  };

  let snapshotTaken = false;
  const syncStore = new StoreMod.SyncStore();
  const engine = new EngineMod.SyncEngine({
    store: syncStore,
    remoteStore,
    adapter: {
      getSnapshot: () => localDb,
      applyRemotePatch: (patch) => {
        if (patch.settings) localDb.settings = patch.settings;
        const applyList = (cur, inc, del) => {
          const map = new Map(cur.map(x => [String(x.id), x]));
          (del || []).forEach(id => map.delete(String(id)));
          (inc || []).forEach(it => map.set(String(it.id), it));
          return Array.from(map.values());
        };
        localDb.bills = applyList(localDb.bills, patch.bills, patch.deletedBillIds);
        localDb.customers = applyList(localDb.customers, patch.customers, patch.deletedCustomerIds);
        localDb.customers.forEach(c => Domain.reconcileMatchedCustomer(c, localDb.bills, c.name, c.phoneNumber, c.address, Date.now(), localDb.payments));
      },
      markBillSynced: () => {},
      takeSafetySnapshot: async () => { snapshotTaken = true; return 'snap_1'; }
    }
  });

  const summary = await engine.runFirstTime(Models.FIRST_TIME_MODE.JOIN);
  assert.equal(snapshotTaken, true);
  assert.equal(summary.mergedCount, 2); // bill + customer legacy IDs replaced seamlessly
  assert.equal(localDb.bills.length, 1);
  assert.equal(localDb.bills[0].id, 'remote_bill_1');
  assert.equal(localDb.customers.length, 1);
  assert.equal(localDb.customers[0].outstandingBalance, 300);
  assert.equal(localDb.settings.nextMemoNumber, 1020);
});
