import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const U = require('../../js/customerUtils.js');
const RF = require('../../js/rollForward.js');
const fmt = (n) => `₹ ${Number(n).toFixed(2)}`;

test('initialsFor (ported from CustomerLedgerUiLogicTest)', () => {
  assert.equal(U.initialsFor(''), '');
  assert.equal(U.initialsFor('   '), '');
  assert.equal(U.initialsFor('---'), '');
  assert.equal(U.initialsFor('sample'), 'S');
  assert.equal(U.initialsFor('Sample Buyer'), 'SB');
  assert.equal(U.initialsFor('  sample   buyer  '), 'SB');
  assert.equal(U.initialsFor('Sample Buyer Enterprise Depot'), 'SB');
  assert.equal(U.initialsFor('रमेश कुमार'), 'रक');
  assert.equal(U.initialsFor('ß x'), 'ßX');
  assert.equal(U.initialsFor('(Ravi) 2nd'), 'R2');
  assert.equal(U.initialsFor(null), '');
});

test('customerDisplayNote never shows "Fully Paid" while due, and hides due-ish text when settled', () => {
  const due = { outstandingBalance: 580, lastPromiseNote: 'Fully Paid' };
  assert.equal(U.customerDisplayNote(due), 'Carry Forward');
  assert.equal(U.customerDisplayNote({ ...due, lastPromiseNote: '360 today Full paid + 150 Previous' }), '360 today Full paid + 150 Previous');
  assert.equal(U.customerDisplayNote({ outstandingBalance: 0, lastPromiseNote: 'Carry Forward' }), null);
  assert.equal(U.customerDisplayNote({ outstandingBalance: 0, lastPromiseNote: '500 due next week' }), null);
  assert.equal(U.customerDisplayNote({ outstandingBalance: 0, lastPromiseNote: 'Paid in cash' }), 'Paid in cash');
  assert.equal(U.customerDisplayNote({ outstandingBalance: 100, lastPromiseNote: '   ' }), null);
});

test('filterTwoDecimalAmountInput / formatTwoDecimalAmount', () => {
  const f = U.filterTwoDecimalAmountInput;
  assert.equal(f(''), '');
  assert.equal(f('.'), '0.');
  assert.equal(f('580'), '580');
  assert.equal(f('580.2589'), '580.25');
  assert.equal(f('580.2.'), '580.2');
  assert.equal(f('580.2.3'), '580.23');
  assert.equal(f('ab125.50xyz'), '125.50');
  assert.equal(f('-5'), '5');
  assert.equal(U.formatTwoDecimalAmount(580), '580');
  assert.equal(U.formatTwoDecimalAmount(580.5), '580.5');
  assert.equal(U.formatTwoDecimalAmount(580.25), '580.25');
  assert.equal(U.formatTwoDecimalAmount(-3), '0');
  assert.equal(U.formatTwoDecimalAmount(0.1 + 0.2), '0.3');
});

test('ids follow the app format', () => {
  assert.match(U.newPaymentId(1234), /^pay_1234_[0-9a-f]{6}$/);
  assert.match(U.newAllocationId(2, 1234), /^alloc_1234_2_[0-9a-f]{6}$/);
  assert.notEqual(U.newPaymentId(1), U.newPaymentId(1));
});

test('status pill and history badge', () => {
  assert.deepEqual(U.statusPill({ hasDue: true }), { kind: 'due', label: 'Due' });
  assert.deepEqual(U.statusPill({ hasDue: false }), { kind: 'paid', label: 'Settled' });
  assert.deepEqual(U.statusPill({ hasDue: false, paidLabel: 'Paid' }), { kind: 'paid', label: 'Paid' });
  assert.deepEqual(U.statusPill({ hasDue: true, carriedToMemoNumber: '1039' }), { kind: 'carried', label: 'Carried To #1039' });
  const a = { id: 'A', memoNumber: '1038', createdAt: 1, balanceDue: 709, previousDues: 0, grandTotal: 2059, paidAmount: 1350 };
  const b = { id: 'B', memoNumber: '1039', createdAt: 2, balanceDue: 580, previousDues: 709, grandTotal: 2180, paidAmount: 2309 };
  const c = { id: 'C', memoNumber: '1037', createdAt: 0, balanceDue: 0, previousDues: 0, grandTotal: 500, paidAmount: 500 };
  const t = RF.computeForCustomer([a, b, c]);
  assert.deepEqual(U.historyBadge(a, t, fmt), { kind: 'carried', label: 'Carried To #1039' });
  assert.deepEqual(U.historyBadge(b, t, fmt), { kind: 'due', label: 'Due ₹ 580.00' });
  assert.deepEqual(U.historyBadge(c, t, fmt), { kind: 'paid', label: 'Paid' });
});

test('per-bill payment dialog arithmetic', () => {
  const s = (amountText, due = 580) => U.billPaymentState({ effectiveDue: due, amountText, customerName: 'Sample Buyer', formatMoney: fmt });
  let r = s('580');
  assert.equal(r.isValid, true); assert.equal(r.remainingDue, 0); assert.equal(r.isPartial, false);
  assert.equal(r.body, 'Records ₹ 580.00 received from Sample Buyer today and settles this bill.');
  r = s('200');
  assert.equal(r.isValid, true); assert.equal(r.remainingDue, 380); assert.equal(r.isPartial, true);
  assert.equal(r.body, 'Records ₹ 200.00 received from Sample Buyer today. ₹ 380.00 stays due on this bill.');
  r = s('580.01');
  assert.equal(r.exceedsDue, true); assert.equal(r.isValid, false); assert.equal(r.errorText, 'Cannot exceed bill due (₹ 580.00).'); assert.equal(r.isError, true);
  r = s('580.009'); // rounds to 580.01 -> exceeds
  assert.equal(r.isValid, false);
  r = s('0');
  assert.equal(r.isValid, false); assert.equal(r.errorText, 'Enter an amount greater than zero.');
  r = s('');
  assert.equal(r.isValid, false); assert.equal(r.errorText, ''); assert.equal(r.isError, false);
  assert.equal(r.body, 'Records ₹ 580.00 received from Sample Buyer today and settles this bill.');
  r = U.billPaymentState({ effectiveDue: 100, amountText: '100', customerName: '  ', formatMoney: fmt });
  assert.ok(r.body.includes('from this customer today'));
  assert.equal(U.billPaymentSnackbar({ amount: 200, isPartial: true, billNumber: '1039', formatMoney: fmt }), '₹ 200.00 received for bill #1039');
  assert.equal(U.billPaymentSnackbar({ amount: 580, isPartial: false, billNumber: '1039', formatMoney: fmt }), 'Bill #1039 marked as paid');
});
