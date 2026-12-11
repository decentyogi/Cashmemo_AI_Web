import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Domain = require('../../js/domain.js');
const LedgerLogic = require('../../js/ledgerLogic.js');
const AiParser = require('../../js/aiParser.js');

test('Customers KPI summary and All/Due filter with search', () => {
  const customers = [
    { id: 'c1', name: 'Raju Farm', phoneNumber: '9800011111', address: 'Sasaram', totalPurchased: 1500, outstandingBalance: 500 },
    { id: 'c2', name: 'Meera Plants', phoneNumber: '9800022222', address: 'Gaya', totalPurchased: 800, outstandingBalance: 0 }
  ];

  const kpi = LedgerLogic.computeCustomersSummary(customers);
  assert.equal(kpi.totalCount, 2);
  assert.equal(kpi.dueCount, 1);
  assert.equal(kpi.totalBilled, 2300);
  assert.equal(kpi.totalDue, 500);

  assert.equal(LedgerLogic.filterCustomers(customers, '', 'ALL').length, 2);
  assert.deepEqual(LedgerLogic.filterCustomers(customers, '', 'DUE').map(c => c.id), ['c1']);
  assert.deepEqual(LedgerLogic.filterCustomers(customers, 'gaya', 'ALL').map(c => c.id), ['c2']);
});

test('filterBillsForCustomer excludes Orders and ReceivePayment validates bounds & allocates oldest-first', () => {
  const cust = { id: 'c1', name: 'Raju Farm', phoneNumber: '9800011111', outstandingBalance: 1000 };
  const memos = [
    { id: 'm1', memoType: 'CASH', memoNumber: '1001', date: '01/12/2026', customerName: 'Raju Farm', customerMobile: '9800011111', grandTotal: 400, paidAmount: 0, balanceDue: 400, laterPaid: 0, createdAt: 1000 },
    { id: 'm2', memoType: 'CASH', memoNumber: '1002', date: '02/12/2026', customerName: 'Raju Farm', customerMobile: '9800011111', grandTotal: 600, paidAmount: 0, balanceDue: 600, laterPaid: 0, createdAt: 2000 },
    { id: 'o1', memoType: 'ORDER', memoNumber: '101', date: '03/12/2026', customerName: 'Raju Farm', customerMobile: '9800011111', grandTotal: 900, paidAmount: 0, balanceDue: 900, laterPaid: 0, createdAt: 3000 }
  ];

  const bills = LedgerLogic.filterBillsForCustomer(cust, memos);
  assert.deepEqual(bills.map(b => b.id), ['m2', 'm1']); // Orders excluded, newest first

  const state0 = LedgerLogic.createReceivePaymentState(cust, bills, '05/12/2026');
  assert.equal(state0.maxDue, 1000);
  assert.equal(state0.amountText, '1000');
  assert.equal(state0.note, '');
  assert.equal(state0.date, '05/12/2026');
  assert.equal(state0.openBills.length, 2);

  // Exceeding balance due -> invalid
  const over = LedgerLogic.computeReceivePaymentPreview(cust, state0.openBills, state0.selectedIds, '1200');
  assert.equal(over.exceedsDue, true);
  assert.equal(over.isValid, false);

  // Zero amount -> invalid
  const zero = LedgerLogic.computeReceivePaymentPreview(cust, state0.openBills, state0.selectedIds, '');
  assert.equal(zero.exceedsDue, false);
  assert.equal(zero.isValid, false);

  // Partial payment 500 across both -> allocates m1 (400 Settled) + m2 (100) oldest-first
  const partial = LedgerLogic.computeReceivePaymentPreview(cust, state0.openBills, state0.selectedIds, '500');
  assert.equal(partial.isValid, true);
  assert.equal(partial.remainingDue, 500);
  assert.equal(partial.allocation.allocations.length, 2);
  const rowM1 = partial.billRows.find(r => r.bill.id === 'm1');
  const rowM2 = partial.billRows.find(r => r.bill.id === 'm2');
  assert.match(rowM1.statusText, /Settled$/);
  assert.match(rowM2.statusText, /-\₹\s*100\.00/);

  // Deselecting m1 -> allocates all 500 to m2
  const m2Only = LedgerLogic.computeReceivePaymentPreview(cust, state0.openBills, ['m2'], '500');
  assert.deepEqual(m2Only.allocation.allocations.map(a => [a.memoId, a.amount]), [['m2', 500]]);

  // Payment covered memos mapper
  const billsById = new Map(bills.map(b => [b.id, b]));
  const tags = LedgerLogic.mapPaymentCoveredMemos(
    { allocations: [{ memoId: 'm1', amount: 400 }, { memoId: 'm2', amount: 100 }] },
    billsById
  );
  assert.deepEqual(tags, ['#1001', '#1002']);
});

test('exportMemosCsv excludes Order Memos and exports effectivePaid / effectiveDue', () => {
  const memos = [
    {
      id: 'm1',
      memoType: 'CASH',
      memoNumber: '1001',
      date: '01/12/2026',
      customerName: 'Raju Farm',
      grandTotal: 1000,
      paidAmount: 400,
      balanceDue: 600,
      laterPaid: 600,
      paymentMethod: 'Cash',
      paymentStatusNote: 'Carry Forward'
    },
    {
      id: 'o1',
      memoType: 'ORDER',
      memoNumber: '101',
      date: '02/12/2026',
      customerName: 'Order Cust',
      grandTotal: 500,
      paidAmount: 100,
      balanceDue: 400
    }
  ];

  // Guarantee globalThis.CashmemoDomain is present for exportMemosCsv
  globalThis.CashmemoDomain = Domain;
  const csv = AiParser.exportMemosCsv(memos);
  const lines = csv.trim().split(/\r?\n/);
  assert.equal(lines.length, 2); // header + 1 cash memo (order excluded)
  assert.equal(
    lines[0],
    'MemoNumber,Date,CustomerName,Mobile,Address,Subtotal,Discount,Tax,PreviousDues,GrandTotal,PaidAmount,BalanceDue,PaymentMethod,Status'
  );
  assert.equal(
    lines[1],
    '"1001","01/12/2026","Raju Farm","","",0,0,0,0,1000,1000,0,"Cash","Fully Paid"'
  );
});
