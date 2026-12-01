import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..', '..');
const Domain = require(path.join(WEB_ROOT, 'js', 'domain.js'));

const fixturesPath = path.join(WEB_ROOT, 'tests', 'fixtures', 'ledger_vectors.jsonl');
const fixtureLines = fs
  .readFileSync(fixturesPath, 'utf8')
  .split(/\r?\n/)
  .map(l => l.trim())
  .filter(Boolean)
  .map(l => JSON.parse(l));

for (const c of fixtureLines) {
  test(`fixture: ${c.name}`, () => {
    const memos = c.memos || [];
    const payments = c.payments || [];
    const expected = c.expected;

    const openBills = Domain.PaymentAllocator.findOpenBills(memos);
    if ('openIds' in expected) {
      assert.deepEqual(openBills.map(m => m.id), expected.openIds);
    }

    if ('effectiveDue' in expected) {
      assert.ok(Math.abs(Domain.effectiveDue(memos[0]) - expected.effectiveDue) <= 0.005);
    }
    if ('effectivePaid' in expected) {
      assert.ok(Math.abs(Domain.effectivePaid(memos[0]) - expected.effectivePaid) <= 0.005);
    }

    if ('allocateAmount' in c) {
      const alloc = Domain.PaymentAllocator.allocate(openBills, c.allocateAmount);
      if ('allocations' in expected) {
        assert.deepEqual(alloc.allocations, expected.allocations);
      }
      if ('totalAllocated' in expected) {
        assert.ok(Math.abs(alloc.totalAllocated - expected.totalAllocated) <= 0.005);
      }
      if ('remainingUnallocated' in expected) {
        assert.ok(Math.abs(alloc.remainingUnallocated - expected.remainingUnallocated) <= 0.005);
      }
      if ('shareByMemoId' in expected) {
        assert.deepEqual(alloc.shareByMemoId, expected.shareByMemoId);
      }
    }

    if ('ledger' in expected) {
      const ledger = Domain.CustomerLedgerCalculator.calculate(memos, payments);
      const expL = expected.ledger;
      assert.ok(Math.abs(ledger.outstanding - expL.outstanding) <= 0.005);
      assert.ok(Math.abs(ledger.totalPurchased - expL.totalPurchased) <= 0.005);
      assert.ok(Math.abs(ledger.totalPaid - expL.totalPaid) <= 0.005);
      assert.equal(ledger.lastStatusNote, expL.lastStatusNote);
      assert.equal(ledger.lastTransactionAt, expL.lastTransactionAt);
    }
  });
}

test('enums, round2 half-up, effective amounts and counters', () => {
  assert.equal(Domain.parseMemoType(null), 'CASH');
  assert.equal(Domain.parseMemoType('unknown'), 'CASH');
  assert.equal(Domain.parseMemoType('order'), 'ORDER');
  assert.equal(Domain.memoTypeLabel('ORDER'), 'Order Memo');
  assert.equal(Domain.memoTypeLabel('CASH'), 'Cash Memo');

  assert.equal(Domain.parseOrderStatus(undefined), 'PENDING');
  assert.equal(Domain.parseOrderStatus('delivered'), 'DELIVERED');
  assert.equal(Domain.parseOrderStatus('cancelled'), 'CANCELLED');

  assert.equal(Domain.round2(1.005), 1.01);
  assert.equal(Domain.round2(1000.005), 1000.01);
  assert.equal(Domain.round2(-1.005), -1.01);

  const bill = {
    id: 'b1',
    memoType: 'CASH',
    paidAmount: 200,
    balanceDue: 500,
    laterPaid: 500,
    paymentStatusNote: 'Carry Forward'
  };
  assert.equal(Domain.hasEffectivePendingDue(bill), false);
  const eff = Domain.withEffectiveAmounts(bill);
  assert.equal(eff.paidAmount, 700);
  assert.equal(eff.balanceDue, 0);
  assert.equal(eff.paymentStatusNote, 'Fully Paid');
  assert.equal('laterPaid' in eff, false);

  const bill2 = { ...bill, laterPaid: 300, paymentStatusNote: 'Next Friday' };
  const eff2 = Domain.withEffectiveAmounts(bill2);
  assert.equal(Domain.hasEffectivePendingDue(bill2), true);
  assert.equal(eff2.paidAmount, 500);
  assert.equal(eff2.balanceDue, 200);
  assert.equal(eff2.paymentStatusNote, 'Next Friday');

  assert.equal(Domain.incrementNextIfNeeded(1001, 'VN-1005', 1001), 1006);
  assert.equal(Domain.incrementNextIfNeeded(1005, '1002', 1001), 1005);
  assert.equal(Domain.incrementNextIfNeeded(101, '101', 101), 102);
  assert.equal(Domain.defaultNewMemoNumber({ nextMemoNumber: 1020, nextOrderNumber: 115 }, 'ORDER'), 115);
  assert.equal(Domain.defaultNewMemoNumber({ nextMemoNumber: 1020, nextOrderNumber: 115 }, 'CASH'), 1020);
});

