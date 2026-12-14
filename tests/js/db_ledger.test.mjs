import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');

function createFakeEnv() {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const win = {
    localStorage,
    fetch: async () => { throw new TypeError('offline in unit test'); }
  };
  win.window = win;
  win.self = win;
  globalThis.localStorage = localStorage;

  for (const rel of [
    'js/sampleData.js',
    'js/domain.js',
    'js/rollForward.js',
    'js/ledger.js',
    'js/customerUtils.js',
    'js/db.js'
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    new Function('window', 'self', 'localStorage', 'fetch', src)(win, win, localStorage, win.fetch);
  }
  return { win, store, DB: win.CashmemoDB };
}

test('offline startup repair recomputes inconsistent localStorage customers and persists', async () => {
  const { store, DB } = createFakeEnv();
  store.set('cashmemo_customers_v2', JSON.stringify([
    {
      id: 'c_kisan',
      name: 'Kisan Nursery',
      phoneNumber: '9800001039',
      outstandingBalance: 580,
      totalPurchased: 4239,
      totalPaid: 0,
      lastPromiseNote: 'Fully Paid',
      lastTransactionAt: 0
    }
  ]));
  store.set('cashmemo_memos_v2', JSON.stringify([
    { id: 'b1038', memoNumber: '1038', memoType: 'CASH', customerName: 'Kisan Nursery', customerMobile: '9800001039', grandTotal: 2059, previousDues: 0, paidAmount: 1350, balanceDue: 709, paymentStatusNote: 'Carry Forward', createdAt: 2000, updatedAt: 2000 },
    { id: 'b1039', memoNumber: '1039', memoType: 'CASH', customerName: 'Kisan Nursery', customerMobile: '9800001039', grandTotal: 2180, previousDues: 709, paidAmount: 2309, balanceDue: 580, paymentStatusNote: 'Carry Forward', createdAt: 3000, updatedAt: 3000 }
  ]));

  const init = await DB.initDatabase();
  assert.equal(init.isBackendOnline, false);
  const repaired = DB.getAllCustomers()[0];
  assert.equal(repaired.outstandingBalance, 580);
  assert.equal(repaired.totalPurchased, 4239);
  assert.equal(repaired.totalPaid, 3659);
  assert.equal(repaired.lastPromiseNote, 'Carry Forward');
});

test('offline DB.receivePayment is idempotent, allocates cleanly, and deletePayment restores summary', async () => {
  const { DB } = createFakeEnv();
  await DB.initDatabase();

  const cust = await DB.saveCustomer({ id: 'c_kisan', name: 'Kisan Nursery', phoneNumber: '9800001039' });
  await DB.saveMemo({ id: 'b1037', memoNumber: '1037', memoType: 'CASH', customerName: 'Kisan Nursery', customerMobile: '9800001039', grandTotal: 0, previousDues: 0, paidAmount: 0, balanceDue: 0, paymentStatusNote: 'Fully Paid', createdAt: 1000, updatedAt: 1000 });
  await DB.saveMemo({ id: 'b1038', memoNumber: '1038', memoType: 'CASH', customerName: 'Kisan Nursery', customerMobile: '9800001039', grandTotal: 2059, previousDues: 0, paidAmount: 1350, balanceDue: 709, paymentStatusNote: 'Carry Forward', createdAt: 2000, updatedAt: 2000 });
  await DB.saveMemo({ id: 'b1039', memoNumber: '1039', memoType: 'CASH', customerName: 'Kisan Nursery', customerMobile: '9800001039', grandTotal: 2180, previousDues: 709, paidAmount: 2309, balanceDue: 580, paymentStatusNote: 'Carry Forward', createdAt: 3000, updatedAt: 3000 });

  await assert.rejects(() => DB.receivePayment('missing', { amount: 50 }), /Customer not found/);
  await assert.rejects(() => DB.receivePayment(cust.id, { amount: 0 }), /greater than zero/);

  const res1 = await DB.receivePayment(cust.id, {
    amount: 200,
    method: 'Cash',
    date: '12/12/2026',
    note: '',
    selectedMemoIds: ['b1039'],
    paymentId: 'pay_offline_200'
  });
  assert.equal(res1.customer.outstandingBalance, 380);
  assert.equal(res1.customer.totalPaid, 3859);
  assert.deepEqual(res1.payment.allocations.map(a => [a.memoId, a.amount]), [['b1039', 200]]);

  // Retry same paymentId -> no-op
  const resDup = await DB.receivePayment(cust.id, {
    amount: 200,
    selectedMemoIds: ['b1039'],
    paymentId: 'pay_offline_200'
  });
  assert.equal(resDup.alreadyApplied, true);
  assert.equal(DB.getAllPayments().length, 1);
  assert.equal(DB.getAllCustomers()[0].outstandingBalance, 380);

  // Pay remaining 380
  const res2 = await DB.receivePayment(cust.id, {
    amount: 380,
    selectedMemoIds: ['b1039'],
    paymentId: 'pay_offline_380'
  });
  assert.equal(res2.customer.outstandingBalance, 0);
  assert.equal(res2.customer.lastPromiseNote, 'Fully Paid');

  // Undo both
  const delUnknown = await DB.deletePayment('nope');
  assert.equal(delUnknown.deleted, false);
  const del2 = await DB.deletePayment('pay_offline_380');
  assert.equal(del2.deleted, true);
  assert.equal(DB.getAllCustomers()[0].outstandingBalance, 380);
  await DB.deletePayment('pay_offline_200');
  assert.equal(DB.getAllCustomers()[0].outstandingBalance, 580);
  assert.equal(DB.getAllCustomers()[0].lastPromiseNote, 'Carry Forward');

  // Carried bill targeted explicitly -> 0 allocations, still updates balance
  const resCarried = await DB.receivePayment(cust.id, {
    amount: 50,
    selectedMemoIds: ['b1038'],
    paymentId: 'pay_offline_carried'
  });
  assert.deepEqual(resCarried.payment.allocations, []);
  assert.equal(DB.getAllCustomers()[0].outstandingBalance, 530);

  // Import v7 backup with broken customer totals -> repaired cleanly
  const imp = await DB.importFullBackup(JSON.stringify({
    version: 7,
    customers: [{ id: 'c_imp', name: 'Broken Imp', phoneNumber: '777', totalPurchased: 1, totalPaid: 0, outstandingBalance: 99, lastPromiseNote: 'Fully Paid' }],
    bills: [{ id: 'b_imp', memoNumber: '2001', memoType: 'CASH', customerName: 'Broken Imp', customerMobile: '777', grandTotal: 500, paidAmount: 100, balanceDue: 400, createdAt: 10, updatedAt: 10 }],
    payments: [], rates: [], notes: [], todos: []
  }), 'replace');
  assert.equal(imp.success, true);
  assert.equal(DB.getAllCustomers()[0].outstandingBalance, 400);
  assert.equal(DB.getAllCustomers()[0].totalPaid, 100);
  assert.equal(DB.getAllCustomers()[0].lastPromiseNote, 'Carry Forward');
});
