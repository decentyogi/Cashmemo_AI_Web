/**
 * Pure Customers Ledger & Receive Payment logic.
 * Mirrors CatalogLedgerScreen.kt + PaymentAllocator.kt; zero DOM dependencies.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);

  function computeCustomersSummary(customers) {
    const list = Array.isArray(customers) ? customers : [];
    let dueCount = 0;
    let totalBilled = 0;
    let totalDue = 0;
    for (const c of list) {
      const bal = Number(c?.outstandingBalance) || 0;
      const billed = Number(c?.totalPurchased) || 0;
      if (bal > 0.009) dueCount++;
      totalBilled = Domain.round2(totalBilled + billed);
      totalDue = Domain.round2(totalDue + Math.max(0, bal));
    }
    return {
      totalCount: list.length,
      dueCount,
      totalBilled,
      totalDue
    };
  }

  function filterCustomers(customers, query = '', filterMode = 'ALL') {
    const list = Array.isArray(customers) ? customers : [];
    const dueOnly = filterMode === 'DUE' || filterMode === 1 || filterMode === '1';
    const q = String(query || '').trim().toLowerCase();
    return list.filter(c => {
      if (dueOnly && (Number(c?.outstandingBalance) || 0) <= 0.009) {
        return false;
      }
      if (!q) return true;
      return (
        String(c?.name || '').toLowerCase().includes(q) ||
        String(c?.phoneNumber || '').toLowerCase().includes(q) ||
        String(c?.address || '').toLowerCase().includes(q)
      );
    });
  }

  function filterBillsForCustomer(customer, memos) {
    if (!customer) return [];
    const cPhone = String(customer.phoneNumber || '').trim();
    const cName = String(customer.name || '').trim();
    return (Array.isArray(memos) ? memos : [])
      .filter(m => Domain.parseMemoType(m?.memoType) !== 'ORDER')
      .filter(m => {
        if (Domain.CustomerMatcher.matches(m.customerName, m.customerMobile, cName, cPhone)) return true;
        if (cPhone && String(m.customerMobile || '').trim() === cPhone) return true;
        if (cName && String(m.customerName || '').trim().toLowerCase() === cName.toLowerCase()) return true;
        return false;
      })
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function filterPaymentsForCustomer(customer, payments) {
    if (!customer) return [];
    const cId = String(customer.id || '');
    const cPhone = String(customer.phoneNumber || '').trim();
    const cName = String(customer.name || '').trim();
    return (Array.isArray(payments) ? payments : [])
      .filter(p => {
        if (cId && String(p?.customerId || '') === cId) return true;
        if (Domain.CustomerMatcher.matches(p?.customerName, p?.customerMobile, cName, cPhone)) return true;
        if (cPhone && String(p?.customerMobile || '').trim() === cPhone) return true;
        if (cName && String(p?.customerName || '').trim().toLowerCase() === cName.toLowerCase()) return true;
        return false;
      })
      .sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function mapPaymentCoveredMemos(payment, billsById) {
    const map = billsById instanceof Map ? billsById : null;
    const out = [];
    const seen = new Set();
    for (const alloc of (payment?.allocations || [])) {
      const mid = String(alloc?.memoId || '');
      if (!mid) continue;
      const bill = map ? map.get(mid) : (billsById ? billsById[mid] : null);
      if (bill && bill.memoNumber != null) {
        const tag = `#${bill.memoNumber}`;
        if (!seen.has(tag)) {
          seen.add(tag);
          out.push(tag);
        }
      }
    }
    return out;
  }

  function createReceivePaymentState(customer, customerBills, todayStr = null) {
    const maxDue = Domain.round2(Math.max(0, Number(customer?.outstandingBalance) || 0));
    const openBills = Domain.PaymentAllocator.findOpenBills(customerBills || []);
    return {
      customerId: String(customer?.id || ''),
      maxDue,
      openBills,
      selectedIds: openBills.map(b => String(b.id)),
      amountText: maxDue > 0.009 ? Domain.formatEditableNumber(maxDue) : '',
      method: 'Cash',
      date: todayStr || Domain.DateUtils.todayDdMmYyyy(),
      note: ''
    };
  }

  function computeReceivePaymentPreview(customer, openBills, selectedIds, amountInput, currencySymbol = '₹') {
    const maxDue = Domain.round2(Math.max(0, Number(customer?.outstandingBalance) || 0));
    const list = Array.isArray(openBills) ? openBills : [];
    const parsed = typeof amountInput === 'number'
      ? (Number.isFinite(amountInput) ? amountInput : 0)
      : (parseFloat(String(amountInput ?? '').trim()) || 0);
    const enteredAmount = Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
    const exceedsDue = enteredAmount > maxDue + 0.009;
    const isValid = enteredAmount > 0.009 && !exceedsDue;

    const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds.map(String) : []);
    const selectedBills = list.filter(b => selectedSet.has(String(b.id)));
    const allocation = Domain.PaymentAllocator.allocate(selectedBills, enteredAmount);
    const remainingDue = Domain.round2(Math.max(0, maxDue - enteredAmount));

    const billRows = list.map(bill => {
      const idStr = String(bill.id);
      const checked = selectedSet.has(idStr);
      const share = allocation.shareByMemoId[idStr] || 0;
      const effDue = Domain.effectiveDue(bill);
      let statusText = `Due ${Domain.formatInr(effDue, currencySymbol, true)}`;
      let isCovered = false;
      if (checked && share > 0.009) {
        isCovered = true;
        if (share >= effDue - 0.009) {
          statusText = `Due ${Domain.formatInr(effDue, currencySymbol, true)} -> Settled`;
        } else {
          statusText = `Due ${Domain.formatInr(effDue, currencySymbol, true)} -> -${Domain.formatInr(share, currencySymbol, true)}`;
        }
      }
      return {
        bill,
        checked,
        share,
        effectiveDue: effDue,
        statusText,
        isCovered
      };
    });

    return {
      maxDue,
      enteredAmount: Domain.round2(enteredAmount),
      exceedsDue,
      isValid,
      selectedCount: selectedBills.length,
      totalOpenCount: list.length,
      allocation,
      remainingDue,
      billRows
    };
  }

  /**
   * Build initial editable rows for Rate Import Review dialog matching CatalogLedgerScreen.kt.
   */
  function buildRateReviewRows(parsedEntries, existingRates) {
    const entries = Array.isArray(parsedEntries) ? parsedEntries : [];
    const seenNorms = {};
    const normList = entries.map(e => Domain.PlantNameMatcher.normalize(e?.name || ''));
    normList.forEach(n => {
      if (n) seenNorms[n] = (seenNorms[n] || 0) + 1;
    });

    return entries.map((e, idx) => {
      const rawName = String(e?.name || '').trim();
      const cleanName = rawName === '?' ? '' : rawName;
      const category = String(e?.category || '').trim();
      const retailPrice = Domain.round2(Math.max(0, Number(e?.retailPrice) || 0));
      const wholesalePrice = Domain.round2(Math.max(0, Number(e?.wholesalePrice) || 0));
      const hasPrice = retailPrice > 0 || wholesalePrice > 0;
      const hasName = cleanName.length > 0;
      const norm = Domain.PlantNameMatcher.normalize(cleanName);
      const isDup = norm ? (seenNorms[norm] || 0) > 1 : false;
      const isValidFlag = e?.isValid !== false;
      return {
        id: String(e?.id || ('rr_' + idx)),
        name: cleanName,
        category,
        retailPrice,
        wholesalePrice,
        selected: Boolean(hasPrice && hasName && isValidFlag && !isDup)
      };
    });
  }

  /**
   * Classify each rate review row and compute Kotlin-matching summary counters:
   * newCount, updateCount, needCheckCount, selectedCount.
   */
  function classifyRateReviewRows(rows, existingRates) {
    const list = Array.isArray(rows) ? rows : [];
    const existing = Array.isArray(existingRates) ? existingRates : [];
    const normCounts = {};
    list.forEach(r => {
      const norm = Domain.PlantNameMatcher.normalize(r?.name || '');
      if (norm) normCounts[norm] = (normCounts[norm] || 0) + 1;
    });

    let newCount = 0;
    let updateCount = 0;
    let needCheckCount = 0;
    let selectedCount = 0;

    const classified = list.map(row => {
      const name = String(row?.name || '').trim();
      const w = Domain.round2(Math.max(0, Number(row?.wholesalePrice) || 0));
      const r = Domain.round2(Math.max(0, Number(row?.retailPrice) || 0));
      const hasPrice = w > 0 || r > 0;
      const isNameMissing = !name;
      const norm = Domain.PlantNameMatcher.normalize(name);
      const isDuplicateInList = Boolean(norm && (normCounts[norm] || 0) > 1);
      const isWarningWholesaleHigher = w > r && r > 0;
      const match = name ? existing.find(ex => Domain.PlantNameMatcher.matches(ex.name, name)) : null;

      let statusLabel = 'Unchanged';
      let tone = 'muted'; // 'red' | 'amber' | 'green' | 'maroon' | 'muted'
      if (isNameMissing) {
        statusLabel = 'Name missing';
        tone = 'red';
      } else if (!hasPrice) {
        statusLabel = 'Missing price';
        tone = 'red';
      } else if (isDuplicateInList) {
        statusLabel = 'Duplicate in list';
        tone = 'amber';
      } else if (isWarningWholesaleHigher) {
        statusLabel = 'Check: wholesale higher than retail';
        tone = 'amber';
      } else if (!match) {
        statusLabel = 'New';
        tone = 'green';
      } else if (Math.abs((Number(match.retailPrice) || 0) - r) > 0.009 ||
                 Math.abs((Number(match.wholesalePrice) || 0) - w) > 0.009) {
        statusLabel = `Will update (R ${Math.round(Number(match.retailPrice) || 0)} -> ${Math.round(r)})`;
        tone = 'maroon';
      }

      if (isNameMissing || !hasPrice || isWarningWholesaleHigher) {
        needCheckCount++;
      } else if (!match) {
        newCount++;
      } else if (Math.abs((Number(match.retailPrice) || 0) - r) > 0.009 ||
                 Math.abs((Number(match.wholesalePrice) || 0) - w) > 0.009) {
        updateCount++;
      }

      const canSelect = Boolean(!isNameMissing && hasPrice);
      const selected = Boolean(row?.selected && canSelect);
      if (selected) selectedCount++;

      return {
        row,
        name,
        wholesalePrice: w,
        retailPrice: r,
        canSelect,
        selected,
        isDuplicateInList,
        isWarningWholesaleHigher,
        statusLabel,
        tone
      };
    });

    return {
      rows: classified,
      newCount,
      updateCount,
      needCheckCount,
      selectedCount
    };
  }

  /**
   * Swap wholesalePrice and retailPrice across review rows.
   */
  function swapWholesaleRetailRows(rows) {
    return (Array.isArray(rows) ? rows : []).map(r => ({
      ...r,
      retailPrice: Domain.round2(Math.max(0, Number(r?.wholesalePrice) || 0)),
      wholesalePrice: Domain.round2(Math.max(0, Number(r?.retailPrice) || 0))
    }));
  }

  const exported = {
    computeCustomersSummary,
    filterCustomers,
    filterBillsForCustomer,
    filterPaymentsForCustomer,
    mapPaymentCoveredMemos,
    createReceivePaymentState,
    computeReceivePaymentPreview,
    buildRateReviewRows,
    classifyRateReviewRows,
    swapWholesaleRetailRows
  };

  root.CashmemoLedgerLogic = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
