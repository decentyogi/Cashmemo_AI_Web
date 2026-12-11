import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const WEB_ROOT = path.resolve(path.dirname(__filename), '..', '..');

function installMockBrowserEnv() {
  const store = new Map();
  const mockLocalStorage = {
    getItem(k) { return store.has(k) ? store.get(k) : null; },
    setItem(k, v) { store.set(String(k), String(v)); },
    removeItem(k) { store.delete(String(k)); },
    clear() { store.clear(); },
    key(i) { return Array.from(store.keys())[i] || null; },
    get length() { return store.size; },
    _dump() { return Object.fromEntries(store.entries()); }
  };
  globalThis.localStorage = mockLocalStorage;
  globalThis.window = globalThis.window || globalThis;
  globalThis.window.SampleData = {
    DEFAULT_BUSINESS_PROFILE: {
      shopNameHindi: '',
      shopNameEnglish: '',
      tagline: '',
      phone: '',
      email: '',
      addressLine1: '',
      addressLine2: '',
      gstin: '',
      currencySymbol: '₹',
      nextMemoNumber: 1001,
      nextOrderNumber: 101,
      defaultTaxPercentage: 0,
      enableTax: false,
      upiVpa: ''
    }
  };
  return { store, mockLocalStorage };
}

const { store, mockLocalStorage } = installMockBrowserEnv();

const Domain = require(path.join(WEB_ROOT, 'js', 'domain.js'));
globalThis.CashmemoDomain = Domain;

const AiParser = require(path.join(WEB_ROOT, 'js', 'aiParser.js'));
globalThis.CashmemoAiParser = AiParser;

const LedgerLogic = require(path.join(WEB_ROOT, 'js', 'ledgerLogic.js'));
globalThis.CashmemoLedgerLogic = LedgerLogic;

const EditorLogic = require(path.join(WEB_ROOT, 'js', 'editorLogic.js'));
globalThis.CashmemoEditorLogic = EditorLogic;

require(path.join(WEB_ROOT, 'js', 'db.js'));
const DB = globalThis.CashmemoDB;

const SyncModels = require(path.join(WEB_ROOT, 'js', 'sync', 'syncModels.js'));
globalThis.CashmemoSyncModels = SyncModels;
const Lww = require(path.join(WEB_ROOT, 'js', 'sync', 'lwwResolver.js'));
globalThis.CashmemoLwwResolver = Lww;
const Numbering = require(path.join(WEB_ROOT, 'js', 'sync', 'syncNumberingCoordinator.js'));
globalThis.CashmemoSyncNumbering = Numbering;
const SyncStoreMod = require(path.join(WEB_ROOT, 'js', 'sync', 'syncStore.js'));
globalThis.CashmemoSyncStore = SyncStoreMod;
const SyncEngineMod = require(path.join(WEB_ROOT, 'js', 'sync', 'syncEngine.js'));
globalThis.CashmemoSyncEngine = SyncEngineMod;

test('1. Symmetric round2, -0 normalization, prevDues, UPI, formatInr', () => {
  assert.equal(Domain.round2(1.005), 1.01);
  assert.equal(Domain.round2(-1.005), -1.01);
  assert.equal(Domain.round2(2.675), 2.68);
  assert.equal(Domain.round2(-2.675), -2.68);
  assert.equal(Domain.round2(0.285), 0.29);
  assert.equal(Domain.round2(25000000.75), 25000000.75);
  assert.equal(Domain.round2(-30000000.555), -30000000.56);
  assert.ok(Object.is(Domain.round2(-0.001), 0));
  assert.ok(Object.is(Domain.round2(-0), 0));
  assert.equal(Domain.round2(NaN), 0);
  assert.equal(Domain.round2(Infinity), 0);
  assert.equal(Domain.round2(-Infinity), 0);

  const calc = Domain.computeMemoCalculation({
    items: [{ quantity: 10000, rate: 3000 }],
    discount: 0,
    discountType: 'amount',
    taxPercentage: 0,
    previousDues: 123.456,
    paidAmount: 0,
    hasCustomPayment: false
  });
  assert.equal(calc.previousDues, 123.46);
  assert.equal(calc.totalPayable, 30000123.46);

  const uri = Domain.buildUpiUri('shop@okaxis', 'Vishal Nursery', 10.005, 'Bill 1');
  assert.ok(uri.includes('am=10.01'), `Expected am=10.01 in ${uri}`);

  assert.equal(Domain.formatInr(-0), '₹ 0.00');
  assert.equal(Domain.formatInr(-0.001), '₹ 0.00');
  assert.equal(Domain.formatInr(NaN), '₹ 0.00');
  assert.equal(Domain.formatInr(Infinity), '₹ 0.00');
});

