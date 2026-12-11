/**
 * Shared Domain Utilities for Cashmemo Web
 * Mirrors Kotlin domain models/utilities in Vishal_Nurshri_Cashmemo.
 */

(function (root) {
  'use strict';

  const MemoType = Object.freeze({
    CASH: Object.freeze({ wireValue: 'CASH', label: 'Cash Memo' }),
    ORDER: Object.freeze({ wireValue: 'ORDER', label: 'Order Memo' })
  });

  const OrderStatus = Object.freeze({
    PENDING: Object.freeze({ wireValue: 'PENDING', label: 'Pending' }),
    DELIVERED: Object.freeze({ wireValue: 'DELIVERED', label: 'Delivered' }),
    CANCELLED: Object.freeze({ wireValue: 'CANCELLED', label: 'Cancelled' })
  });

  const TodoPriority = Object.freeze({
    LOW: Object.freeze({ wireValue: 'LOW', label: 'Low' }),
    MEDIUM: Object.freeze({ wireValue: 'MEDIUM', label: 'Medium' }),
    HIGH: Object.freeze({ wireValue: 'HIGH', label: 'High' })
  });

  const MILLIS_PER_DAY = 86400000;

  const WEYL_STEP = 0x9E3779B9;
  let _weylState = (() => {
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const buf = new Uint32Array(1);
        crypto.getRandomValues(buf);
        return buf[0] >>> 0;
      }
    } catch (_e) {}
    return ((Date.now() ^ Math.floor(Math.random() * 0x100000000)) >>> 0);
  })();

  function hex8() {
    _weylState = (_weylState + WEYL_STEP) >>> 0;
    return _weylState.toString(16).padStart(8, '0');
  }

  function newId(prefix) {
    const clean = String(prefix || 'id').replace(/_+$/, '');
    return `${clean}_${Date.now()}_${hex8()}`;
  }

  function newItemId(index = 0) {
    return `itm_${Number.isFinite(Number(index)) ? Math.trunc(Number(index)) : 0}_${hex8()}`;
  }

  function newAllocId() {
    return `alloc_${hex8()}`;
  }

  function round2(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n === 0) return 0;
    const abs = Math.abs(n), s = String(abs);
    const r = /e/i.test(s) ? Math.round(abs * 100) / 100 : Number(Math.round(Number(s + 'e2')) + 'e-2');
    return r === 0 ? 0 : (n < 0 ? -r : r);
  }

  function parseMemoType(value) {
    return String(value || '').trim().toUpperCase() === 'ORDER' ? 'ORDER' : 'CASH';
  }

  function memoTypeLabel(value) {
    return parseMemoType(value) === 'ORDER' ? 'Order Memo' : 'Cash Memo';
  }

  function parseOrderStatus(value) {
    const s = String(value || '').trim().toUpperCase();
    if (s === 'DELIVERED' || s === 'CANCELLED' || s === 'PENDING') return s;
    return 'PENDING';
  }

  function orderStatusLabel(value) {
    const s = parseOrderStatus(value);
    if (s === 'DELIVERED') return 'Delivered';
    if (s === 'CANCELLED') return 'Cancelled';
    return 'Pending';
  }

  function parseTodoPriority(value) {
    const s = String(value || '').trim().toUpperCase();
    if (s === 'LOW' || s === 'MEDIUM' || s === 'HIGH') return s;
    return 'MEDIUM';
  }

  function effectivePaid(bill, laterPaidOverride) {
    const lp = laterPaidOverride !== undefined
      ? (Number(laterPaidOverride) || 0)
      : (Number(bill?.laterPaid) || 0);
    return round2((Number(bill?.paidAmount) || 0) + lp);
  }

  function effectiveDue(bill, laterPaidOverride) {
    const lp = laterPaidOverride !== undefined
      ? (Number(laterPaidOverride) || 0)
      : (Number(bill?.laterPaid) || 0);
    return round2(Math.max(0, (Number(bill?.balanceDue) || 0) - lp));
  }

  function hasEffectivePendingDue(bill, laterPaidOverride) {
    return effectiveDue(bill, laterPaidOverride) > 0.009;
  }

  function withEffectiveAmounts(bill, laterPaidOverride) {
    const copy = { ...(bill || {}) };
    const ep = effectivePaid(copy, laterPaidOverride);
    const ed = effectiveDue(copy, laterPaidOverride);
    const pending = ed > 0.009;
    copy.paidAmount = ep;
    copy.balanceDue = ed;
    if (parseMemoType(copy.memoType) !== 'ORDER') {
      const note = String(copy.paymentStatusNote || '').trim();
      copy.paymentStatusNote = pending ? (note || 'Carry Forward') : 'Fully Paid';
    }
    delete copy.laterPaid;
    return copy;
  }

  function stripDerivedBillFields(bill) {
    const copy = { ...(bill || {}) };
    delete copy.laterPaid;
    const type = parseMemoType(copy.memoType);
    copy.memoType = type;
    if (type === 'ORDER') {
      copy.orderStatus = parseOrderStatus(copy.orderStatus);
      copy.previousDues = 0;
      copy.dueDate = String(copy.dueDate || '').trim();
      copy.linkedMemoId = String(copy.linkedMemoId || '').trim();
    } else {
      copy.orderStatus = '';
      copy.dueDate = '';
      copy.linkedMemoId = String(copy.linkedMemoId || '').trim();
    }
    return copy;
  }

  function hasPriceForTier(rate, isWholesale) {
    if (!rate) return false;
    const val = isWholesale ? (Number(rate.wholesalePrice) || 0) : (Number(rate.retailPrice) || 0);
    return val > 0;
  }

  function priceForTier(rate, isWholesale) {
    if (!rate) return 0;
    const wholesale = Number(rate.wholesalePrice) || 0;
    const retail = Number(rate.retailPrice) || 0;
    if (isWholesale) {
      return wholesale > 0 ? wholesale : retail;
    }
    return retail > 0 ? retail : wholesale;
  }

  function incrementNextIfNeeded(currentNext, usedNumber, defaultNext = 1001) {
    const cur = Math.max(1, parseInt(currentNext, 10) || defaultNext);
    const digits = String(usedNumber || '').replace(/\D/g, '');
    if (!digits) return cur;
    const used = parseInt(digits, 10);
    return Number.isFinite(used) && used >= cur ? used + 1 : cur;
  }

  function defaultNewMemoNumber(settings, memoType = 'CASH') {
    const s = settings || {};
    if (parseMemoType(memoType) === 'ORDER') {
      return Math.max(1, parseInt(s.nextOrderNumber, 10) || 101);
    }
    return Math.max(1, parseInt(s.nextMemoNumber, 10) || 1001);
  }

  // --- Strict dd/MM/yyyy DateUtils ---
  const DateUtils = {
    todayDdMmYyyy() {
      const now = new Date();
      const d = String(now.getDate()).padStart(2, '0');
      const m = String(now.getMonth() + 1).padStart(2, '0');
      const y = String(now.getFullYear()).padStart(4, '0');
      return `${d}/${m}/${y}`;
    },

    todayEpochDay() {
      const now = new Date();
      const utcMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
      return Math.trunc(utcMs / MILLIS_PER_DAY);
    },

    parseDdMmYyyyUtcMillis(text) {
      const clean = String(text || '').trim();
      const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(clean);
      if (!match) return null;
      const day = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      const year = parseInt(match[3], 10);
      if (year < 1970 || year > 2100 || month < 1 || month > 12 || day < 1) return null;
      const utcMs = Date.UTC(year, month - 1, day);
      const dt = new Date(utcMs);
      if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
        return null;
      }
      return utcMs;
    },

    formatUtcMillisDdMmYyyy(millis) {
      const dt = new Date(Number(millis) || 0);
      const d = String(dt.getUTCDate()).padStart(2, '0');
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const y = String(dt.getUTCFullYear()).padStart(4, '0');
      return `${d}/${m}/${y}`;
    },

    parseDdMmYyyyEpochDay(text) {
      const millis = this.parseDdMmYyyyUtcMillis(text);
      if (millis === null) return null;
      return Math.trunc(millis / MILLIS_PER_DAY);
    },

    dateSortKey(ddMmYyyy) {
      const day = this.parseDdMmYyyyEpochDay(ddMmYyyy);
      return day !== null ? day : Number.POSITIVE_INFINITY;
    },

    isOverdue(ddMmYyyy, referenceEpochDay) {
      const day = this.parseDdMmYyyyEpochDay(ddMmYyyy);
      if (day === null) return false;
      const ref = referenceEpochDay !== undefined ? referenceEpochDay : this.todayEpochDay();
      return day < ref;
    },

    isToday(ddMmYyyy, referenceEpochDay) {
      const day = this.parseDdMmYyyyEpochDay(ddMmYyyy);
      if (day === null) return false;
      const ref = referenceEpochDay !== undefined ? referenceEpochDay : this.todayEpochDay();
      return day === ref;
    },

    isTomorrow(ddMmYyyy, referenceEpochDay) {
      const day = this.parseDdMmYyyyEpochDay(ddMmYyyy);
      if (day === null) return false;
      const ref = referenceEpochDay !== undefined ? referenceEpochDay : this.todayEpochDay();
      return day === ref + 1;
    }
  };

  function cleanGstin(val) {
    const s = String(val || '').trim().toUpperCase();
    if (!s || s === 'NAN' || s === 'N/A' || s === 'NONE' || s === 'NULL') return '';
    return s;
  }

  function isValidGstin(gstin) {
    const clean = cleanGstin(gstin);
    return clean.length === 15 && /^[A-Z0-9]{15}$/.test(clean);
  }

  function isValidUpiVpa(upiVpa) {
    const clean = String(upiVpa || '').trim();
    return Boolean(clean) && clean.toLowerCase() !== 'nan' && clean.includes('@');
  }

  function formatInr(amount, symbol = '₹', includeDecimals = true) {
    const raw = Number(amount);
    const base = (!Number.isFinite(raw) || raw === 0) ? 0 : raw;
    const rounded = includeDecimals ? round2(base) : base;
    const num = rounded === 0 ? 0 : rounded;
    const formatted = num.toLocaleString('en-IN', {
      minimumFractionDigits: includeDecimals ? 2 : 0,
      maximumFractionDigits: includeDecimals ? 2 : 0
    });
    return `${symbol} ${formatted}`;
  }

  function formatEditableNumber(value) {
    const raw = Number(value);
    const clean = (!Number.isFinite(raw) || raw === 0) ? 0 : raw;
    if (clean === 0) return '';
    return clean % 1 === 0 ? String(Math.trunc(clean)) : String(clean);
  }

  function resolveBillQrAmount(paidAmount, totalPayable, balanceDue) {
    const cleanDue = Number.isFinite(Number(balanceDue)) ? Number(balanceDue) : 0;
    if (cleanDue > 0.009) return cleanDue;
    const cleanPaid = Number.isFinite(Number(paidAmount)) ? Number(paidAmount) : 0;
    const cleanTotal = Number.isFinite(Number(totalPayable)) ? Number(totalPayable) : 0;
    if (cleanPaid > 0.009) return cleanPaid;
    if (cleanTotal > 0.009) return cleanTotal;
    return 0;
  }

  function buildUpiUri(upiVpa, payeeName, amount, note = 'Plant Purchase') {
    const cleanVpa = String(upiVpa || '').trim();
    if (!isValidUpiVpa(cleanVpa)) return '';
    const cleanName = String(payeeName || '').trim() || 'Merchant';
    const cleanNote = String(note || '').trim();
    const cleanAmount = round2(amount);
    let uri = `upi://pay?pa=${encodeURIComponent(cleanVpa)}&pn=${encodeURIComponent(cleanName)}`;
    if (cleanAmount > 0.009) {
      uri += `&am=${cleanAmount.toFixed(2)}`;
    }
    uri += '&cu=INR';
    if (cleanNote) {
      uri += `&tn=${encodeURIComponent(cleanNote)}`;
    }
    return uri;
  }

  function computeMemoCalculation({ items, discount, discountType, taxPercentage, previousDues, paidAmount, hasCustomPayment }) {
    let rawSubtotal = 0;
    for (const item of (items || [])) {
      const rawQty = item.quantity !== undefined ? item.quantity : item.qty;
      const q = Math.max(0, Number.isFinite(Number(rawQty)) ? Number(rawQty) : 0);
      const r = Math.max(0, Number.isFinite(Number(item.rate)) ? Number(item.rate) : 0);
      rawSubtotal += q * r;
    }
    const subtotal = round2(rawSubtotal);
    const rawDiscount = Math.max(0, Number.isFinite(Number(discount)) ? Number(discount) : 0);
    let effectiveDiscount = discountType === '%' ? (subtotal * rawDiscount) / 100.0 : rawDiscount;
    if (!Number.isFinite(effectiveDiscount)) effectiveDiscount = 0;
    effectiveDiscount = Math.min(subtotal, Math.max(0, effectiveDiscount));

    const taxableBase = round2(Math.max(0, subtotal - effectiveDiscount));
    const cleanTaxRate = Math.max(0, Number.isFinite(Number(taxPercentage)) ? Number(taxPercentage) : 0);
    const taxAmount = round2((taxableBase * cleanTaxRate) / 100.0);
    const grandTotal = round2(taxableBase + taxAmount);
    const cleanPrevDues = round2(Math.max(0, Number.isFinite(Number(previousDues)) ? Number(previousDues) : 0));
    const totalPayable = round2(grandTotal + cleanPrevDues);

    const cleanPaidInput = Math.max(0, Number.isFinite(Number(paidAmount)) ? Number(paidAmount) : 0);
    const effectivePaidAmt = hasCustomPayment ? round2(cleanPaidInput) : totalPayable;
    const balanceDue = hasCustomPayment ? round2(Math.max(0, totalPayable - effectivePaidAmt)) : 0;
    const changeToReturn = hasCustomPayment ? round2(Math.max(0, effectivePaidAmt - totalPayable)) : 0;

    return {
      subtotal,
      overallDiscountAmount: round2(effectiveDiscount),
      taxableBase,
      taxRate: cleanTaxRate,
      taxAmount,
      grandTotal,
      previousDues: cleanPrevDues,
      totalPayable,
      effectivePaid: effectivePaidAmt,
      balanceDue,
      changeToReturn
    };
  }

  // --- CustomerMatcher ---
  const CustomerMatcher = {
    matches(nameA, phoneA, nameB, phoneB) {
      const cleanPhoneA = String(phoneA || '').trim();
      const cleanPhoneB = String(phoneB || '').trim();
      if (cleanPhoneA && cleanPhoneB) {
        return cleanPhoneA === cleanPhoneB;
      }
      const cleanNameA = String(nameA || '').trim();
      const cleanNameB = String(nameB || '').trim();
      return Boolean(cleanNameA) && cleanNameA.toLowerCase() === cleanNameB.toLowerCase();
    },

    findMatch(customers, name, phone) {
      const cleanName = String(name || '').trim();
      const cleanPhone = String(phone || '').trim();
      if (!cleanName && !cleanPhone) return null;
      return (customers || []).find(c =>
        this.matches(c.name, c.phoneNumber, cleanName, cleanPhone)
      ) || null;
    }
  };

  function matchesCustomerRecord(rawName, rawPhone, customer) {
    if (!customer) return false;
    return CustomerMatcher.matches(rawName, rawPhone, customer.name, customer.phoneNumber);
  }

  function compareMemoSort(a, b) {
    const tDiff = (Number(a?.createdAt) || 0) - (Number(b?.createdAt) || 0);
    if (tDiff !== 0) return tDiff;
    const ma = String(a?.memoNumber || '');
    const mb = String(b?.memoNumber || '');
    return ma < mb ? -1 : ma > mb ? 1 : 0;
  }

  // --- PaymentAllocator ---
  const PaymentAllocator = {
    findOpenBills(customerMemos) {
      const sorted = (customerMemos || [])
        .filter(m => parseMemoType(m?.memoType) !== 'ORDER')
        .slice()
        .sort(compareMemoSort);
      const open = [];
      for (let i = 0; i < sorted.length; i++) {
        const current = sorted[i];
        if (effectiveDue(current) <= 0.009) continue;
        let rolledForward = false;
        for (let j = i + 1; j < sorted.length; j++) {
          if ((Number(sorted[j].previousDues) || 0) > 0.009) {
            rolledForward = true;
            break;
          }
        }
        if (!rolledForward) open.push(current);
      }
      return open;
    },

    allocate(openBills, amount) {
      const sorted = (openBills || []).slice().sort(compareMemoSort);
      const cleanAmount = round2(Math.max(0, Number(amount) || 0));
      let remaining = cleanAmount;
      const allocations = [];
      const shareByMemoId = {};

      for (const bill of sorted) {
        const due = round2(Math.max(0, effectiveDue(bill)));
        const share = (remaining > 0.009 && due > 0.009)
          ? round2(Math.min(remaining, due))
          : 0;
        const memoId = String(bill.id || '');
        shareByMemoId[memoId] = share;
        if (share > 0.009) {
          allocations.push({ memoId, amount: share });
          remaining = round2(Math.max(0, remaining - share));
        }
      }

      const totalAllocated = round2(allocations.reduce((sum, a) => sum + a.amount, 0));
      return {
        allocations,
        shareByMemoId,
        totalAllocated,
        remainingUnallocated: remaining
      };
    }
  };

  // --- CustomerLedgerCalculator ---
  const CustomerLedgerCalculator = {
    calculate(memos, payments = []) {
      const cashMemos = (memos || []).filter(m => parseMemoType(m?.memoType) !== 'ORDER');
      const cleanPayments = Array.isArray(payments) ? payments : [];
      if (cashMemos.length === 0 && cleanPayments.length === 0) {
        return {
          outstanding: 0,
          totalPurchased: 0,
          totalPaid: 0,
          lastStatusNote: 'Fully Paid',
          lastTransactionAt: 0
        };
      }

      const events = [];
      for (const m of cashMemos) {
        events.push({ ts: Number(m.createdAt) || 0, sortOrder: 0, kind: 'memo', obj: m });
      }
      for (const p of cleanPayments) {
        events.push({ ts: Number(p.createdAt) || 0, sortOrder: 1, kind: 'payment', obj: p });
      }
      events.sort((a, b) => (a.ts - b.ts) || (a.sortOrder - b.sortOrder));

      let balance = 0;
      let totalPurchased = 0;
      let totalPaid = 0;
      let lastNote = 'Fully Paid';
      let lastTxAt = 0;

      for (const ev of events) {
        if (ev.kind === 'memo') {
          const m = ev.obj;
          const gt = Number(m.grandTotal) || 0;
          const paid = Number(m.paidAmount) || 0;
          const prev = Number(m.previousDues) || 0;
          const due = Number(m.balanceDue) || 0;
          totalPurchased += gt;
          totalPaid += paid;
          balance = prev > 0.009
            ? round2(Math.max(0, due))
            : round2(Math.max(0, balance + gt - paid));
          lastTxAt = Math.max(lastTxAt, Number(m.createdAt) || 0, Number(m.updatedAt) || 0);
          const note = String(m.paymentStatusNote || '').trim();
          lastNote = balance > 0.009 ? (note || 'Carry Forward') : 'Fully Paid';
        } else {
          const p = ev.obj;
          const amt = Number(p.amount) || 0;
          totalPaid += amt;
          balance = round2(Math.max(0, balance - amt));
          lastTxAt = Math.max(lastTxAt, Number(p.createdAt) || 0);
          const pNote = String(p.note || '').trim();
          lastNote = balance <= 0.009 ? 'Fully Paid' : (pNote || 'Carry Forward');
        }
      }

      const cleanBalance = round2(Math.max(0, balance));
      return {
        outstanding: cleanBalance,
        totalPurchased: round2(totalPurchased),
        totalPaid: round2(totalPaid),
        lastStatusNote: cleanBalance <= 0.009 ? 'Fully Paid' : lastNote,
        lastTransactionAt: lastTxAt
      };
    }
  };

  function reconcileMatchedCustomer(matched, bills, rawName = '', rawPhone = '', rawAddress = '', nowMs = Date.now(), payments = []) {
    const name = String(rawName || '').trim();
    const phone = String(rawPhone || '').trim();
    const addr = String(rawAddress || '').trim();
    const custId = String(matched?.id || '');

    const customerMemos = (bills || []).filter(m =>
      parseMemoType(m?.memoType) !== 'ORDER' &&
      matchesCustomerRecord(m.customerName, m.customerMobile, matched)
    );
    const customerPayments = (payments || []).filter(p =>
      (custId && String(p?.customerId || '') === custId) ||
      matchesCustomerRecord(p.customerName, p.customerMobile, matched)
    );

    matched.name = name || matched.name || '';
    matched.phoneNumber = phone || matched.phoneNumber || '';
    matched.address = addr || matched.address || '';

    if (customerMemos.length === 0 && customerPayments.length === 0) {
      matched.outstandingBalance = 0;
      matched.totalPurchased = 0;
      matched.totalPaid = 0;
      matched.lastPromiseNote = 'Fully Paid';
      matched.lastTransactionAt = Number(matched.lastTransactionAt) || 0;
      return matched;
    }

    const summary = CustomerLedgerCalculator.calculate(customerMemos, customerPayments);
    matched.outstandingBalance = summary.outstanding;
    matched.totalPurchased = summary.totalPurchased;
    matched.totalPaid = summary.totalPaid;
    matched.lastPromiseNote = summary.lastStatusNote;
    matched.lastTransactionAt = summary.lastTransactionAt > 0
      ? summary.lastTransactionAt
      : (Number(matched.lastTransactionAt) || 0);
    return matched;
  }

  function reconcileCustomerFromMemos(customers, bills, rawName, rawPhone, rawAddress = '', nowMs = Date.now(), payments = []) {
    const name = String(rawName || '').trim();
    const phone = String(rawPhone || '').trim();
    if (!name && !phone) return null;
    const matched = CustomerMatcher.findMatch(customers, name, phone);
    if (!matched) return null;
    return reconcileMatchedCustomer(matched, bills, name, phone, rawAddress, nowMs, payments);
  }

  // --- PlantNameMatcher ---
  const PlantNameMatcher = {
    normalize(s) {
      const lower = String(s || '').toLowerCase();
      let out = '';
      for (const ch of lower) {
        const code = ch.charCodeAt(0);
        const isDevanagari = code >= 0x0900 && code <= 0x097f;
        if (isDevanagari || /[\p{L}\p{N}\s]/u.test(ch)) {
          out += ch;
        }
      }
      return out.replace(/\s+/g, ' ').trim();
    },

    keys(name) {
      const raw = String(name || '').trim();
      const result = new Set();
      if (!raw) return result;
      const normWhole = this.normalize(raw);
      if (normWhole) result.add(normWhole);
      const openIdx = raw.indexOf('(');
      if (openIdx !== -1) {
        const before = raw.slice(0, openIdx).trim();
        const normBefore = this.normalize(before);
        if (normBefore) result.add(normBefore);
        const closeIdx = raw.indexOf(')', openIdx + 1);
        if (closeIdx !== -1 && closeIdx > openIdx + 1) {
          const inside = raw.slice(openIdx + 1, closeIdx).trim();
          const normInside = this.normalize(inside);
          if (normInside) result.add(normInside);
        }
      }
      return result;
    },

    matches(a, b) {
      const keysA = this.keys(a);
      const keysB = this.keys(b);
      if (keysA.size === 0 || keysB.size === 0) return false;
      for (const k of keysA) {
        if (keysB.has(k)) return true;
      }
      return false;
    }
  };

  const exported = {
    MemoType,
    OrderStatus,
    TodoPriority,
    parseMemoType,
    memoTypeLabel,
    parseOrderStatus,
    orderStatusLabel,
    parseTodoPriority,
    hex8,
    newId,
    newItemId,
    newAllocId,
    round2,
    effectivePaid,
    effectiveDue,
    hasEffectivePendingDue,
    withEffectiveAmounts,
    stripDerivedBillFields,
    hasPriceForTier,
    priceForTier,
    incrementNextIfNeeded,
    defaultNewMemoNumber,
    DateUtils,
    cleanGstin,
    isValidGstin,
    isValidUpiVpa,
    formatInr,
    formatEditableNumber,
    resolveBillQrAmount,
    buildUpiUri,
    computeMemoCalculation,
    CustomerMatcher,
    matchesCustomerRecord,
    PaymentAllocator,
    CustomerLedgerCalculator,
    reconcileMatchedCustomer,
    reconcileCustomerFromMemos,
    PlantNameMatcher
  };

  root.CashmemoDomain = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }

})(typeof window !== 'undefined' ? window : globalThis);
