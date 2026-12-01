import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Domain = require('../../js/domain.js');
const HistoryLogic = require('../../js/historyLogic.js');

test('computeDashboardStats & computeOrderStats isolate Orders from Sales and count payments', () => {
  const cashMemos = [
    { id: 'c1', memoType: 'CASH', memoNumber: '1001', date: '01/12/2026', grandTotal: 1000, previousDues: 200, paidAmount: 400, balanceDue: 800, laterPaid: 300 },
    { id: 'c2', memoType: 'CASH', memoNumber: '1002', date: '02/12/2026', grandTotal: 500, previousDues: 0, paidAmount: 500, balanceDue: 0, laterPaid: 0 },
    { id: 'o_ignore', memoType: 'ORDER', orderStatus: 'PENDING', grandTotal: 9999, paidAmount: 999, balanceDue: 9000 }
  ];
  const payments = [{ id: 'p1', amount: 300 }];

  const stats = HistoryLogic.computeDashboardStats(cashMemos, payments);
  assert.equal(stats.totalMemos, 2);
  assert.equal(stats.totalSales, 1500); // sum(grandTotal) only, excludes previousDues & Orders
  assert.equal(stats.totalCollected, 1200); // 400 + 500 + 300 payment
  assert.equal(stats.totalPendingDues, 500); // c1 effectiveDue = 800 - 300 = 500

  const orders = [
    { id: 'o1', memoType: 'ORDER', orderStatus: 'PENDING', paidAmount: 200, balanceDue: 800 },
    { id: 'o2', memoType: 'ORDER', orderStatus: 'DELIVERED', paidAmount: 400, balanceDue: 0 },
    { id: 'o3', memoType: 'ORDER', orderStatus: 'CANCELLED', paidAmount: 150, balanceDue: 500 }
  ];
  const oStats = HistoryLogic.computeOrderStats(orders);
  assert.equal(oStats.totalOrders, 3);
  assert.equal(oStats.pendingCount, 1);
  assert.equal(oStats.advanceCollected, 600); // excludes CANCELLED
  assert.equal(oStats.pendingBalance, 800); // PENDING only
});

test('filterOrders sorts PENDING -> DELIVERED -> CANCELLED and overdue ascending, and detects overdue safely', () => {
  const today = Domain.DateUtils.parseDdMmYyyyEpochDay('10/12/2026');
  const orders = [
    { id: 'deliv', memoType: 'ORDER', orderStatus: 'DELIVERED', dueDate: '01/12/2026', createdAt: 5000, items: [] },
    { id: 'p_nodue', memoType: 'ORDER', orderStatus: 'PENDING', dueDate: '', createdAt: 4000, items: [] },
    { id: 'p_late', memoType: 'ORDER', orderStatus: 'PENDING', dueDate: '15/12/2026', createdAt: 3000, items: [] },
    { id: 'p_overdue', memoType: 'ORDER', orderStatus: 'PENDING', dueDate: '05/12/2026', createdAt: 1000, items: [{ description: 'Rose' }] },
    { id: 'canc', memoType: 'ORDER', orderStatus: 'CANCELLED', dueDate: '02/12/2026', createdAt: 6000, items: [] }
  ];

  const sorted = HistoryLogic.filterOrders(orders, '', '', 'ALL');
  assert.deepEqual(sorted.map(o => o.id), ['p_overdue', 'p_late', 'p_nodue', 'deliv', 'canc']);

  assert.equal(HistoryLogic.isOrderOverdue(orders.find(o => o.id === 'p_overdue'), today), true);
  assert.equal(HistoryLogic.isOrderOverdue(orders.find(o => o.id === 'p_late'), today), false);
  assert.equal(HistoryLogic.isOrderOverdue(orders.find(o => o.id === 'deliv'), today), false);
  assert.equal(HistoryLogic.isOrderOverdue(orders.find(o => o.id === 'canc'), today), false);

  assert.deepEqual(HistoryLogic.filterOrders(orders, 'rose', '', 'PENDING').map(o => o.id), ['p_overdue']);
  assert.deepEqual(HistoryLogic.filterOrders(orders, '', '', 'DELIVERED').map(o => o.id), ['deliv']);
});

test('groupMemosByDate uses effectivePaid/effectiveDue and sorts cross-year dd/MM/yyyy descending', () => {
  const memos = [
    { id: 'm_old', memoType: 'CASH', date: '28/12/2025', grandTotal: 500, paidAmount: 500, balanceDue: 0, laterPaid: 0, createdAt: 100 },
    { id: 'm_new1', memoType: 'CASH', date: '02/01/2026', grandTotal: 1000, paidAmount: 200, balanceDue: 800, laterPaid: 500, createdAt: 200 },
    { id: 'm_new2', memoType: 'CASH', date: '02/01/2026', grandTotal: 400, paidAmount: 400, balanceDue: 0, laterPaid: 0, createdAt: 300 },
    { id: 'm_undated', memoType: 'CASH', date: '', grandTotal: 100, paidAmount: 100, balanceDue: 0, laterPaid: 0, createdAt: 50 }
  ];

  const groups = HistoryLogic.groupMemosByDate(memos);
  assert.deepEqual(groups.map(g => g.dateKey), ['02/01/2026', '28/12/2025', 'Undated']);
  assert.equal(groups[0].daySales, 1400);
  assert.equal(groups[0].dayCollected, 1100); // 200+500 + 400
  assert.equal(groups[0].dayDue, 300); // 800-500
});
