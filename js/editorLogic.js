/**
 * Pure Review Editor state transitions for Cash Memos & Order Memos.
 * Mirrors CashmemoViewModel.kt and CashmemoUiState.kt; zero DOM dependencies.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);

  function makeItemId(index = 0) {
    if (Domain && typeof Domain.newItemId === 'function') return Domain.newItemId(index);
    return 'itm_' + Date.now() + '_' + index + '_' + Math.random().toString(36).substring(2, 10);
  }

  function createActionGuard() {
    let busy = false;
    return {
      isBusy() { return busy; },
      async run(fn) {
        if (busy) return null;
        busy = true;
        try {
          return await fn();
        } finally {
          busy = false;
        }
      }
    };
  }

  function createEmptyItem(serialNo = 1) {
    return {
      id: makeItemId(serialNo - 1),
      serialNo,
      description: '',
      quantity: 1,
      rate: '',
      amount: 0,
      linkedRateId: null,
      isCustomPrice: false
    };
  }

  function createBlankDraft(settings = {}, prefillCustomer = null, todayStr = null) {
    const today = todayStr || (Domain ? Domain.DateUtils.todayDdMmYyyy() : '');
    const cashNo = String(Domain ? Domain.defaultNewMemoNumber(settings, 'CASH') : (settings.nextMemoNumber || 1001));
    const due = prefillCustomer ? (Number(prefillCustomer.outstandingBalance) || 0) : 0;
    return {
      currentMemoId: null,
      createdAt: null,
      memoType: 'CASH',
      orderStatus: 'PENDING',
      linkedMemoId: '',
      deliveringOrderId: null,
      memoNumber: cashNo,
      numberTouchedByUser: false,
      date: today,
      dueDate: '',
      isWholesale: false,
      userOverrodeTier: false,
      lastAutoAppliedTierKey: '',
      activeItemIndex: 0,
      customerName: prefillCustomer ? String(prefillCustomer.name || '') : '',
      customerMobile: prefillCustomer ? String(prefillCustomer.phoneNumber || '') : '',
      customerAddress: prefillCustomer ? String(prefillCustomer.address || '') : '',
      items: [createEmptyItem(1)],
      discount: 0,
      discountType: 'amount',
      taxPercentage: settings.enableTax && Number(settings.taxPercentage || settings.defaultTaxPercentage) > 0
        ? Number(settings.taxPercentage || settings.defaultTaxPercentage)
        : 0,
      previousDues: due > 0.009 ? Domain.round2(due) : 0,
      paymentMethod: 'Cash',
      hasCustomPayment: false,
      paidAmount: 0,
      dueNote: 'Carry Forward',
      notes: ''
    };
  }

  function computeEditorCalculation(draft) {
    const isOrder = Domain.parseMemoType(draft?.memoType) === 'ORDER';
    return Domain.computeMemoCalculation({
      items: draft?.items || [],
      discount: Number(draft?.discount) || 0,
      discountType: draft?.discountType === '%' ? '%' : 'amount',
      taxPercentage: Number(draft?.taxPercentage) || 0,
      previousDues: isOrder ? 0 : (Number(draft?.previousDues) || 0),
      paidAmount: Number(draft?.paidAmount) || 0,
      hasCustomPayment: Boolean(draft?.hasCustomPayment) || isOrder
    });
  }

  function toggleMemoTypeDraft(draft, nextType, settings = {}) {
    const targetType = Domain.parseMemoType(nextType);
    if (!draft || draft.currentMemoId || draft.deliveringOrderId || Domain.parseMemoType(draft.memoType) === targetType) {
      return { ...draft };
    }
    const isOrder = targetType === 'ORDER';
    const defaultCashNo = String(Domain.defaultNewMemoNumber(settings, 'CASH'));
    const defaultOrderNo = String(Domain.defaultNewMemoNumber(settings, 'ORDER'));
    const curNo = String(draft.memoNumber || '').trim();
    const sCash = String(settings.nextMemoNumber || 1001);
    const sOrder = String(settings.nextOrderNumber || 101);

    let updatedNo = draft.memoNumber;
    if (isOrder && (!curNo || curNo === defaultCashNo || curNo === sCash)) {
      updatedNo = defaultOrderNo;
    } else if (!isOrder && (!curNo || curNo === defaultOrderNo || curNo === sOrder)) {
      updatedNo = defaultCashNo;
    }

    let updatedMethod = String(draft.paymentMethod || 'Cash');
    if (isOrder && updatedMethod.toLowerCase() === 'credit') {
      updatedMethod = 'Cash';
    }

    let updatedNote = String(draft.dueNote ?? '');
    if (isOrder && updatedNote === 'Carry Forward') {
      updatedNote = '';
    } else if (!isOrder && updatedNote.trim() === '') {
      updatedNote = 'Carry Forward';
    }

    return {
      ...draft,
      memoType: targetType,
      memoNumber: updatedNo,
      previousDues: isOrder ? 0 : (Number(draft.previousDues) || 0),
      dueDate: isOrder ? String(draft.dueDate || '') : '',
      deliveringOrderId: isOrder ? null : draft.deliveringOrderId,
      paymentMethod: updatedMethod,
      dueNote: updatedNote
    };
  }

  function duplicateMemoDraft(memo, settings = {}, todayStr = null) {
    const today = todayStr || (Domain ? Domain.DateUtils.todayDdMmYyyy() : '');
    const mType = Domain.parseMemoType(memo?.memoType);
    const nextNum = String(Domain.defaultNewMemoNumber(settings, mType));
    const items = (Array.isArray(memo?.items) && memo.items.length > 0)
      ? memo.items.map((it, idx) => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        return {
          id: makeItemId(idx),
          serialNo: idx + 1,
          description: String(it.description || ''),
          quantity: q,
          rate: r,
          amount: Domain.round2(q * r),
          linkedRateId: it.linkedRateId || null,
          isCustomPrice: Boolean(it.isCustomPrice)
        };
      })
      : [createEmptyItem(1)];

    return {
      currentMemoId: null,
      createdAt: null,
      memoType: mType,
      orderStatus: 'PENDING',
      linkedMemoId: '',
      deliveringOrderId: null,
      memoNumber: nextNum,
      numberTouchedByUser: false,
      date: today,
      dueDate: mType === 'ORDER' ? String(memo?.dueDate || '') : '',
      isWholesale: Boolean(memo?.isWholesale),
      userOverrodeTier: false,
      lastAutoAppliedTierKey: '',
      activeItemIndex: 0,
      customerName: String(memo?.customerName || ''),
      customerMobile: String(memo?.customerMobile || ''),
      customerAddress: String(memo?.customerAddress || ''),
      items,
      discount: Number(memo?.discount) || 0,
      discountType: memo?.discountType === '%' ? '%' : 'amount',
      taxPercentage: Number(memo?.taxPercentage) || 0,
      previousDues: 0,
      paymentMethod: String(memo?.paymentMethod || 'Cash') || 'Cash',
      hasCustomPayment: false,
      paidAmount: 0,
      dueNote: mType === 'ORDER' ? String(memo?.paymentStatusNote || '') : 'Carry Forward',
      notes: String(memo?.notes || '')
    };
  }

  function createDeliverOrderDraft(order, settings = {}, todayStr = null) {
    const today = todayStr || (Domain ? Domain.DateUtils.todayDdMmYyyy() : '');
    const adv = Number(order?.paidAmount) || 0;
    const hasAdvance = adv > 0.009;
    const rawMethod = String(order?.paymentMethod || 'Cash').trim() || 'Cash';
    const items = (Array.isArray(order?.items) && order.items.length > 0)
      ? order.items.map((it, idx) => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        return {
          id: makeItemId(idx),
          serialNo: idx + 1,
          description: String(it.description || ''),
          quantity: q,
          rate: r,
          amount: Domain.round2(q * r),
          linkedRateId: it.linkedRateId || null,
          isCustomPrice: Boolean(it.isCustomPrice)
        };
      })
      : [createEmptyItem(1)];

    return {
      currentMemoId: null,
      createdAt: null,
      memoType: 'CASH',
      orderStatus: 'PENDING',
      linkedMemoId: '',
      deliveringOrderId: String(order?.id || ''),
      memoNumber: String(Domain.defaultNewMemoNumber(settings, 'CASH')),
      numberTouchedByUser: false,
      date: today,
      dueDate: '',
      isWholesale: Boolean(order?.isWholesale),
      userOverrodeTier: true,
      lastAutoAppliedTierKey: '',
      activeItemIndex: 0,
      customerName: String(order?.customerName || ''),
      customerMobile: String(order?.customerMobile || ''),
      customerAddress: String(order?.customerAddress || ''),
      items,
      discount: Number(order?.discount) || 0,
      discountType: order?.discountType === '%' ? '%' : 'amount',
      taxPercentage: Number(order?.taxPercentage) || 0,
      previousDues: 0,
      paymentMethod: rawMethod.toLowerCase() === 'credit' ? 'Cash' : rawMethod,
      hasCustomPayment: hasAdvance,
      paidAmount: hasAdvance ? Domain.round2(adv) : 0,
      dueNote: 'Carry Forward',
      notes: String(order?.notes || '')
    };
  }

  function buildShareSummaryText(memo, profile = {}) {
    const effective = Domain.withEffectiveAmounts(memo);
    const isOrder = Domain.parseMemoType(effective.memoType) === 'ORDER';
    const sym = profile?.currencySymbol || '₹';
    const docPrefix = isOrder ? 'Order' : 'Memo';
    const totalPayable = Domain.round2((Number(effective.grandTotal) || 0) + (isOrder ? 0 : (Number(effective.previousDues) || 0)));
    const lines = [];
    const shopHindi = String(profile?.shopNameHindi || '').trim();
    const shopEng = String(profile?.shopNameEnglish || '').trim();
    if (shopHindi || shopEng) {
      lines.push(shopHindi && shopEng ? `${shopHindi} (${shopEng})` : (shopHindi || shopEng));
    }
    lines.push(`${docPrefix} #${effective.memoNumber || ''} | Date: ${effective.date || ''}`);
    if (isOrder && String(effective.dueDate || '').trim()) {
      lines.push(`Expected Delivery: ${String(effective.dueDate).trim()}`);
    }
    if (String(effective.customerName || '').trim()) {
      lines.push(`Customer: ${String(effective.customerName).trim()}`);
    }
    lines.push('--------------------------------');
    for (const item of (effective.items || [])) {
      const q = Number(item.quantity !== undefined ? item.quantity : item.qty) || 0;
      const r = Number(item.rate) || 0;
      const amt = Number(item.amount) || Domain.round2(q * r);
      lines.push(`${item.description || ''} x ${q} = ${Domain.formatInr(amt, sym, true)}`);
    }
    lines.push('--------------------------------');
    lines.push(`Total: ${Domain.formatInr(totalPayable, sym, true)}`);
    lines.push(`${isOrder ? 'Advance Paid' : 'Paid'}: ${Domain.formatInr(effective.paidAmount || 0, sym, true)}`);
    lines.push(`Balance: ${Domain.formatInr(effective.balanceDue || 0, sym, true)}`);
    return lines.join('\n');
  }

  const exported = {
    createActionGuard,
    createEmptyItem,
    createBlankDraft,
    computeEditorCalculation,
    toggleMemoTypeDraft,
    duplicateMemoDraft,
    createDeliverOrderDraft,
    buildShareSummaryText
  };

  root.CashmemoEditorLogic = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