test('2. CSV injection guard + BOM + app exact columns (text quoted, numbers raw)', () => {
  assert.equal(AiParser.escapeCsvCell('=1+1'), '"\'=1+1"');
  assert.equal(AiParser.escapeCsvCell('  @x'), '"\'  @x"');
  assert.equal(AiParser.escapeCsvCell('-5'), '"\'-5"');
  assert.equal(AiParser.escapeCsvCell('+cmd'), '"\'+cmd"');
  assert.equal(AiParser.escapeCsvCell('\t=cmd'), '"\'\t=cmd"');
  assert.equal(AiParser.escapeCsvCell('\r=cmd'), '"\'\r=cmd"');
  assert.equal(AiParser.escapeCsvCell('a"b'), '"a""b"');
  assert.equal(AiParser.escapeCsvCell('Rose Plant'), '"Rose Plant"');

  const memosCsv = AiParser.exportMemosCsv([
    {
      id: 'm1',
      memoType: 'CASH',
      memoNumber: '=1001',
      date: '03/12/2026',
      customerName: '@Raju',
      customerMobile: '+919876543210',
      customerAddress: 'He said "Hi"',
      subtotal: -5,
      discount: 0,
      taxAmount: 0,
      previousDues: 0,
      grandTotal: 10000000,
      paidAmount: 400,
      laterPaid: 100,
      balanceDue: 600,
      paymentMethod: 'Cash',
      paymentStatusNote: '-pending'
    }
  ]);
  assert.ok(memosCsv.startsWith('\uFEFF'));
  assert.ok(memosCsv.endsWith('\n'));
  const lines = memosCsv.slice(1).trim().split('\n');
  assert.equal(
    lines[0],
    'MemoNumber,Date,CustomerName,Mobile,Address,Subtotal,Discount,Tax,PreviousDues,GrandTotal,PaidAmount,BalanceDue,PaymentMethod,Status'
  );
  // Negative numeric Subtotal stays -5, GrandTotal stays plain decimal 10000000 (not 1.0E7)
  assert.equal(
    lines[1],
    '"\'=1001","03/12/2026","\'@Raju","\'+919876543210","He said ""Hi""",-5,0,0,0,10000000,500,500,"Cash","\'-pending"'
  );

  const ratesCsv = AiParser.exportPlantRatesCsv([
    { name: '=FormulaPlant', category: '-Flower', retailPrice: 120, wholesalePrice: 80 }
  ]);
  assert.ok(ratesCsv.startsWith('\uFEFF'));
  assert.equal(ratesCsv.slice(1).split('\n')[0], 'PlantName,Category,RetailPrice,WholesalePrice');
  assert.equal(ratesCsv.slice(1).split('\n')[1], '"\'=FormulaPlant","\'-Flower",120,80');
});

