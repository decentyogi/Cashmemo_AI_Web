/**
 * Cashmemo Web — RollForward
 * Exact port of domain/util/RollForward.kt (Android app @ d7d21e4).
 * Single source of truth for "which bill was carried forward into a later bill".
 * UMD: window.CashmemoRollForward in the browser, module.exports under Node. No dependencies.
 *
 * Bill shape (only these keys are read):
 *   id, memoNumber, createdAt (ms), memoType ('CASH'|'ORDER'), previousDues, balanceDue,
 *   laterPaid (derived from payment allocations; 0 when absent), customerName, customerMobile
 * Targets are plain objects:  { [billId]: { carriedByMemoId, carriedByMemoNumber } }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CashmemoRollForward = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const EPSILON = 0.009;
  const LONG_MAX = 9223372036854775807n;
  const LONG_MIN = -9223372036854775808n;

  /** Kotlin-exact round2: BigDecimal.valueOf(x).setScale(2, HALF_UP). Shortest-repr decimal, half away from zero. */
  function round2(value) {
    const v = Number(value);
    if (!Number.isFinite(v) || v === 0) return 0;
    let s = String(Math.abs(v));
    if (/e/i.test(s)) return Math.abs(v) >= 1 ? v : 0; // 1e21+ is already an integer; <1e-6 rounds to 0
    const dot = s.indexOf('.');
    let intPart = dot === -1 ? s : s.slice(0, dot);
    let frac = dot === -1 ? '' : s.slice(dot + 1);
    if (frac.length <= 2) {
      const out = Number(intPart + '.' + frac.padEnd(2, '0'));
      return v < 0 ? (out === 0 ? 0 : -out) : out;
    }
    const roundUp = frac.charCodeAt(2) >= 53; // digit >= 5 -> HALF_UP
    let scaled = BigInt(intPart + frac.slice(0, 2));
    if (roundUp) scaled += 1n;
    const str = scaled.toString().padStart(3, '0');
    const out = Number(str.slice(0, -2) + '.' + str.slice(-2));
    return v < 0 ? (out === 0 ? 0 : -out) : out;
  }

  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const str = (v) => (v === null || v === undefined ? '' : String(v));

  function isOrder(m) { return str(m && m.memoType).trim().toUpperCase() === 'ORDER'; }
  function effectiveDue(m) { return round2(Math.max(0, num(m.balanceDue) - num(m.laterPaid))); }
  function hasEffectivePendingDue(m) { return effectiveDue(m) > EPSILON; }

  /** Kotlin String.toLongOrNull() for ASCII digits: optional sign, digits only, must fit in a signed 64-bit Long. */
  function numericMemoNumber(s) {
    const t = str(s).trim();
    if (!/^[+-]?[0-9]+$/.test(t)) return null;
    const b = BigInt(t);
    return b > LONG_MAX || b < LONG_MIN ? null : b;
  }

  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

  /** createdAt, then numeric memoNumber (non-numeric sorts last), then memoNumber string, then id. */
  function memoComparator(a, b) {
    let c = cmp(num(a.createdAt), num(b.createdAt));
    if (c) return c;
    const na = numericMemoNumber(a.memoNumber);
    const nb = numericMemoNumber(b.memoNumber);
    c = cmp(na === null ? LONG_MAX : na, nb === null ? LONG_MAX : nb);
    if (c) return c;
    c = cmp(str(a.memoNumber), str(b.memoNumber));
    if (c) return c;
    return cmp(str(a.id), str(b.id));
  }

  function newTargets() { return Object.create(null); }

  /** Maps each rolled-forward bill id to the EARLIEST strictly later cash bill that carries dues forward. */
  function computeForCustomer(customerMemos) {
    const sorted = (customerMemos || []).filter((m) => !isOrder(m)).sort(memoComparator);
    const result = newTargets();
    if (sorted.length < 2) return result;
    let earliestLaterCarry = null;
    for (let i = sorted.length - 1; i >= 0; i--) {
      const current = sorted[i];
      if (earliestLaterCarry && hasEffectivePendingDue(current)) {
        result[current.id] = {
          carriedByMemoId: earliestLaterCarry.id,
          carriedByMemoNumber: earliestLaterCarry.memoNumber
        };
      }
      if (num(current.previousDues) > EPSILON) earliestLaterCarry = current;
    }
    return result;
  }

  /** Actively due and not rolled forward cash bills, oldest first (allocation order). */
  function openBillsForCustomer(customerMemos) {
    const sortedCash = (customerMemos || []).filter((m) => !isOrder(m)).sort(memoComparator);
    if (sortedCash.length === 0) return [];
    const targets = computeForCustomer(sortedCash);
    return sortedCash.filter((m) => hasEffectivePendingDue(m) && !(m.id in targets));
  }

  function isBillPendingDue(memo, targets) {
    return !isOrder(memo) && hasEffectivePendingDue(memo) && !(memo.id in (targets || {}));
  }

  function effectiveDueOf(memo, targets) {
    return memo.id in (targets || {}) ? 0 : effectiveDue(memo);
  }

  /**
   * Targets across ALL bills, grouping bills with the same identity rules as CustomerMatcher
   * (phones equal if both have one, else case-insensitive name). Mirrors the profile screen.
   */
  function computeAcrossMemos(memos, customers) {
    const cashMemos = (memos || []).filter((m) => !isOrder(m));
    const result = newTargets();
    if (cashMemos.length < 2) return result;

    const byPhone = new Map();
    const byNameWhenCustHasNoPhone = new Map();
    const byName = new Map();
    const push = (map, key, idx) => { if (!map.has(key)) map.set(key, []); map.get(key).push(idx); };

    (customers || []).forEach((cust, idx) => {
      const phone = str(cust.phoneNumber).trim();
      const nameLower = str(cust.name).trim().toLowerCase();
      if (phone) push(byPhone, phone, idx);
      else if (nameLower) push(byNameWhenCustHasNoPhone, nameLower, idx);
      if (nameLower) push(byName, nameLower, idx);
    });

    const customerBuckets = new Map(); // customer index -> memos
    const unassigned = [];
    const addTo = (idx, memo) => { if (!customerBuckets.has(idx)) customerBuckets.set(idx, []); customerBuckets.get(idx).push(memo); };

    for (const memo of cashMemos) {
      const mPhone = str(memo.customerMobile).trim();
      const mName = str(memo.customerName).trim().toLowerCase();
      if (!mPhone && !mName) continue;
      let matched = false;
      if (mPhone) {
        (byPhone.get(mPhone) || []).forEach((i) => { addTo(i, memo); matched = true; });
        if (mName) (byNameWhenCustHasNoPhone.get(mName) || []).forEach((i) => { addTo(i, memo); matched = true; });
      } else {
        (byName.get(mName) || []).forEach((i) => { addTo(i, memo); matched = true; });
      }
      if (!matched) unassigned.push(memo);
    }

    // Ascending customer index = the iteration order Kotlin's HashMap<Int,…> gives for realistic sizes.
    [...customerBuckets.keys()].sort((a, b) => a - b).forEach((idx) => {
      const bucket = customerBuckets.get(idx);
      if (bucket.length >= 2) Object.assign(result, computeForCustomer(bucket));
    });

    if (unassigned.length >= 2) {
      const phoneForName = new Map();
      for (const memo of unassigned) {
        const mPhone = str(memo.customerMobile).trim();
        const mName = str(memo.customerName).trim().toLowerCase();
        if (mPhone && mName && !phoneForName.has(mName)) phoneForName.set(mName, mPhone);
      }
      const buckets = new Map();
      for (const memo of unassigned) {
        const mPhone = str(memo.customerMobile).trim();
        const mName = str(memo.customerName).trim().toLowerCase();
        let key;
        if (mPhone) key = 'p:' + mPhone;
        else if (mName) key = phoneForName.has(mName) ? 'p:' + phoneForName.get(mName) : 'n:' + mName;
        else continue;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(memo);
      }
      for (const bucket of buckets.values()) {
        if (bucket.length >= 2) Object.assign(result, computeForCustomer(bucket));
      }
    }
    return result;
  }

  return {
    EPSILON, round2, isOrder, effectiveDue, hasEffectivePendingDue, numericMemoNumber,
    memoComparator, computeForCustomer, openBillsForCustomer, isBillPendingDue,
    effectiveDueOf, computeAcrossMemos
  };
});
