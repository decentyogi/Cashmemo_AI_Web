import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');

const Domain = require(path.join(ROOT, 'js', 'domain.js'));
const RF = require(path.join(ROOT, 'js', 'rollForward.js'));
const Ledger = require(path.join(ROOT, 'js', 'ledger.js'));
const CU = require(path.join(ROOT, 'js', 'customerUtils.js'));
globalThis.CashmemoDomain = Domain;
globalThis.CashmemoRollForward = RF;
globalThis.CashmemoLedger = Ledger;
globalThis.CashmemoCustomerUtils = CU;

const HistoryLogic = require(path.join(ROOT, 'js', 'historyLogic.js'));
const AiParser = require(path.join(ROOT, 'js', 'aiParser.js'));

const customers = [{ id: 'c1', name: 'Kisan Nursery', phoneNumber: '9800001039' }];
const memos = [
  {
    id: 'b1037',
    memoNumber: '1037',
    memoType: 'CASH',
    date: '01/12/2026',
    customerName: 'Kisan Nursery',
    customerMobile: '9800001039',
    subtotal: 0,
    discount: 0,
    taxAmount: 0,
    previousDues: 0,
    grandTotal: 0,
    paidAmount: 0,
    balanceDue: 0,
    laterPaid: 0,
    paymentMethod: 'Cash',
    paymentStatusNote: 'Fully Paid',
    createdAt: 1000
  },
  {
    id: 'b1038',
    memoNumber: '1038',
    memoType: 'CASH',
    date: '02/12/2026',
    customerName: 'Kisan Nursery',
    customerMobile: '9800001039',
    subtotal: 2059,
    discount: 0,
    taxAmount: 0,
    previousDues: 0,
    grandTotal: 2059,
    paidAmount: 1350,
    balanceDue: 709,
    laterPaid: 0,
    paymentMethod: 'Cash',
    paymentStatusNote: 'Carry Forward',
    createdAt: 2000
  },
  {
    id: 'b1039',
    memoNumber: '1039',
    memoType: 'CASH',
    date: '03/12/2026',
    customerName: 'Kisan Nursery',
    customerMobile: '9800001039',
    subtotal: 2180,
    discount: 0,
    taxAmount: 0,
    previousDues: 709,
    grandTotal: 2180,
    paidAmount: 2309,
    balanceDue: 580,
    laterPaid: 0,
    paymentMethod: 'Cash',
    paymentStatusNote: 'Carry Forward',
    createdAt: 3000
  }
];

test('Phase 31: History filter, badges, KPIs, day groups, and CSV obey unified RollForward', () => {
  const targets = RF.computeAcrossMemos(memos, customers);
  assert.deepEqual(targets.b1038, { carriedByMemoId: 'b1039', carriedByMemoNumber: '1039' });
  assert.equal('b1039' in targets, false);

  // Filters
  assert.deepEqual(HistoryLogic.filterMemos(memos, '', '', 'PENDING_DUE', targets).map(m => m.id), ['b1039']);
  assert.deepEqual(HistoryLogic.filterMemos(memos, '', '', 'PAID', targets).map(m => m.id), ['b1037', 'b1038']);

  // Badges
  const fmt = (amt) => Domain.formatInr(amt, '₹', true);
  assert.deepEqual(CU.historyBadge(memos[1], targets, fmt), { kind: 'carried', label: 'Carried To #1039' });
  assert.deepEqual(CU.historyBadge(memos[2], targets, fmt), { kind: 'due', label: 'Due ₹ 580.00' });
  assert.deepEqual(CU.historyBadge(memos[0], targets, fmt), { kind: 'paid', label: 'Paid' });

  // Dashboard KPI equals per-customer outstanding sum
  const ledgerSummary = Ledger.calculate(memos, []);
  const stats = HistoryLogic.computeDashboardStats(memos, [], targets);
  assert.equal(stats.totalPendingDues, ledgerSummary.outstanding);
  assert.equal(stats.totalPendingDues, 580);

  // Day groups: carried bill day due is 0, active due day is 580
  const groups = HistoryLogic.groupMemosByDate(memos, targets);
  const byDate = Object.fromEntries(groups.map(g => [g.dateKey, g]));
  assert.equal(byDate['02/12/2026'].dayDue, 0);
  assert.equal(byDate['03/12/2026'].dayDue, 580);

  // CSV: #1038 BalanceDue = 0, Status = "Carried To #1039"
  const csv = AiParser.exportMemosCsv(memos, targets);
  const lines = csv.slice(1).trim().split('\n');
  assert.equal(lines.length, 4);
  const cols1038 = lines[2].split(',');
  assert.equal(cols1038[0], '"1038"');
  assert.equal(cols1038[11], '0');
  assert.equal(cols1038[13], '"Carried To #1039"');

  const cols1039 = lines[3].split(',');
  assert.equal(cols1039[0], '"1039"');
  assert.equal(cols1039[11], '580');
  assert.equal(cols1039[13], '"Carry Forward"');

  const cols1037 = lines[1].split(',');
  assert.equal(cols1037[11], '0');
  assert.equal(cols1037[13], '"Fully Paid"');

  // withEffectiveAmounts for print/share keeps raw bill's effective numbers intact
  const eff1038 = Domain.withEffectiveAmounts({ ...memos[1], laterPaid: 100 });
  assert.equal(eff1038.paidAmount, 1450);
  assert.equal(eff1038.balanceDue, 609);
});