test('3. Strict single CustomerMatcher rule everywhere', () => {
  // Same phone, different names -> match
  assert.equal(Domain.CustomerMatcher.matches('Ram', '9876543210', 'Ramesh', ' 9876543210 '), true);
  // Different phones, same name -> NO match (including matchesCustomerRecord + LedgerLogic)
  const cust = { id: 'c1', name: 'Ramesh Kumar', phoneNumber: '9876543210' };
  assert.equal(Domain.CustomerMatcher.matches('Ramesh Kumar', '9999999999', cust.name, cust.phoneNumber), false);
  assert.equal(Domain.matchesCustomerRecord('Ramesh Kumar', '9999999999', cust), false);

  const bills = LedgerLogic.filterBillsForCustomer(cust, [
    { id: 'b_same_phone', memoType: 'CASH', customerName: 'Different Name', customerMobile: '9876543210', createdAt: 2 },
    { id: 'b_diff_phone_same_name', memoType: 'CASH', customerName: 'Ramesh Kumar', customerMobile: '9999999999', createdAt: 1 },
    { id: 'b_blank_phone_same_name', memoType: 'CASH', customerName: ' ramesh kumar ', customerMobile: '', createdAt: 3 }
  ]);
  assert.deepEqual(bills.map(b => b.id), ['b_blank_phone_same_name', 'b_same_phone']);

  const pays = LedgerLogic.filterPaymentsForCustomer(cust, [
    { id: 'p_same_name_diff_phone', customerName: 'Ramesh Kumar', customerMobile: '1111111111', createdAt: 1 },
    { id: 'p_same_phone_diff_name', customerName: 'Other', customerMobile: '9876543210', createdAt: 2 },
    { id: 'p_cid', customerId: 'c1', customerName: '', customerMobile: '', createdAt: 3 }
  ]);
  assert.deepEqual(pays.map(p => p.id), ['p_cid', 'p_same_phone_diff_name']);

  // Both blank -> no match
  assert.equal(Domain.CustomerMatcher.matches('', '', '', ''), false);
  assert.equal(Domain.matchesCustomerRecord('', '', { id: 'c2', name: '', phoneNumber: '' }), false);
});

test('4. Save double-tap guard ignores concurrent re-entry', async () => {
  const guard = EditorLogic.createActionGuard();
  const storedBills = [];
  let nextMemoNumber = 1001;

  async function simulatedSaveHandler() {
    return guard.run(async () => {
      const usedNo = nextMemoNumber;
      await new Promise(resolve => setTimeout(resolve, 15));
      storedBills.push({ id: Domain.newId('memo'), memoNumber: String(usedNo) });
      nextMemoNumber += 1;
      return usedNo;
    });
  }

  // Call synchronously twice in a row (simulating double-tap)
  const p1 = simulatedSaveHandler();
  const p2 = simulatedSaveHandler();
  const [r1, r2] = await Promise.all([p1, p2]);

  assert.equal(r1, 1001);
  assert.equal(r2, null);
  assert.equal(storedBills.length, 1);
  assert.equal(nextMemoNumber, 1002);
});

