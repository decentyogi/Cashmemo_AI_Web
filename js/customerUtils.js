/**
 * Cashmemo Web — pure helpers behind the new Customer card / Customer Profile / per-bill payment dialog.
 * Ports of CustomerAvatarUtils, customerDisplayNote, filterTwoDecimalAmountInput, formatTwoDecimalAmount and the
 * dialog arithmetic of CatalogLedgerScreen.kt (Android app @ d7d21e4). UMD: window.CashmemoCustomerUtils / module.exports.
 * No DOM access in here — the UI code calls these so every rule stays unit-testable.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./rollForward.js'));
  else root.CashmemoCustomerUtils = factory(root.CashmemoRollForward);
})(typeof self !== 'undefined' ? self : this, function (RF) {
  'use strict';

  const { round2, EPSILON } = RF;
  const str = (v) => (v === null || v === undefined ? '' : String(v));
  const isFullyPaid = (s) => str(s).trim().toLowerCase() === 'fully paid';

  /** First letter-or-digit of each of the first two words, upper-cased (Devanagari safe: "रमेश कुमार" -> "रक"). */
  function initialsFor(name) {
    const parts = [];
    for (const word of str(name).trim().split(/[ \t\n\x0B\f\r]+/)) {
      for (const ch of word) { // iterates code points
        if (/[\p{L}\p{Nd}]/u.test(ch)) {
          const up = ch.toUpperCase();
          parts.push([...up].length === 1 ? up : ch); // Java's per-code-point toUpperCase never expands (ß stays ß)
          break;
        }
      }
    }
    return parts.length === 0 ? '' : parts.length === 1 ? parts[0] : parts[0] + parts[1];
  }

  /** Avatar palette key: 'due' (red container / red) or 'settled' (botanical green light / green). */
  function avatarTone(hasDue) { return hasDue ? 'due' : 'settled'; }

  /** The note line shown under a customer name (null = show nothing). */
  function customerDisplayNote(customer) {
    const note = str(customer && customer.lastPromiseNote).trim();
    if (note === '') return null;
    const hasDue = Number(customer.outstandingBalance) > EPSILON;
    if (hasDue) return isFullyPaid(note) ? 'Carry Forward' : note;
    const lower = note.toLowerCase();
    if (lower === 'fully paid' || lower === 'carry forward' || lower.includes('due') || lower.includes('carry') ||
      lower.includes('pending') || lower.includes('balance')) return null;
    return note;
  }

  /** Digits + one dot, at most two decimals; a leading '.' becomes '0.'. */
  function filterTwoDecimalAmountInput(raw) {
    const s = str(raw);
    if (s === '') return '';
    let out = ''; let seenDot = false; let decimals = 0;
    for (const ch of s) {
      if (ch >= '0' && ch <= '9') {
        if (seenDot) { if (decimals < 2) { out += ch; decimals++; } } else out += ch;
      } else if (ch === '.' && !seenDot) {
        seenDot = true;
        if (out === '') out = '0';
        out += '.';
      }
    }
    return out;
  }

  /** 580 -> "580", 580.5 -> "580.5", 580.25 -> "580.25" (never negative). */
  function formatTwoDecimalAmount(amount) {
    const clean = round2(Math.max(0, Number(amount) || 0));
    if (Number.isInteger(clean)) return String(clean);
    return clean.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  }

  function rand6() {
    try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 6); } catch (e) { /* fall through */ }
    return Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
  }
  const newPaymentId = (now = Date.now()) => `pay_${now}_${rand6()}`;
  const newAllocationId = (index, now = Date.now()) => `alloc_${now}_${index}_${rand6()}`;

  /** Pill on a customer / bill: carried bills win over due, due over settled. */
  function statusPill({ hasDue, paidLabel = 'Settled', carriedToMemoNumber = null }) {
    if (carriedToMemoNumber !== null && carriedToMemoNumber !== undefined) return { kind: 'carried', label: `Carried To #${carriedToMemoNumber}` };
    if (hasDue) return { kind: 'due', label: 'Due' };
    return { kind: 'paid', label: paidLabel };
  }

  /** History card badge: "Carried To #n" | "Due <amount>" | "Paid". */
  function historyBadge(memo, targets, formatMoney) {
    const target = targets && targets[memo.id];
    if (target) return { kind: 'carried', label: `Carried To #${target.carriedByMemoNumber}` };
    if (RF.isBillPendingDue(memo, targets)) return { kind: 'due', label: `Due ${formatMoney(RF.effectiveDue(memo))}` };
    return { kind: 'paid', label: 'Paid' };
  }

  /**
   * Everything the "Mark Bill #N As Paid?" dialog shows, from the bill's effective due and the typed amount.
   * formatMoney(amount) -> "₹ 1,234.50" (the web's existing INR formatter).
   */
  function billPaymentState({ effectiveDue, amountText, customerName, formatMoney }) {
    const maxBillDue = round2(effectiveDue);
    const parsed = Number(str(amountText).trim() === '' ? NaN : amountText);
    const entered = round2(Number.isFinite(parsed) ? parsed : 0);
    const exceedsDue = entered > maxBillDue + EPSILON;
    const isAmountPositive = entered > EPSILON;
    const isValid = isAmountPositive && !exceedsDue;
    const remainingDue = round2(Math.max(0, maxBillDue - entered));
    const label = str(customerName).trim() === '' ? 'this customer' : customerName;
    const amountDisplay = formatMoney(isAmountPositive ? entered : maxBillDue);
    const body = isValid && remainingDue > EPSILON
      ? `Records ${amountDisplay} received from ${label} today. ${formatMoney(remainingDue)} stays due on this bill.`
      : `Records ${amountDisplay} received from ${label} today and settles this bill.`;
    let errorText = '';
    if (exceedsDue) errorText = `Cannot exceed bill due (${formatMoney(maxBillDue)}).`;
    else if (str(amountText) !== '' && !isAmountPositive) errorText = 'Enter an amount greater than zero.';
    return { maxBillDue, entered, exceedsDue, isAmountPositive, isValid, remainingDue, body, errorText,
      isError: str(amountText) !== '' && !isValid, isPartial: remainingDue > EPSILON };
  }

  function billPaymentSnackbar({ amount, isPartial, billNumber, formatMoney }) {
    return isPartial ? `${formatMoney(amount)} received for bill #${billNumber}` : `Bill #${billNumber} marked as paid`;
  }

  return {
    initialsFor, avatarTone, customerDisplayNote, filterTwoDecimalAmountInput, formatTwoDecimalAmount,
    newPaymentId, newAllocationId, statusPill, historyBadge, billPaymentState, billPaymentSnackbar
  };
});
