// node --test "tests/js/*.test.mjs"
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const RF = require('../../js/rollForward.js');
const L = require('../../js/ledger.js');
const V = JSON.parse(readFileSync(path.join(here, '../fixtures/ledger_vectors.json'), 'utf8'));
const plain = (o) => JSON.parse(JSON.stringify(o));

test('round2 is Kotlin-exact (BigDecimal HALF_UP on the shortest repr)', () => {
  const cases = [[1.005, 1.01], [2.675, 2.68], [-1.005, -1.01], [0.004, 0], [-0.004, 0], [1.115, 1.12], [0.285, 0.29],
    [123.456, 123.46], [0.1 + 0.2, 0.3], [709, 709], [2059 - 1350, 709], [NaN, 0], [Infinity, 0]];
  for (const [input, want] of cases) assert.equal(RF.round2(input), want, `round2(${input})`);
  assert.ok(Object.is(RF.round2(-0.004), 0), 'never returns -0');
});

test('roll-forward vectors (ported from RollForwardTest.kt + extras)', () => {
  for (const c of V.rollForward) {
    const targets = RF.computeForCustomer(c.memos);
    assert.deepEqual(plain(targets), c.targets, c.name);
    assert.deepEqual(RF.openBillsForCustomer(c.memos).map((m) => m.id), c.openIds, c.name + ' (open)');
    assert.deepEqual(L.findOpenBills(c.memos).map((m) => m.id), c.openIds, c.name + ' (allocator open)');
    for (const id of c.orderIds || []) {
      const order = c.memos.find((m) => m.id === id);
      assert.equal(RF.isBillPendingDue(order, targets), false, c.name + ' (order never pending)');
    }
  }
});

test('computeAcrossMemos buckets exactly like the profile screen', () => {
  for (const c of V.across) {
    const targets = RF.computeAcrossMemos(c.memos, c.customers);
    assert.deepEqual(plain(targets), c.targets, c.name);
    if (c.historyPendingSum !== undefined) {
      const sum = RF.round2(c.memos.reduce((s, m) => s + RF.effectiveDueOf(m, targets), 0));
      assert.equal(sum, c.historyPendingSum, c.name + ' (history pending sum)');
      let perCustomer = 0;
      for (const cust of c.customers) {
        const mine = c.memos.filter((m) => c.customerMemoIds[cust.id].includes(m.id));
        const out = L.calculate(mine, []).outstanding;
        assert.equal(out, c.perCustomerOutstanding[cust.id], c.name + ' outstanding ' + cust.id);
        perCustomer += out;
      }
      assert.equal(RF.round2(perCustomer), sum, 'History pending == sum of per-customer outstanding');
    }
  }
});

test('ledger vectors (ported from CustomerLedgerCalculatorTest.kt + extras)', () => {
  for (const c of V.ledger) assert.deepEqual(L.calculate(c.memos, c.payments), c.expected, c.name);
});

test('allocator vectors', () => {
  for (const c of V.allocate) {
    const open = L.findOpenBills(c.memos);
    assert.deepEqual(open.map((m) => m.id), c.openIds, c.name);
    const r = L.allocate(open, c.amount);
    assert.deepEqual(r.allocations, c.allocations, c.name);
    assert.equal(r.remainingUnallocated, c.remainingUnallocated, c.name);
    assert.equal(r.totalAllocated, c.totalAllocated, c.name);
    for (const [id, due] of Object.entries(c.effectiveDue || {})) assert.equal(RF.effectiveDue(c.memos.find((m) => m.id === id)), due);
  }
});

test('Billed - Paid == Outstanding holds on 40 generated bill/payment sequences', () => {
  for (const c of V.random) {
    const s = L.calculate(c.memos, c.payments);
    assert.ok(Math.abs(s.outstanding - c.expectedOutstanding) <= 0.02, `${c.name}: ${s.outstanding} vs ${c.expectedOutstanding}`);
    assert.ok(Math.abs(s.outstanding - RF.round2(s.totalPurchased - s.totalPaid)) <= 0.02, c.name + ' invariant');
    assert.ok(s.totalPaid <= s.totalPurchased + 0.009, c.name + ' paid <= billed');
  }
});

test('reconcileInconsistentCustomers repairs only inconsistent, matched customers', () => {
  for (const c of V.reconcile) {
    const before = plain(c.customers);
    const { customers, changedIds } = L.reconcileInconsistentCustomers(c.customers, c.memos, c.payments);
    assert.deepEqual(changedIds, c.expected.changedIds, c.name);
    for (const id of c.expected.unchanged) assert.deepEqual(customers.find((x) => x.id === id), before.find((x) => x.id === id), c.name + ' ' + id);
    for (const id of c.expected.changedIds) assert.deepEqual(
      Object.fromEntries(Object.keys(c.expected[id]).map((k) => [k, customers.find((x) => x.id === id)[k]])), c.expected[id], c.name);
    assert.deepEqual(c.customers, before, 'input is not mutated');
  }
});

test('attachLaterPaid sums allocations per bill', () => {
  const bills = [{ id: 'a' }, { id: 'b' }];
  const pays = [{ allocations: [{ memoId: 'a', amount: 100.1 }, { memoId: 'b', amount: 5 }] }, { allocations: [{ memoId: 'a', amount: 0.2 }] }];
  const out = L.attachLaterPaid(bills, pays);
  assert.deepEqual(out.map((m) => m.laterPaid), [100.3, 5]);
  assert.equal(bills[0].laterPaid, undefined, 'input not mutated');
});

test('filters match by id, then identity; newest first', () => {
  const cust = { id: 'cust_1', name: 'Sample Customer', phoneNumber: '9000000001' };
  const mk = (id, name, phone, createdAt) => ({ id, customerName: name, customerMobile: phone, createdAt });
  const bills = L.filterBillsForCustomer(cust, [mk('m1', 'Sample Customer', '9000000001', 100), mk('m4', 'Other Buyer', '9000000099', 400),
    mk('m3', 'sample customer', '', 300), mk('m2', 'Sample Customer Office', '9000000001', 200)]);
  assert.deepEqual(bills.map((m) => m.id), ['m3', 'm2', 'm1']);
  const pays = L.filterPaymentsForCustomer(cust, [{ id: 'p1', customerId: 'cust_1', amount: 500, createdAt: 150 },
    { id: 'p3', customerId: 'cust_9', customerName: 'Other Buyer', customerMobile: '9000000099', createdAt: 350 },
    { id: 'p2', customerId: '', customerName: 'Sample Customer', customerMobile: '9000000001', createdAt: 250 }]);
  assert.deepEqual(pays.map((p) => p.id), ['p2', 'p1']);
});