test('5. Backup restore: exact validation messages, malformed rollback, counters, idempotent', async () => {
  globalThis.fetch = async () => { throw new Error('offline'); };
  mockLocalStorage.clear();
  DB.setGeminiApiKey('AIzaKeepSecretKey');
  mockLocalStorage.setItem('cashmemo_business_profile_v2', JSON.stringify({
    shopNameEnglish: 'Existing Nursery',
    nextMemoNumber: 1005,
    nextOrderNumber: 102
  }));
  mockLocalStorage.setItem('cashmemo_memos_v2', JSON.stringify([
    { id: 'keep_b1', memoNumber: '1004', memoType: 'CASH', customerName: 'Ram', grandTotal: 200, paidAmount: 200, balanceDue: 0, createdAt: 100, updatedAt: 100 }
  ]));
  await DB.initDatabase();

  const snapshotBefore = { ...mockLocalStorage._dump() };

  // Validation error messages
  assert.equal((await DB.importFullBackup('')).error, 'Backup file is empty');
  assert.equal((await DB.importFullBackup('   \n  ')).error, 'Backup file is empty');
  assert.equal((await DB.importFullBackup('{broken')).error, 'Invalid backup JSON format');
  assert.equal((await DB.importFullBackup('[]')).error, 'Invalid backup JSON: expected a JSON object');
  assert.equal((await DB.importFullBackup('{}')).error, 'Unrecognized backup file: missing data sections');
  assert.equal((await DB.importFullBackup('{"foo":123}')).error, 'Unrecognized backup file: missing data sections');

  // 3rd bill malformed (non-object or non-finite grandTotal) -> rejected, store byte-identical!
  const corruptThirdBill = JSON.stringify({
    version: 7,
    bills: [
      { id: 'b_good_1', memoNumber: '1010', grandTotal: 100, paidAmount: 100, balanceDue: 0 },
      { id: 'b_good_2', memoNumber: '1011', grandTotal: 200, paidAmount: 200, balanceDue: 0 },
      { id: 'b_bad_3', memoNumber: '1012', grandTotal: 'NOT_A_NUMBER', paidAmount: 0, balanceDue: 0 }
    ]
  });
  const resBadBill = await DB.importFullBackup(corruptThirdBill, 'replace');
  assert.equal(resBadBill.success, false);
  assert.deepEqual(mockLocalStorage._dump(), snapshotBefore);

  // Valid import with null element, prefixed numbers, preserves geminiApiKey & bumps counters
  const validBackup = JSON.stringify({
    version: 7,
    settings: { shopNameEnglish: 'Imported Nursery' },
    bills: [
      { id: 'b_inv', memoNumber: 'INV-1042', memoType: 'CASH', grandTotal: 300, paidAmount: 300, balanceDue: 0, createdAt: 500, updatedAt: 500 },
      null,
      { id: 'o_ord', memoNumber: 'ORD-205', memoType: 'ORDER', orderStatus: 'PENDING', grandTotal: 500, paidAmount: 100, balanceDue: 400, createdAt: 600, updatedAt: 600 },
      { id: 'b_nodigits', memoNumber: 'CASH-FREE', memoType: 'CASH', grandTotal: 50, paidAmount: 50, balanceDue: 0, createdAt: 700, updatedAt: 700 }
    ],
    customers: [{ id: '', name: 'Sita', phoneNumber: '9000011111' }],
    rates: [{ id: '', name: 'Rose', retailPrice: 50, wholesalePrice: 30 }],
    payments: [],
    notes: [],
    todos: []
  });
  const ok1 = await DB.importFullBackup(validBackup, 'merge');
  assert.equal(ok1.success, true);
  assert.equal(DB.getGeminiApiKey(), 'AIzaKeepSecretKey');
  assert.equal(DB.getBusinessProfile().nextMemoNumber, 1043);
  assert.equal(DB.getBusinessProfile().nextOrderNumber, 206);
  assert.equal(DB.getAllMemos().length, 4); // keep_b1 + 3 valid non-null imported bills

  // Second identical import is idempotent
  const ok2 = await DB.importFullBackup(validBackup, 'merge');
  assert.equal(ok2.success, true);
  assert.equal(DB.getBusinessProfile().nextMemoNumber, 1043);
  assert.equal(DB.getBusinessProfile().nextOrderNumber, 206);
});

test('6. Collision-proof IDs: 10,000 IDs generated synchronously are all unique', () => {
  const seen = new Set();
  for (let i = 0; i < 10000; i++) {
    const id = Domain.newId('cust');
    assert.match(id, /^cust_\d+_[0-9a-f]{8}$/);
    seen.add(id);
  }
  assert.equal(seen.size, 10000);
});

