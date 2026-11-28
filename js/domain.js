/**
 * Shared Domain Utilities for Cashmemo Web
 * Mirrors Kotlin domain models/utilities in Vishal_Nurshri_Cashmemo.
 */

(function (window) {
  'use strict';

  function round2(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.round((num + Number.EPSILON) * 100) / 100;
  }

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
    const num = Number.isFinite(Number(amount)) ? Number(amount) : 0;
    const formatted = num.toLocaleString('en-IN', {
      minimumFractionDigits: includeDecimals ? 2 : 0,
      maximumFractionDigits: includeDecimals ? 2 : 0
    });
    return `${symbol} ${formatted}`;
  }

  function formatEditableNumber(value) {
    const clean = Number.isFinite(Number(value)) ? Number(value) : 0;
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
    const cleanAmount = Number.isFinite(Number(amount)) ? Number(amount) : 0;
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
    const cleanPrevDues = Math.max(0, Number.isFinite(Number(previousDues)) ? Number(previousDues) : 0);
    const totalPayable = round2(grandTotal + cleanPrevDues);

    const cleanPaidInput = Math.max(0, Number.isFinite(Number(paidAmount)) ? Number(paidAmount) : 0);
    const effectivePaid = hasCustomPayment ? round2(cleanPaidInput) : totalPayable;
    const balanceDue = hasCustomPayment ? round2(Math.max(0, totalPayable - effectivePaid)) : 0;
    const changeToReturn = hasCustomPayment ? round2(Math.max(0, effectivePaid - totalPayable)) : 0;

    return {
      subtotal,
      overallDiscountAmount: round2(effectiveDiscount),
      taxableBase,
      taxRate: cleanTaxRate,
      taxAmount,
      grandTotal,
      previousDues: cleanPrevDues,
      totalPayable,
      effectivePaid,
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

  function syncCustomerFromBillLocally(customers, bill, nowMs = Date.now()) {
    const name = String(bill.customerName || '').trim();
    const phone = String(bill.customerMobile || '').trim();
    const addr = String(bill.customerAddress || '').trim();
    if (!name && !phone) return null;

    const matched = CustomerMatcher.findMatch(customers, name, phone);
    if (!matched) return null;

    const oldBal = Number(matched.outstandingBalance) || 0;
    const billGt = Number(bill.grandTotal) || 0;
    const paidNow = Number(bill.paidAmount) || 0;
    const balDue = Number(bill.balanceDue) || 0;
    const prevDues = Number(bill.previousDues) || 0;

    const newBal = (prevDues >= oldBal && oldBal > 0)
      ? round2(Math.max(0, balDue))
      : round2(Math.max(0, oldBal + (billGt - paidNow)));

    matched.name = name || matched.name || '';
    matched.phoneNumber = phone || matched.phoneNumber || '';
    matched.address = addr || matched.address || '';
    matched.outstandingBalance = newBal;
    matched.totalPurchased = round2((Number(matched.totalPurchased) || 0) + billGt);
    matched.totalPaid = round2((Number(matched.totalPaid) || 0) + paidNow);
    matched.lastPromiseNote = newBal > 0.009 ? 'Carry Forward' : 'Fully Paid';
    matched.lastTransactionAt = Number(bill.updatedAt) || nowMs;
    return matched;
  }

  function reconcileMatchedCustomer(matched, bills, rawName = '', rawPhone = '', rawAddress = '', nowMs = Date.now()) {
    const name = String(rawName || '').trim();
    const phone = String(rawPhone || '').trim();
    const addr = String(rawAddress || '').trim();
    const cName = String(matched.name || '');
    const cPhone = String(matched.phoneNumber || '');

    const customerMemos = (bills || [])
      .filter(m => String(m.memoType || 'CASH').toUpperCase() !== 'ORDER')
      .filter(m => CustomerMatcher.matches(m.customerName, m.customerMobile, cName, cPhone))
      .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));

    if (customerMemos.length === 0) {
      matched.name = name || cName;
      matched.phoneNumber = phone || cPhone;
      matched.address = addr || matched.address || '';
      matched.outstandingBalance = 0;
      matched.totalPurchased = 0;
      matched.totalPaid = 0;
      matched.lastPromiseNote = 'Fully Paid';
      matched.lastTransactionAt = Number(matched.lastTransactionAt) || nowMs;
      return matched;
    }

    let runningBal = 0;
    let sumPurchased = 0;
    let sumPaid = 0;
    customerMemos.forEach((m, idx) => {
      const gt = Number(m.grandTotal) || 0;
      const paid = Number(m.paidAmount) || 0;
      const due = Number(m.balanceDue) || 0;
      const prev = Number(m.previousDues) || 0;
      sumPurchased += gt;
      sumPaid += paid;
      if (idx === 0) {
        runningBal = due;
      } else if (prev > 0.009 || (prev >= runningBal && runningBal > 0.009)) {
        runningBal = due;
      } else {
        runningBal = round2(Math.max(0, runningBal + (gt - paid)));
      }
    });

    const cleanBal = round2(Math.max(0, runningBal));
    const latest = customerMemos[customerMemos.length - 1];
    const latestNote = String(latest.paymentStatusNote || '').trim() || 'Carry Forward';

    matched.name = name || cName;
    matched.phoneNumber = phone || cPhone;
    matched.address = addr || matched.address || '';
    matched.outstandingBalance = cleanBal;
    matched.totalPurchased = round2(sumPurchased);
    matched.totalPaid = round2(sumPaid);
    matched.lastPromiseNote = cleanBal > 0.009 ? latestNote : 'Fully Paid';
    matched.lastTransactionAt = Number(latest.updatedAt) || Number(latest.createdAt) || nowMs;
    return matched;
  }

  function reconcileCustomerFromMemos(customers, bills, rawName, rawPhone, rawAddress = '', nowMs = Date.now()) {
    const name = String(rawName || '').trim();
    const phone = String(rawPhone || '').trim();
    if (!name && !phone) return null;
    const matched = CustomerMatcher.findMatch(customers, name, phone);
    if (!matched) return null;
    return reconcileMatchedCustomer(matched, bills, name, phone, rawAddress, nowMs);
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

  window.CashmemoDomain = {
    round2,
    cleanGstin,
    isValidGstin,
    isValidUpiVpa,
    formatInr,
    formatEditableNumber,
    resolveBillQrAmount,
    buildUpiUri,
    computeMemoCalculation,
    CustomerMatcher,
    syncCustomerFromBillLocally,
    reconcileMatchedCustomer,
    reconcileCustomerFromMemos,
    PlantNameMatcher
  };

})(window);
