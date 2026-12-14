/**
 * Cashmemo Web — Customer ledger
 * Exact port of CustomerLedgerCalculator.kt + PaymentAllocator.kt (Android app @ d7d21e4)
 * plus the app's "reconcile inconsistent customers" repair rule.
 * UMD: window.CashmemoLedger in the browser (needs js/rollForward.js loaded first), module.exports under Node.
 *
 * Callers MUST pass RAW bills (laterPaid = 0 / absent) to calculate(), plus the payment records —
 * otherwise a payment would be counted twice. Use attachLaterPaid() only for display / allocation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rollForward.js'));
  else root.CashmemoLedger = factory(root.CashmemoRollForward);
})(typeof self !== 'undefined' ? self : this, function (RF) {
  'use strict';

  const { round2, EPSILON, isOrder, memoComparator } = RF;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const str = (v) => (v === null || v === undefined ? '' : String(v));
  const isFullyPaidText = (s) => str(s).trim().toLowerCase() === 'fully paid';

  /** CustomerMatcher.matches: both phones present -> phones equal; else non-empty case-insensitive name equality. */
  function matchesIdentity(nameA, phoneA, nameB, phoneB) {
    const pa = str(phoneA).trim();
    const pb = str(phoneB).trim();
    if (pa && pb) return pa === pb;
    const na = str(nameA).trim();
    const nb = str(nameB).trim();
    return na !== '' && na.toLowerCase() === nb.toLowerCase();
  }

  function filterBillsForCustomer(customer, memos) {
    const cPhone = str(customer.phoneNumber).trim();
    const cName = str(customer.name).trim();
    return (memos || [])
      .filter((m) => matchesIdentity(m.customerName, m.customerMobile, cName, cPhone))
      .sort((a, b) => num(b.createdAt) - num(a.createdAt));
  }

  function filterPaymentsForCustomer(customer, payments) {
    const cPhone = str(customer.phoneNumber).trim();
    const cName = str(customer.name).trim();
    return (payments || [])
      .filter((p) => (str(customer.id) !== '' && p.customerId === customer.id) ||
        matchesIdentity(p.customerName, p.customerMobile, cName, cPhone))
      .sort((a, b) => num(b.createdAt) - num(a.createdAt));
  }

  /** Copy of each bill with laterPaid = sum of payment-allocation amounts for that bill. */
  function attachLaterPaid(memos, payments) {
    const byMemo = Object.create(null);
    for (const p of payments || []) {
      for (const a of (p && p.allocations) || []) {
        byMemo[a.memoId] = round2((byMemo[a.memoId] || 0) + num(a.amount));
      }
    }
    return (memos || []).map((m) => Object.assign({}, m, { laterPaid: byMemo[m.id] || 0 }));
  }

  /** @returns {{outstanding, totalPurchased, totalPaid, lastStatusNote, lastTransactionAt}} */
  function calculate(memos, payments) {
    const cashMemos = (memos || []).filter((m) => !isOrder(m));
    const pays = payments || [];
    if (cashMemos.length === 0 && pays.length === 0) {
      return { outstanding: 0, totalPurchased: 0, totalPaid: 0, lastStatusNote: 'Fully Paid', lastTransactionAt: 0 };
    }
    const targets = RF.computeForCustomer(cashMemos);

    const events = [];
    cashMemos.forEach((m) => events.push({ kind: 'memo', ts: num(m.createdAt), order: 0, memo: m }));
    pays.forEach((p) => events.push({ kind: 'pay', ts: num(p.createdAt), order: 1, payment: p }));
    events.sort((a, b) => {
      if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      if (a.kind === 'memo' && b.kind === 'memo') return memoComparator(a.memo, b.memo);
      return 0;
    });

    let balance = 0;
    let totalPurchased = 0;
    let lastNote = 'Fully Paid';
    let lastTxAt = 0;

    for (const ev of events) {
      if (ev.kind === 'memo') {
        const m = ev.memo;
        const grand = num(m.grandTotal);
        totalPurchased += grand;
        const carriedOut = m.id in targets;
        balance = num(m.previousDues) > EPSILON
          ? round2(Math.max(0, num(m.balanceDue)))
          : round2(Math.max(0, balance + grand - num(m.paidAmount)));
        lastTxAt = Math.max(lastTxAt, num(m.createdAt), num(m.updatedAt));
        if (!carriedOut) {
          if (balance > EPSILON) {
            const note = str(m.paymentStatusNote).trim();
            lastNote = note !== '' && !isFullyPaidText(note) ? note : 'Carry Forward';
          } else {
            lastNote = 'Fully Paid';
          }
        }
      } else {
        const p = ev.payment;
        balance = round2(Math.max(0, balance - num(p.amount)));
        lastTxAt = Math.max(lastTxAt, num(p.createdAt));
        if (balance <= EPSILON) lastNote = 'Fully Paid';
        else {
          const note = str(p.note).trim();
          lastNote = note !== '' && !isFullyPaidText(note) ? note : 'Carry Forward';
        }
      }
    }

    const cleanBilled = round2(Math.max(0, totalPurchased));
    const cleanBalance = round2(Math.max(0, balance));
    const reconciledPaid = round2(Math.max(0, cleanBilled - cleanBalance)); // Billed - Paid == Outstanding, always
    const finalNote = cleanBalance <= EPSILON
      ? 'Fully Paid'
      : (lastNote.trim() === '' || isFullyPaidText(lastNote) ? 'Carry Forward' : lastNote);
    return {
      outstanding: cleanBalance,
      totalPurchased: cleanBilled,
      totalPaid: reconciledPaid,
      lastStatusNote: finalNote,
      lastTransactionAt: lastTxAt
    };
  }

  /** Open bills (effectiveDue > 0.009, not rolled forward), oldest first. Needs laterPaid on the bills. */
  function findOpenBills(customerMemos) { return RF.openBillsForCustomer(customerMemos); }

  /** Oldest-first allocation of `amount` over `openBills`, capped at the sum of their dues. */
  function allocate(openBills, amount) {
    const sorted = (openBills || []).slice().sort((a, b) => {
      const c = num(a.createdAt) - num(b.createdAt);
      if (c) return c < 0 ? -1 : 1;
      const x = str(a.memoNumber); const y = str(b.memoNumber);
      return x < y ? -1 : x > y ? 1 : 0;
    });
    let remaining = round2(Math.max(0, num(amount)));
    const allocations = [];
    const shareByMemoId = {};
    for (const bill of sorted) {
      const due = round2(Math.max(0, RF.effectiveDue(bill)));
      const share = remaining > EPSILON && due > EPSILON ? round2(Math.min(remaining, due)) : 0;
      shareByMemoId[bill.id] = share;
      if (share > EPSILON) {
        allocations.push({ memoId: bill.id, amount: share });
        remaining = round2(Math.max(0, remaining - share));
      }
    }
    const totalAllocated = round2(allocations.reduce((s, a) => s + a.amount, 0));
    return { allocations, shareByMemoId, totalAllocated, remainingUnallocated: remaining };
  }

  /** True when a stored customer summary violates the app's consistency rules. */
  function customerNeedsRepair(c) {
    const out = num(c.outstandingBalance);
    const billed = num(c.totalPurchased);
    const paid = num(c.totalPaid);
    const expectedPaid = round2(Math.max(0, billed - out));
    const paidMismatch = Math.abs(expectedPaid - round2(paid)) > EPSILON;
    const note = str(c.lastPromiseNote);
    const noteMismatch = (out > EPSILON && isFullyPaidText(note)) || (out <= EPSILON && !isFullyPaidText(note));
    return paid > billed + EPSILON || paidMismatch || noteMismatch;
  }

  /**
   * reconcileInconsistentCustomers: pure version of CashmemoRepository.reconcileAllInconsistentCustomersLocked.
   * Does nothing unless at least one customer is inconsistent. Returns { customers, changedIds }.
   * memos/payments are RAW (no laterPaid). Customers without any matching bill or payment are left alone.
   */
  function reconcileInconsistentCustomers(customers, memos, payments) {
    const list = customers || [];
    if (list.length === 0 || !list.some(customerNeedsRepair)) return { customers: list, changedIds: [] };
    const allMemos = memos || [];
    const allPayments = payments || [];
    if (allMemos.length === 0 && allPayments.length === 0) return { customers: list, changedIds: [] };

    const changedIds = [];
    const out = list.map((customer) => {
      const custMemos = allMemos.filter((m) => matchesIdentity(m.customerName, m.customerMobile, customer.name, customer.phoneNumber));
      const custPays = allPayments.filter((p) => p.customerId === customer.id ||
        matchesIdentity(p.customerName, p.customerMobile, customer.name, customer.phoneNumber));
      if (custMemos.length === 0 && custPays.length === 0) return customer;
      const s = calculate(custMemos, custPays);
      const changed = Math.abs(s.outstanding - round2(customer.outstandingBalance)) > EPSILON ||
        Math.abs(s.totalPurchased - round2(customer.totalPurchased)) > EPSILON ||
        Math.abs(s.totalPaid - round2(customer.totalPaid)) > EPSILON ||
        s.lastStatusNote !== customer.lastPromiseNote;
      if (!changed) return customer;
      changedIds.push(customer.id);
      return Object.assign({}, customer, {
        outstandingBalance: s.outstanding,
        totalPurchased: s.totalPurchased,
        totalPaid: s.totalPaid,
        lastPromiseNote: s.lastStatusNote,
        lastTransactionAt: s.lastTransactionAt > 0 ? s.lastTransactionAt : customer.lastTransactionAt
      });
    });
    return { customers: out, changedIds };
  }

  return {
    round2, matchesIdentity, filterBillsForCustomer, filterPaymentsForCustomer, attachLaterPaid,
    calculate, findOpenBills, allocate, customerNeedsRepair, reconcileInconsistentCustomers
  };
});