test('7. AI-parser numeric guard handles non-finite values and drops trailing .0', () => {
  const parsed = AiParser.parseMemoText(JSON.stringify({
    customerName: 'Ramesh',
    discount: 'NaN',
    taxPercentage: Infinity,
    previousDues: 'abc',
    paidAmount: -20,
    items: [
      { description: 'Rose', quantity: 'NaN', rate: 'Infinity' },
      { description: 'Lily', quantity: 2.0, rate: 50.0 },
      { description: 'Palm', quantity: 1.5, rate: 75.5 }
    ]
  }));
  assert.equal(parsed.discount, '');
  assert.equal(parsed.taxPercentage, '');
  assert.equal(parsed.previousDues, '');
  assert.equal(parsed.paidAmount, '');
  assert.equal(parsed.items[0].quantity, '1');
  assert.equal(parsed.items[0].rate, '0');
  assert.equal(parsed.items[1].quantity, '2');
  assert.equal(parsed.items[1].rate, '50');
  assert.equal(parsed.items[2].quantity, '1.5');
  assert.equal(parsed.items[2].rate, '75.5');

  const parsedCleanOpts = AiParser.parseMemoText(JSON.stringify({
    customerName: 'Sita',
    discount: 25.0,
    taxPercentage: 5.0,
    previousDues: 100.0,
    paidAmount: 500.0,
    items: [{ description: 'Mango', quantity: 3.0, rate: 40.0 }]
  }));
  assert.equal(parsedCleanOpts.discount, '25');
  assert.equal(parsedCleanOpts.taxPercentage, '5');
  assert.equal(parsedCleanOpts.previousDues, '100');
  assert.equal(parsedCleanOpts.paidAmount, '500');

  const rates = AiParser.parseRateList(JSON.stringify([
    { name: 'Rose', retailPrice: 'Infinity', wholesalePrice: 40 },
    { name: 'Bad', retailPrice: 'NaN', wholesalePrice: 'NaN' }
  ]));
  assert.equal(rates.length, 2);
  assert.equal(rates[0].retailPrice, 0);
  assert.equal(rates[0].wholesalePrice, 40);
  assert.equal(rates[0].isValid, true);
  assert.equal(rates[1].retailPrice, 0);
  assert.equal(rates[1].wholesalePrice, 0);
  assert.equal(rates[1].isValid, false);
});