test('PlantRate priceForTier and hasPriceForTier', () => {
  const both = { retailPrice: 50, wholesalePrice: 35 };
  assert.equal(Domain.hasPriceForTier(both, false), true);
  assert.equal(Domain.hasPriceForTier(both, true), true);
  assert.equal(Domain.priceForTier(both, false), 50);
  assert.equal(Domain.priceForTier(both, true), 35);

  const retailOnly = { retailPrice: 60, wholesalePrice: 0 };
  assert.equal(Domain.hasPriceForTier(retailOnly, true), false);
  assert.equal(Domain.hasPriceForTier(retailOnly, false), true);
  assert.equal(Domain.priceForTier(retailOnly, true), 60);

  const wholesaleOnly = { retailPrice: 0, wholesalePrice: 40 };
  assert.equal(Domain.hasPriceForTier(wholesaleOnly, false), false);
  assert.equal(Domain.hasPriceForTier(wholesaleOnly, true), true);
  assert.equal(Domain.priceForTier(wholesaleOnly, false), 40);
});

test('DateUtils strict parsing, sorting and relative day comparisons', () => {
  const DU = Domain.DateUtils;
  assert.equal(DU.parseDdMmYyyyEpochDay(''), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('31/02/2026'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('30/02/2026'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('31/04/2026'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('15/13/2026'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('1/1/2026'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('2026-11-26'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('15/11/26'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('31/12/1969'), null);
  assert.equal(DU.parseDdMmYyyyEpochDay('29/02/2026'), null);
  assert.notEqual(DU.parseDdMmYyyyEpochDay('29/02/2028'), null);

  const dates = ['05/01/2027', '28/11/2026', '01/12/2026', '', '15/11/2026'];
  const sorted = [...dates].sort((a, b) => DU.dateSortKey(a) - DU.dateSortKey(b));
  assert.deepEqual(sorted, ['15/11/2026', '28/11/2026', '01/12/2026', '05/01/2027', '']);
  assert.equal(DU.dateSortKey('bad'), Number.POSITIVE_INFINITY);

  const today = DU.parseDdMmYyyyEpochDay('26/11/2026');
  assert.equal(DU.isOverdue('25/11/2026', today), true);
  assert.equal(DU.isOverdue('31/12/2025', today), true);
  assert.equal(DU.isOverdue('26/11/2026', today), false);
  assert.equal(DU.isOverdue('27/11/2026', today), false);
  assert.equal(DU.isOverdue('invalid', today), false);
  assert.equal(DU.isToday('26/11/2026', today), true);
  assert.equal(DU.isToday('27/11/2026', today), false);
  assert.equal(DU.isTomorrow('27/11/2026', today), true);
  assert.equal(DU.isTomorrow('26/11/2026', today), false);

  const millis = DU.parseDdMmYyyyUtcMillis('09/03/2026');
  assert.equal(DU.formatUtcMillisDdMmYyyy(millis), '09/03/2026');
});