test('8. Central Sync JOIN: local newer wins preserves local edit, adopts remote id & enqueues UPSERT', async () => {
  mockLocalStorage.clear();
  const remote = {
    counters: { nextMemoNo: 1020, nextOrderNo: 105 },
    bills: new Map([
      ['remote_b1', {
        id: 'remote_b1',
        updatedAt: 5000,
        deviceId: 'phone_a',
        deleted: false,
        serverCursor: { seconds: 1700000001, nanoseconds: 0 },
        data: {
          id: 'remote_b1',
          memoNumber: '1015',
          memoType: 'CASH',
          date: '03/12/2026',
          customerName: 'Mohan Nursery',
          grandTotal: 400,
          paidAmount: 100,
          balanceDue: 300,
          createdAt: 4000,
          updatedAt: 5000,
          items: [{ description: 'Rose', quantity: 4, rate: 100, amount: 400 }]
        }
      }]
    ]),
    customers: new Map(),
    plantRates: new Map([
      ['remote_r1', {
        id: 'remote_r1',
        updatedAt: 5000,
        deviceId: 'phone_a',
        deleted: false,
        serverCursor: { seconds: 1700000002, nanoseconds: 0 },
        data: { id: 'remote_r1', name: 'Genda', retailPrice: 30, wholesalePrice: 20, updatedAt: 5000 }
      }]
    ]),
    payments: new Map(),
    notes: new Map(),
    todos: new Map(),
    claims: new Map(),
    settings: null,
    serverSeq: 2,
    async runTransaction(fn) {
      const tx = {
        getEntityMeta: async (entityType, docId) => {
          const map = ({ BILL: remote.bills, PLANT_RATE: remote.plantRates, CUSTOMER: remote.customers })[entityType];
          return map ? (map.get(docId) || null) : null;
        },
        setBill: async (id, env) => { remote.bills.set(id, { ...env, serverCursor: { seconds: 1700000010, nanoseconds: 0 } }); },
        setPlantRate: async (id, env) => { remote.plantRates.set(id, { ...env, serverCursor: { seconds: 1700000011, nanoseconds: 0 } }); }
      };
      return fn(tx);
    },
    async fetchCounters() { return { ...remote.counters }; },
    async fetchShopSettings() { return remote.settings; },
    async fetchAllClaims() { return []; },
    async fetchAllBills() { return Array.from(remote.bills.values()); },
    async fetchAllCustomers() { return Array.from(remote.customers.values()); },
    async fetchAllPlantRates() { return Array.from(remote.plantRates.values()); },
    async fetchAllPayments() { return []; },
    async fetchAllNotes() { return []; },
    async fetchAllTodos() { return []; },
    isTransientError: () => true,
    mapFirestoreError: (e) => e.message
  };

  // Local device has newer offline edits (9000 > remote 5000) under legacy local IDs
  const localDb = {
    settings: { nextMemoNumber: 1016, nextOrderNumber: 101 },
    bills: [{
      id: 'local_legacy_b1',
      memoNumber: '1015',
      memoType: 'CASH',
      date: '03/12/2026',
      customerName: 'mohan nursery',
      grandTotal: 950,
      paidAmount: 950,
      balanceDue: 0,
      createdAt: 4000,
      updatedAt: 9000,
      items: [{ description: 'Rose Grafted', quantity: 5, rate: 190, amount: 950 }]
    }],
    customers: [],
    rates: [{
      id: 'local_legacy_r1',
      name: 'Genda',
      retailPrice: 45,
      wholesalePrice: 30,
      updatedAt: 9500
    }],
    payments: [],
    notes: [],
    todos: []
  };

  const syncStore = new SyncStoreMod.SyncStore();
  syncStore.setSyncEnabled(true);
  const engine = new SyncEngineMod.SyncEngine({
    store: syncStore,
    remoteStore: remote,
    adapter: {
      getSnapshot: () => localDb,
      applyRemotePatch: (patch) => {
        const mergeList = (cur, inc, del) => {
          const map = new Map((cur || []).map(x => [String(x.id), x]));
          (del || []).forEach(id => map.delete(String(id)));
          (inc || []).forEach(it => map.set(String(it.id), it));
          return Array.from(map.values());
        };
        localDb.bills = mergeList(localDb.bills, patch.bills, patch.deletedBillIds);
        localDb.rates = mergeList(localDb.rates, patch.rates, patch.deletedRateIds);
      },
      markBillSynced: () => {},
      takeSafetySnapshot: async () => 'snap_ok'
    }
  });

  const summary = await engine.runFirstTime(SyncModels.FIRST_TIME_MODE.JOIN);
  assert.equal(summary.mergedCount, 2);
  assert.equal(localDb.bills.length, 1);
  assert.equal(localDb.bills[0].id, 'remote_b1');
  assert.equal(localDb.bills[0].grandTotal, 950); // Local newer edit preserved!
  assert.equal(localDb.rates[0].id, 'remote_r1');
  assert.equal(localDb.rates[0].retailPrice, 45); // Local newer rate preserved!

  const outbox = syncStore.getOutbox();
  const billUpsert = outbox.find(o => o.entityType === 'BILL' && o.entityId === 'remote_b1');
  const rateUpsert = outbox.find(o => o.entityType === 'PLANT_RATE' && o.entityId === 'remote_r1');
  assert.ok(billUpsert && billUpsert.op === SyncModels.SYNC_OP.UPSERT);
  assert.ok(rateUpsert && rateUpsert.op === SyncModels.SYNC_OP.UPSERT);

  // Flushing outbox delivers newer local content to remote store
  await engine.flushOutbox();
  assert.equal(remote.bills.get('remote_b1').data.grandTotal, 950);
  assert.equal(remote.plantRates.get('remote_r1').data.retailPrice, 45);
});
