/**
 * Cashmemo Web - Application Controller (Phase 1: Customers, Ledger & Core Flow)
 * Uses CashmemoDomain (js/domain.js) and CashmemoDB (js/db.js).
 * Zero hardcoded sample defaults (no "Walk-in Customer", "Sasaram", UPI VPA, or "NaN" GSTIN).
 */
(function () {
  'use strict';

  const Domain = window.CashmemoDomain;
  const DB = window.CashmemoDB;

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    currentView: 'review',       // 'review' | 'ledger'
    ledgerTab: 'customers',      // 'customers' | 'rates'
    currentMemoId: null,
    createdAt: null,
    isWholesale: false,
    userOverrodeTier: false,
    memoNumber: '1001',
    date: getTodayFormatted(),
    customerName: '',
    customerMobile: '',
    customerAddress: '',
    items: [createEmptyItem()],
    discount: 0,
    discountType: 'amount',
    taxPercentage: 0,
    previousDues: 0,
    paymentMethod: 'Cash',
    hasCustomPayment: false,
    paidAmount: 0,
    dueNote: 'Carry Forward',
    slipTheme: 'traditional',    // 'traditional' | 'modern'
    editingCustomerId: null,
    activeProfileCustomerId: null,
    settlingCustomerId: null,
    activeRateDropdownRowIndex: -1,
    editingRateId: null,
    ratesSort: 'az',             // 'az' | 'recent' | 'price_asc' | 'price_desc'
    ratesSelectedCategory: 'ALL',
    rateReviewItems: [],
    rateReviewPolicy: 'ADD_NEW_AND_UPDATE_EXISTING'
  };

  let confirmCallback = null;

  // =========================================================================
  // Helpers
  // =========================================================================
  function $(selector) {
    return document.querySelector(selector);
  }

  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getTodayFormatted() {
    const d = new Date();
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  function createEmptyItem() {
    return {
      description: '',
      quantity: 1,
      rate: '',
      amount: 0,
      linkedRateId: null,
      isCustomPrice: false
    };
  }

  function showToast(message, type = 'info') {
    const container = $('#toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast-msg ${type}`;
    const icon = type === 'success' ? '✓' : type === 'error' ? '!' : 'ℹ';
    toast.innerHTML = `<span class="font-bold">${icon}</span><span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s';
      setTimeout(() => toast.remove(), 260);
    }, 3000);
  }

  function formatInr(amount, includeDecimals = true) {
    return Domain.formatInr(amount, '₹', includeDecimals);
  }

  function formatNumberIn(amount, includeDecimals = true) {
    const num = Number.isFinite(Number(amount)) ? Number(amount) : 0;
    return num.toLocaleString('en-IN', {
      minimumFractionDigits: includeDecimals ? 2 : 0,
      maximumFractionDigits: includeDecimals ? 2 : 0
    });
  }

  function formatEditable(val) {
    return Domain.formatEditableNumber(val);
  }

  // =========================================================================
  // Modals & Confirm Dialog
  // =========================================================================
  function showConfirmDialog({ title, message, okLabel = 'Confirm', okClass = 'bg-[#C62828] text-white', onConfirm }) {
    const modal = $('#confirmDialogModal');
    if (!modal) return;
    $('#confirmDialogTitle').textContent = title || 'Confirm';
    $('#confirmDialogMessage').textContent = message || '';
    const okBtn = $('#btnConfirmOk');
    okBtn.textContent = okLabel;
    okBtn.className = `px-4 py-2 rounded-lg text-xs font-bold ${okClass}`;
    confirmCallback = onConfirm;
    modal.classList.remove('hidden');
  }

  function closeConfirmDialog() {
    const modal = $('#confirmDialogModal');
    if (modal) modal.classList.add('hidden');
    confirmCallback = null;
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function closeTopModal() {
    if (!$('#confirmDialogModal').classList.contains('hidden')) {
      closeConfirmDialog();
      return true;
    }
    const order = [
      'rateImportReviewModal',
      'ratePasteAiModal',
      'plantRateDialogModal',
      'paymentSettleModal',
      'customerFormModal',
      'customerProfileModal',
      'settingsModal',
      'backupModal',
      'shortcutsModal',
      'historyDrawer'
    ];
    for (const id of order) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        el.classList.add('hidden');
        return true;
      }
    }
    return false;
  }

  // =========================================================================
  // Connection Status & Header Shop Identity
  // =========================================================================
  function updateConnectionChip(status) {
    const chip = $('#connectionStatusChip');
    if (!chip) return;
    if (status && status.isBackendOnline) {
      chip.textContent = '● Server connected';
      chip.className = 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-100 border border-emerald-300/30';
    } else {
      chip.textContent = '● Offline - saved only in this browser';
      chip.className = 'text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/30 text-amber-100 border border-amber-300/40';
    }
  }

  function updateNavbarShopInfo() {
    const profile = DB.getBusinessProfile();
    const hindiEl = $('#navShopHindi');
    const engEl = $('#navShopEnglish');
    if (hindiEl) {
      hindiEl.textContent = profile.shopNameHindi || profile.shopNameEnglish || 'Cashmemo AI';
    }
    if (engEl) {
      engEl.textContent = profile.shopNameEnglish
        ? `${profile.shopNameEnglish} • Cashmemo AI`
        : 'Cashmemo AI';
    }
  }

  // =========================================================================
  // View Switching (Review / Ledger)
  // =========================================================================
  function switchView(viewName, ledgerTab = state.ledgerTab) {
    state.currentView = viewName;
    if (ledgerTab) state.ledgerTab = ledgerTab;

    const viewReview = $('#viewReview');
    const viewLedger = $('#viewLedger');
    const btnReview = $('#btnNavReview');
    const btnLedger = $('#btnNavLedger');

    if (viewName === 'ledger') {
      viewReview.classList.add('hidden');
      viewLedger.classList.remove('hidden');
      btnReview.className = 'px-3 py-1.5 bg-white/10 hover:bg-white/20 rounded-md text-white text-xs font-semibold transition-all';
      btnLedger.className = 'px-3 py-1.5 bg-white text-[#8B1527] rounded-md text-xs font-black transition-all shadow-sm';
      switchLedgerTab(state.ledgerTab);
    } else {
      viewLedger.classList.add('hidden');
      viewReview.classList.remove('hidden');
      btnReview.className = 'px-3 py-1.5 bg-white text-[#8B1527] rounded-md text-xs font-black transition-all shadow-sm';
      btnLedger.className = 'px-2.5 py-1.5 bg-white/10 hover:bg-white/20 rounded-md text-white text-xs font-semibold transition-colors';
      refreshCustomerLedgerIndicator();
    }
  }

  function updateLedgerTabCounts() {
    const custCount = DB.getAllCustomers().length;
    const rateCount = DB.getAllRates().length;
    const custTab = $('#tabLedgerCustomers');
    const rateTab = $('#tabLedgerRates');
    if (custTab) custTab.textContent = `Customers (${custCount})`;
    if (rateTab) rateTab.textContent = `Plant Rates (${rateCount})`;
  }

  function switchLedgerTab(tabName) {
    state.ledgerTab = tabName;
    updateLedgerTabCounts();

    const custTab = $('#tabLedgerCustomers');
    const rateTab = $('#tabLedgerRates');
    const custPane = $('#ledgerCustomersPane');
    const ratePane = $('#ledgerRatesPane');

    if (tabName === 'rates') {
      custPane.classList.add('hidden');
      ratePane.classList.remove('hidden');
      custTab.className = 'flex-1 py-3 px-4 text-sm font-bold text-gray-500 border-b-2 border-transparent hover:text-[#8B1527] transition-colors';
      rateTab.className = 'flex-1 py-3 px-4 text-sm font-bold text-[#8B1527] border-b-2 border-[#8B1527] transition-colors';
      renderRatesList();
    } else {
      ratePane.classList.add('hidden');
      custPane.classList.remove('hidden');
      custTab.className = 'flex-1 py-3 px-4 text-sm font-bold text-[#8B1527] border-b-2 border-[#8B1527] transition-colors';
      rateTab.className = 'flex-1 py-3 px-4 text-sm font-bold text-gray-500 border-b-2 border-transparent hover:text-[#8B1527] transition-colors';
      renderCustomerList();
    }
  }

  // =========================================================================
  // Calculation & Ledger Tracking Pill
  // =========================================================================
  function getCalculation() {
    return Domain.computeMemoCalculation({
      items: state.items,
      discount: state.discount,
      discountType: state.discountType,
      taxPercentage: state.taxPercentage,
      previousDues: state.previousDues,
      paidAmount: state.paidAmount,
      hasCustomPayment: state.hasCustomPayment
    });
  }

  function findMatchedLedgerCustomer() {
    return Domain.CustomerMatcher.findMatch(
      DB.getAllCustomers(),
      state.customerName,
      state.customerMobile
    );
  }

  function findLastTierForCustomer(name, phone) {
    const bills = DB.getAllMemos();
    const matchedBill = bills.find(b =>
      Domain.CustomerMatcher.matches(b.customerName, b.customerMobile, name, phone)
    );
    return matchedBill ? Boolean(matchedBill.isWholesale) : null;
  }

  function refreshCustomerLedgerIndicator(calc = null) {
    const pill = $('#btnCustomerLedgerPill');
    const warn = $('#customerNotTrackedWarning');
    if (!pill) return;

    const cleanName = String(state.customerName || '').trim();
    const cleanMobile = String(state.customerMobile || '').trim();
    const hasIdentity = Boolean(cleanName || cleanMobile);
    const matched = hasIdentity ? findMatchedLedgerCustomer() : null;
    const computed = calc || getCalculation();

    if (!hasIdentity) {
      pill.textContent = '+ Add';
      pill.disabled = true;
      pill.className = 'absolute right-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border transition-colors border-gray-300 text-gray-400 bg-transparent cursor-default';
    } else if (matched) {
      pill.textContent = '✓ Ledger';
      pill.disabled = false;
      pill.title = 'Customer is in Ledger (tap to view profile)';
      pill.className = 'absolute right-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border transition-colors bg-[#E6F4EA] text-[#1B6B3A] border-[#1B6B3A]/40 hover:bg-[#d2ebd9]';
    } else {
      pill.textContent = '+ Add';
      pill.disabled = false;
      pill.title = 'Add customer to Ledger';
      pill.className = 'absolute right-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border transition-colors bg-[#FDF2F4] text-[#8B1527] border-[#8B1527] hover:bg-[#8B1527] hover:text-white';
    }

    if (warn) {
      if (!matched && computed.balanceDue > 0.009) {
        warn.classList.remove('hidden');
      } else {
        warn.classList.add('hidden');
      }
    }
  }

  function updateEditorHeader() {
    const titleEl = $('#editorHeaderTitle');
    if (!titleEl) return;
    const prefix = state.currentMemoId ? 'EDIT CASH MEMO' : 'NEW CASH MEMO';
    titleEl.textContent = `${prefix} - #${state.memoNumber || ''}`;
  }

  function recalculateTotalsAndRender() {
    const calc = getCalculation();
    if (!state.hasCustomPayment) {
      state.paidAmount = calc.totalPayable;
    }

    $('#calcSubtotal').textContent = formatInr(calc.subtotal);
    $('#calcTaxAmount').textContent = `+ ${formatInr(calc.taxAmount)}`;
    $('#calcGrandTotal').textContent = formatInr(calc.grandTotal);
    $('#calcTotalPayable').textContent = formatInr(calc.totalPayable);
    $('#calcBalanceDue').textContent = formatInr(calc.balanceDue);

    const balWrap = $('#calcBalanceDueContainer');
    if (balWrap) {
      if (calc.balanceDue > 0.009) {
        balWrap.className = 'flex justify-between text-[#C62828] font-bold pt-0.5';
      } else {
        balWrap.className = 'flex justify-between text-[#1B6B3A] font-bold pt-0.5';
      }
    }

    const wordsTarget = calc.totalPayable > 0 ? calc.totalPayable : calc.grandTotal;
    $('#calcAmountInWords').textContent = window.NumberToWordsConverter
      ? window.NumberToWordsConverter.convertToIndianRupees(wordsTarget)
      : 'Zero Rupees Only';

    refreshCustomerLedgerIndicator(calc);
    renderSlipPreview(calc);
  }

  // =========================================================================
  // Billing Items Table & Plant Rate Suggest (upgraded in Phase 2)
  // =========================================================================
  function getMatchingRates(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const rates = DB.getAllRates();
    const startsWith = [];
    const nameContains = [];
    const catContains = [];
    const seen = new Set();

    for (const r of rates) {
      const nameLower = String(r.name || '').toLowerCase();
      const catLower = String(r.category || '').toLowerCase();
      if (nameLower.startsWith(q)) {
        if (!seen.has(r.id)) { seen.add(r.id); startsWith.push(r); }
      } else if (nameLower.includes(q)) {
        if (!seen.has(r.id)) { seen.add(r.id); nameContains.push(r); }
      } else if (catLower.includes(q)) {
        if (!seen.has(r.id)) { seen.add(r.id); catContains.push(r); }
      }
    }
    return [...startsWith, ...nameContains, ...catContains].slice(0, 8);
  }

  function resolveTierPrice(rateObj, isWholesale) {
    if (!rateObj) return 0;
    const retail = Number(rateObj.retailPrice) || 0;
    const wholesale = Number(rateObj.wholesalePrice) || 0;
    return isWholesale ? (wholesale > 0 ? wholesale : retail) : retail;
  }

  function renderRowRateStatus(rowIdx) {
    const el = document.getElementById(`rowRateStatus_${rowIdx}`);
    if (!el) return;
    const item = state.items[rowIdx];
    if (!item || !item.linkedRateId) {
      el.innerHTML = '';
      return;
    }
    const rateObj = DB.getAllRates().find(r => String(r.id) === String(item.linkedRateId));
    if (!rateObj) {
      el.innerHTML = '';
      return;
    }
    const tierPrice = resolveTierPrice(rateObj, state.isWholesale);
    const tierLabel = (state.isWholesale && Number(rateObj.wholesalePrice) > 0) ? 'wholesale' : 'retail';
    const curPrice = Number(item.rate) || 0;
    const isCustom = item.isCustomPrice || Math.abs(curPrice - tierPrice) > 0.009;

    if (isCustom) {
      el.innerHTML = `<button type="button" data-row="${rowIdx}" class="btn-reset-rate text-[#8B1527] hover:underline font-semibold text-left">Custom — saved ${tierLabel} ₹${escapeHtml(formatNumberIn(tierPrice, false))} (tap to reset)</button>`;
      el.querySelector('.btn-reset-rate')?.addEventListener('click', () => {
        item.rate = tierPrice;
        item.isCustomPrice = false;
        item.amount = Domain.round2((Number(item.quantity) || 0) * tierPrice);
        const rateInp = document.querySelector(`.item-rate-input[data-row="${rowIdx}"]`);
        if (rateInp) rateInp.value = formatEditable(tierPrice) || String(tierPrice);
        const amtEl = document.getElementById(`rowAmount_${rowIdx}`);
        if (amtEl) amtEl.textContent = formatInr(item.amount);
        renderRowRateStatus(rowIdx);
        recalculateTotalsAndRender();
      });
    } else {
      el.innerHTML = `<span class="text-[#1B6B3A] font-semibold">Saved ${tierLabel} ₹${escapeHtml(formatNumberIn(tierPrice, false))}</span>`;
    }
  }

  function renderItemsTable() {
    const tbody = $('#itemsTableBody');
    if (!tbody) return;
    tbody.innerHTML = '';

    state.items.forEach((item, idx) => {
      const qtyNum = Number(item.quantity) || 0;
      const rateNum = Number(item.rate) || 0;
      item.amount = Domain.round2(qtyNum * rateNum);

      const tr = document.createElement('tr');
      tr.className = 'border-b border-gray-100 hover:bg-gray-50/60 align-top';
      tr.innerHTML = `
        <td class="p-1.5 pt-2.5 text-center font-mono text-gray-500">${idx + 1}</td>
        <td class="p-1.5">
          <div class="relative">
            <input type="text" data-row="${idx}" class="item-desc-input w-full text-xs border border-gray-300 rounded px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[#8B1527]" value="${escapeHtml(item.description)}" placeholder="Plant or item name" autocomplete="off" />
            <div id="rateSuggest_${idx}" class="hidden absolute left-0 right-0 top-full bg-white shadow-xl border border-gray-200 rounded-lg mt-0.5 z-20 max-h-64 overflow-y-auto"></div>
          </div>
          <div id="rowRateStatus_${idx}" class="mt-0.5 text-[10px] leading-tight px-0.5"></div>
        </td>
        <td class="p-1.5">
          <input type="number" min="0" step="any" data-row="${idx}" class="item-qty-input w-full text-xs font-mono border border-gray-300 rounded px-1.5 py-1 text-center focus:outline-none focus:ring-1 focus:ring-[#8B1527]" value="${escapeHtml(item.quantity === '' ? '' : item.quantity)}" />
        </td>
        <td class="p-1.5">
          <input type="number" min="0" step="any" data-row="${idx}" class="item-rate-input w-full text-xs font-mono border border-gray-300 rounded px-1.5 py-1 text-right focus:outline-none focus:ring-1 focus:ring-[#8B1527]" value="${escapeHtml(item.rate === '' ? '' : item.rate)}" placeholder="0" />
        </td>
        <td class="p-1.5 pt-2 text-right font-mono font-semibold text-gray-800" id="rowAmount_${idx}">
          ${formatInr(item.amount)}
        </td>
        <td class="p-1.5 pt-2 text-center">
          <button type="button" data-row="${idx}" class="btn-delete-row text-gray-400 hover:text-[#C62828] px-1.5 py-0.5 rounded font-bold" title="Remove row">✕</button>
        </td>
      `;
      tbody.appendChild(tr);
      renderRowRateStatus(idx);
    });

    bindItemRowEvents();
  }

  function bindItemRowEvents() {
    document.querySelectorAll('.item-desc-input').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.row);
        const item = state.items[idx];
        if (!item) return;
        item.description = e.target.value;
        if (item.linkedRateId) {
          const linked = DB.getAllRates().find(r => String(r.id) === String(item.linkedRateId));
          if (!linked || e.target.value.trim() !== String(linked.name || '').trim()) {
            item.linkedRateId = null;
            item.isCustomPrice = false;
            renderRowRateStatus(idx);
          }
        }
        showRateSuggestions(idx, e.target.value);
        recalculateTotalsAndRender();
      });

      inp.addEventListener('focus', (e) => {
        const idx = Number(e.target.dataset.row);
        if (String(e.target.value || '').trim()) {
          showRateSuggestions(idx, e.target.value);
        }
      });

      inp.addEventListener('blur', () => {
        setTimeout(() => hideAllRateSuggestions(), 150);
      });

      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          hideAllRateSuggestions();
          const idx = Number(e.target.dataset.row);
          const qtyInp = document.querySelector(`.item-qty-input[data-row="${idx}"]`);
          if (qtyInp) qtyInp.focus();
        }
      });
    });

    document.querySelectorAll('.item-qty-input').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.row);
        const item = state.items[idx];
        if (!item) return;
        item.quantity = e.target.value === '' ? '' : (Number(e.target.value) || 0);
        item.amount = Domain.round2((Number(item.quantity) || 0) * (Number(item.rate) || 0));
        const amtEl = document.getElementById(`rowAmount_${idx}`);
        if (amtEl) amtEl.textContent = formatInr(item.amount);
        recalculateTotalsAndRender();
      });

      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const idx = Number(e.target.dataset.row);
          const rateInp = document.querySelector(`.item-rate-input[data-row="${idx}"]`);
          if (rateInp) rateInp.focus();
        }
      });
    });

    document.querySelectorAll('.item-rate-input').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.row);
        const item = state.items[idx];
        if (!item) return;
        item.rate = e.target.value === '' ? '' : (Number(e.target.value) || 0);
        if (item.linkedRateId) {
          const linked = DB.getAllRates().find(r => String(r.id) === String(item.linkedRateId));
          const tierPrice = linked ? resolveTierPrice(linked, state.isWholesale) : 0;
          item.isCustomPrice = !linked || Math.abs((Number(item.rate) || 0) - tierPrice) > 0.009;
          renderRowRateStatus(idx);
        }
        item.amount = Domain.round2((Number(item.quantity) || 0) * (Number(item.rate) || 0));
        const amtEl = document.getElementById(`rowAmount_${idx}`);
        if (amtEl) amtEl.textContent = formatInr(item.amount);
        if (!document.getElementById(`rateSuggest_${idx}`)?.classList.contains('hidden')) {
          showRateSuggestions(idx, item.description);
        }
        recalculateTotalsAndRender();
      });

      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const idx = Number(e.target.dataset.row);
          if (idx === state.items.length - 1) {
            addRow(true);
          } else {
            const nextDesc = document.querySelector(`.item-desc-input[data-row="${idx + 1}"]`);
            if (nextDesc) nextDesc.focus();
          }
        }
      });
    });

    document.querySelectorAll('.btn-delete-row').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const idx = Number(e.currentTarget.dataset.row);
        if (state.items.length <= 1) {
          state.items[0] = createEmptyItem();
        } else {
          state.items.splice(idx, 1);
        }
        renderItemsTable();
        recalculateTotalsAndRender();
      });
    });
  }

  function hideAllRateSuggestions() {
    document.querySelectorAll('[id^="rateSuggest_"]').forEach(el => {
      el.classList.add('hidden');
    });
    state.activeRateDropdownRowIndex = -1;
  }

  function showRateSuggestions(rowIdx, query) {
    hideAllRateSuggestions();
    const box = document.getElementById(`rateSuggest_${rowIdx}`);
    if (!box) return;
    const cleanQ = String(query || '').trim();
    if (!cleanQ) return;

    const matches = getMatchingRates(cleanQ);
    box.innerHTML = '';
    if (matches.length === 0) {
      const curItem = state.items[rowIdx];
      const curRate = Number(curItem?.rate) || 0;
      const wrap = document.createElement('div');
      wrap.className = 'p-2.5 text-[11px] text-gray-500 space-y-2';
      wrap.innerHTML = `<div>No saved plant matches</div>`;
      if (curRate > 0) {
        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'w-full px-2.5 py-1.5 rounded-lg bg-[#FDF2F4] hover:bg-[#8B1527] text-[#8B1527] hover:text-white border border-[#8B1527]/30 font-bold text-left transition-colors';
        saveBtn.textContent = `Save '${cleanQ}' to Plant Rates`;
        saveBtn.addEventListener('mousedown', async (e) => {
          e.preventDefault();
          const saved = await DB.saveRate({
            name: cleanQ,
            category: '',
            retailPrice: curRate,
            wholesalePrice: state.isWholesale ? curRate : 0,
            updatedAt: Date.now()
          });
          if (curItem) {
            curItem.description = saved.name;
            curItem.linkedRateId = saved.id;
            curItem.isCustomPrice = false;
          }
          hideAllRateSuggestions();
          renderRowRateStatus(rowIdx);
          updateLedgerTabCounts();
          showToast(`Saved "${saved.name}" to Plant Rates`, 'success');
        });
        wrap.appendChild(saveBtn);
      }
      box.appendChild(wrap);
      box.classList.remove('hidden');
      state.activeRateDropdownRowIndex = rowIdx;
      return;
    }

    matches.forEach(rateObj => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-full text-left px-2.5 py-2 hover:bg-[#FDF2F4] border-b border-gray-100 last:border-b-0 flex items-center justify-between gap-2 text-xs';
      const wPrice = Number(rateObj.wholesalePrice) || 0;
      const rPrice = Number(rateObj.retailPrice) || 0;
      const wBadge = state.isWholesale
        ? 'bg-[#1B6B3A] text-white'
        : 'bg-gray-100 text-gray-700';
      const rBadge = !state.isWholesale
        ? 'bg-[#8B1527] text-white'
        : 'bg-gray-100 text-gray-700';
      btn.innerHTML = `
        <div class="min-w-0">
          <div class="font-bold text-gray-900 truncate">${escapeHtml(rateObj.name)}</div>
          ${rateObj.category ? `<div class="text-[10px] text-gray-500">${escapeHtml(rateObj.category)}</div>` : ''}
        </div>
        <div class="flex items-center gap-1 shrink-0 text-[10px] font-mono font-bold">
          <span class="px-1.5 py-0.5 rounded ${wBadge}">W: ₹${escapeHtml(formatNumberIn(wPrice, false))}</span>
          <span class="px-1.5 py-0.5 rounded ${rBadge}">R: ₹${escapeHtml(formatNumberIn(rPrice, false))}</span>
        </div>
      `;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const item = state.items[rowIdx];
        if (!item) return;
        item.description = rateObj.name;
        item.rate = resolveTierPrice(rateObj, state.isWholesale);
        item.linkedRateId = rateObj.id;
        item.isCustomPrice = false;
        hideAllRateSuggestions();
        renderItemsTable();
        recalculateTotalsAndRender();
        const qtyInp = document.querySelector(`.item-qty-input[data-row="${rowIdx}"]`);
        if (qtyInp) {
          qtyInp.focus();
          qtyInp.select();
        }
      });
      box.appendChild(btn);
    });

    box.classList.remove('hidden');
    state.activeRateDropdownRowIndex = rowIdx;
  }

  function addRow(focusNew = true) {
    state.items.push(createEmptyItem());
    renderItemsTable();
    recalculateTotalsAndRender();
    if (focusNew) {
      const idx = state.items.length - 1;
      const inp = document.querySelector(`.item-desc-input[data-row="${idx}"]`);
      if (inp) inp.focus();
    }
  }

  // =========================================================================
  // Customer Autocomplete in Review Form (2+ chars, mobile empty, max 4)
  // =========================================================================
  function hideCustomerSuggestions() {
    const box = $('#customerSuggestions');
    if (box) box.classList.add('hidden');
  }

  function applySelectedCustomerToBill(cust) {
    state.customerName = cust.name || '';
    state.customerMobile = cust.phoneNumber || '';
    state.customerAddress = cust.address || '';
    const due = Number(cust.outstandingBalance) || 0;
    state.previousDues = due > 0.009 ? Domain.round2(due) : 0;

    $('#editorCustomerName').value = state.customerName;
    $('#editorCustomerMobile').value = state.customerMobile;
    $('#editorCustomerAddress').value = state.customerAddress;
    $('#editorPreviousDues').value = state.previousDues > 0 ? formatEditable(state.previousDues) : '';

    hideCustomerSuggestions();

    // Remember retail/wholesale tier for new bills unless user already overrode
    if (!state.currentMemoId && !state.userOverrodeTier) {
      const remembered = findLastTierForCustomer(state.customerName, state.customerMobile);
      if (remembered !== null && remembered !== state.isWholesale) {
        applyWholesaleToggle(remembered, false);
        showToast(`${cust.name}: ${remembered ? 'Wholesale' : 'Retail'} (from last bill)`, 'info');
      }
    }

    recalculateTotalsAndRender();
  }

  function renderCustomerSuggestions() {
    const box = $('#customerSuggestions');
    if (!box) return;

    const query = String(state.customerName || '').trim();
    const mobile = String(state.customerMobile || '').trim();

    if (query.length < 2 || mobile.length > 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    const qLower = query.toLowerCase();
    const matches = DB.getAllCustomers()
      .filter(c => {
        const cName = String(c.name || '').toLowerCase();
        const cPhone = String(c.phoneNumber || '').toLowerCase();
        return cName.includes(qLower) || cPhone.includes(qLower);
      })
      .slice(0, 4);

    if (matches.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }

    box.innerHTML = '';
    matches.forEach(cust => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-full text-left px-3 py-2 hover:bg-[#FDF2F4] border-b border-gray-100 last:border-b-0 flex items-center justify-between gap-2 text-xs';
      const label = cust.phoneNumber ? `${cust.name} (${cust.phoneNumber})` : cust.name;
      const due = Number(cust.outstandingBalance) || 0;
      btn.innerHTML = `
        <span class="font-bold text-gray-900 truncate">${escapeHtml(label)}</span>
        ${due > 0.009
          ? `<span class="text-[11px] font-bold text-[#C62828] shrink-0">Due: ₹${escapeHtml(formatNumberIn(due, false))}</span>`
          : ''}
      `;
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        applySelectedCustomerToBill(cust);
      });
      box.appendChild(btn);
    });
    box.classList.remove('hidden');
  }

  // =========================================================================
  // Wholesale / Retail Switch
  // =========================================================================
  function applyWholesaleToggle(isWholesale, isUserAction = true) {
    state.isWholesale = Boolean(isWholesale);
    if (isUserAction) state.userOverrodeTier = true;

    const toggle = $('#rateModeToggle');
    if (toggle) toggle.checked = state.isWholesale;

    const rates = DB.getAllRates();
    let updatedCount = 0;
    let customKeptCount = 0;

    state.items.forEach(item => {
      if (item.isCustomPrice) {
        customKeptCount++;
        return;
      }
      let matchedRate = item.linkedRateId
        ? rates.find(r => String(r.id) === String(item.linkedRateId))
        : null;
      if (!matchedRate && item.description.trim()) {
        const candidate = rates.find(r =>
          Domain.PlantNameMatcher.matches(r.name, item.description)
        );
        if (candidate) {
          const curRate = Number(item.rate) || 0;
          if (curRate === 0 || curRate === Number(candidate.retailPrice) || curRate === Number(candidate.wholesalePrice)) {
            matchedRate = candidate;
            item.linkedRateId = candidate.id;
          }
        }
      }
      if (matchedRate) {
        item.rate = resolveTierPrice(matchedRate, state.isWholesale);
        updatedCount++;
      }
    });

    if (isUserAction && (updatedCount > 0 || customKeptCount > 0)) {
      const tierLabel = state.isWholesale ? 'Wholesale' : 'Retail';
      showToast(`Switched ${updatedCount} items to ${tierLabel} - ${customKeptCount} custom price kept`, 'info');
    }

    renderItemsTable();
    recalculateTotalsAndRender();
  }

  // =========================================================================
  // Bill Lifecycle: New / Save / Edit / Duplicate / Delete / Create for Customer
  // =========================================================================
  function hasUnsavedDraftContent() {
    if (String(state.customerName || '').trim()) return true;
    if (String(state.customerMobile || '').trim()) return true;
    if (String(state.customerAddress || '').trim()) return true;
    if (Number(state.previousDues) > 0) return true;
    if (Number(state.discount) > 0) return true;
    if (state.hasCustomPayment && String($('#editorPaidAmount')?.value || '').trim() !== '') return true;
    return state.items.some(it => String(it.description || '').trim() !== '' || (Number(it.rate) || 0) > 0);
  }

  function syncInputsFromState() {
    const profile = DB.getBusinessProfile();
    updateEditorHeader();
    $('#editorMemoNumber').value = state.memoNumber;
    $('#editorDate').value = state.date;
    $('#editorCustomerName').value = state.customerName;
    $('#editorCustomerMobile').value = state.customerMobile;
    $('#editorCustomerAddress').value = state.customerAddress;
    $('#rateModeToggle').checked = state.isWholesale;
    $('#editorDiscount').value = state.discount > 0 ? formatEditable(state.discount) : '';
    $('#editorDiscountType').value = state.discountType;
    $('#editorTax').value = state.taxPercentage > 0
      ? formatEditable(state.taxPercentage)
      : (profile.enableTax && profile.taxPercentage > 0 ? formatEditable(profile.taxPercentage) : '');
    $('#editorPreviousDues').value = state.previousDues > 0 ? formatEditable(state.previousDues) : '';
    $('#editorPaymentMethod').value = state.paymentMethod || 'Cash';
    $('#editorPaidAmount').value = state.hasCustomPayment ? formatEditable(state.paidAmount) : '';
    $('#editorDueNote').value = state.dueNote || 'Carry Forward';
  }

  function resetBlankMemo(prefillCustomer = null) {
    const profile = DB.getBusinessProfile();
    state.currentMemoId = null;
    state.createdAt = null;
    state.memoNumber = String(profile.nextMemoNumber || 1001);
    state.date = getTodayFormatted();
    state.isWholesale = false;
    state.userOverrodeTier = false;
    state.customerName = prefillCustomer ? String(prefillCustomer.name || '') : '';
    state.customerMobile = prefillCustomer ? String(prefillCustomer.phoneNumber || '') : '';
    state.customerAddress = prefillCustomer ? String(prefillCustomer.address || '') : '';
    state.items = [createEmptyItem()];
    state.discount = 0;
    state.discountType = 'amount';
    state.taxPercentage = profile.enableTax ? (Number(profile.taxPercentage) || 0) : 0;
    const due = prefillCustomer ? (Number(prefillCustomer.outstandingBalance) || 0) : 0;
    state.previousDues = due > 0.009 ? Domain.round2(due) : 0;
    state.paymentMethod = 'Cash';
    state.hasCustomPayment = false;
    state.paidAmount = 0;
    state.dueNote = 'Carry Forward';

    if (prefillCustomer) {
      const remembered = findLastTierForCustomer(state.customerName, state.customerMobile);
      if (remembered !== null) {
        state.isWholesale = remembered;
      }
    }

    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();
  }

  function handleNewMemoClick() {
    if (hasUnsavedDraftContent()) {
      showConfirmDialog({
        title: 'Start New Bill?',
        message: 'Current unsaved draft entries will be cleared. Start a blank bill without saving?',
        okLabel: 'New Bill',
        okClass: 'bg-[#8B1527] text-white',
        onConfirm: () => {
          resetBlankMemo();
          switchView('review');
          showToast('Started new cash memo (not auto-saved)', 'info');
        }
      });
      return;
    }
    resetBlankMemo();
    switchView('review');
  }

  function createNewBillForCustomer(cust) {
    closeModal('customerProfileModal');
    resetBlankMemo(cust);
    switchView('review');
    showToast(`New bill prepared for ${cust.name}`, 'info');
  }

  function loadMemoIntoEditor(memo) {
    if (!memo) return;
    closeModal('customerProfileModal');
    closeModal('historyDrawer');
    switchView('review');

    state.currentMemoId = memo.id;
    state.createdAt = memo.createdAt || null;
    state.memoNumber = String(memo.memoNumber || '');
    state.date = memo.date || getTodayFormatted();
    state.isWholesale = Boolean(memo.isWholesale);
    state.userOverrodeTier = false;
    state.customerName = memo.customerName || '';
    state.customerMobile = memo.customerMobile || '';
    state.customerAddress = memo.customerAddress || '';
    state.items = (Array.isArray(memo.items) && memo.items.length > 0)
      ? memo.items.map(it => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        return {
          description: String(it.description || ''),
          quantity: q,
          rate: r,
          amount: Domain.round2(q * r),
          linkedRateId: it.linkedRateId || null,
          isCustomPrice: Boolean(it.isCustomPrice)
        };
      })
      : [createEmptyItem()];
    state.discount = Number(memo.discount) || 0;
    state.discountType = memo.discountType === '%' ? '%' : 'amount';
    state.taxPercentage = Number(memo.taxPercentage) || 0;
    state.previousDues = Number(memo.previousDues) || 0;
    state.paymentMethod = memo.paymentMethod || 'Cash';

    const calcFull = Domain.computeMemoCalculation({
      items: state.items,
      discount: state.discount,
      discountType: state.discountType,
      taxPercentage: state.taxPercentage,
      previousDues: state.previousDues,
      paidAmount: memo.paidAmount,
      hasCustomPayment: true
    });
    const isCustomPaid = Math.abs((Number(memo.paidAmount) || 0) - calcFull.totalPayable) > 0.009;
    state.hasCustomPayment = isCustomPaid;
    state.paidAmount = isCustomPaid ? (Number(memo.paidAmount) || 0) : calcFull.totalPayable;
    state.dueNote = memo.paymentStatusNote || 'Carry Forward';

    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();
    showToast(`Loaded Memo #${memo.memoNumber}`, 'info');
  }

  async function handleSaveMemo(andPrint = false) {
    const calc = getCalculation();
    const validItems = state.items
      .filter(it => String(it.description || '').trim() !== '' || (Number(it.rate) || 0) > 0)
      .map(it => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        return {
          description: String(it.description || '').trim(),
          quantity: q,
          rate: r,
          amount: Domain.round2(q * r),
          linkedRateId: it.linkedRateId || null,
          isCustomPrice: Boolean(it.isCustomPrice)
        };
      });

    if (validItems.length === 0) {
      showToast('Add at least one item before saving', 'error');
      return null;
    }

    const now = Date.now();
    const payload = {
      id: state.currentMemoId || undefined,
      memoNumber: String($('#editorMemoNumber').value || state.memoNumber || '').trim(),
      date: String($('#editorDate').value || state.date || getTodayFormatted()).trim(),
      customerName: String($('#editorCustomerName').value || '').trim(),
      customerMobile: String($('#editorCustomerMobile').value || '').trim(),
      customerAddress: String($('#editorCustomerAddress').value || '').trim(),
      items: validItems,
      subtotal: calc.subtotal,
      discount: Number(state.discount) || 0,
      discountType: state.discountType,
      taxPercentage: Number(state.taxPercentage) || 0,
      taxAmount: calc.taxAmount,
      previousDues: Number(state.previousDues) || 0,
      grandTotal: calc.grandTotal,
      paidAmount: calc.effectivePaid,
      balanceDue: calc.balanceDue,
      paymentMethod: state.paymentMethod || 'Cash',
      paymentStatusNote: calc.balanceDue > 0.009 ? (String(state.dueNote || '').trim() || 'Carry Forward') : 'Fully Paid',
      isWholesale: Boolean(state.isWholesale),
      createdAt: state.createdAt || now,
      updatedAt: now
    };

    try {
      const saved = await DB.saveMemo(payload);
      state.currentMemoId = saved.id;
      state.createdAt = saved.createdAt;
      updateEditorHeader();
      updateLedgerTabCounts();
      refreshCustomerLedgerIndicator(calc);
      if (state.currentView === 'ledger' && state.ledgerTab === 'customers') {
        renderCustomerList();
      }
      showToast(`Saved Memo #${saved.memoNumber}`, 'success');
      if (andPrint) {
        renderSlipPreview(calc);
        setTimeout(() => window.print(), 80);
      }
      return saved;
    } catch (e) {
      showToast(`Failed to save memo: ${e.message}`, 'error');
      return null;
    }
  }

  // =========================================================================
  // Ledger -> Customers Tab, Customer Form, Profile History & Settle Due
  // =========================================================================
  function getBillsForCustomer(cust) {
    if (!cust) return [];
    return DB.getAllMemos().filter(bill =>
      Domain.CustomerMatcher.matches(bill.customerName, bill.customerMobile, cust.name, cust.phoneNumber)
    );
  }

  function renderCustomerList() {
    const container = $('#customerListContainer');
    if (!container) return;
    updateLedgerTabCounts();

    const q = String($('#customerSearchInput')?.value || '').trim().toLowerCase();
    let list = DB.getAllCustomers();
    if (q) {
      list = list.filter(c =>
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.phoneNumber || '').toLowerCase().includes(q) ||
        String(c.address || '').toLowerCase().includes(q)
      );
    }

    container.innerHTML = '';
    if (list.length === 0) {
      container.innerHTML = `
        <div class="text-center py-10 text-gray-500 text-xs border border-dashed border-gray-300 rounded-xl bg-gray-50/50">
          ${q ? 'No customers match your search.' : 'No customers saved in Ledger yet. Tap "+ Add Customer Profile" or "+ Add" on a bill.'}
        </div>
      `;
      return;
    }

    list.forEach(cust => {
      const due = Number(cust.outstandingBalance) || 0;
      const purchased = Number(cust.totalPurchased) || 0;
      const card = document.createElement('div');
      card.className = 'p-3.5 rounded-xl border border-[#E2D9D0] bg-[#FFFDF9] hover:border-[#8B1527]/50 transition-colors cursor-pointer flex items-center justify-between gap-3';
      card.innerHTML = `
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="font-bold text-sm text-[#1F1A1C] truncate">${escapeHtml(cust.name)}</div>
          <div class="text-xs text-[#6B5F63] truncate">
            ${escapeHtml([cust.phoneNumber, cust.address].filter(Boolean).join(' • ') || 'No mobile / address')}
          </div>
          ${due > 0.009
            ? `<div class="text-xs font-bold text-[#C62828] pt-0.5">Due: ₹${escapeHtml(formatNumberIn(due, false))} (${escapeHtml(cust.lastPromiseNote || 'Carry Forward')})</div>`
            : `<div class="text-xs font-semibold text-[#1B6B3A] pt-0.5">Settled • Total: ₹${escapeHtml(formatNumberIn(purchased, false))}</div>`
          }
        </div>
        <div class="flex items-center space-x-1.5 shrink-0">
          ${due > 0.009 ? `
            <button type="button" class="btn-cust-settle px-2.5 py-1.5 bg-[#E6F4EA] hover:bg-[#1B6B3A] text-[#1B6B3A] hover:text-white rounded-lg text-xs font-bold transition-colors" title="Settle Due">
              ₹ Pay
            </button>` : ''}
          <button type="button" class="btn-cust-delete px-2 py-1.5 text-gray-400 hover:text-[#C62828] hover:bg-red-50 rounded-lg text-xs font-bold transition-colors" title="Delete Customer">
            🗑️
          </button>
        </div>
      `;

      card.addEventListener('click', () => openCustomerProfileModal(cust.id));

      const settleBtn = card.querySelector('.btn-cust-settle');
      if (settleBtn) {
        settleBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openSettleDueModal(cust.id);
        });
      }

      const delBtn = card.querySelector('.btn-cust-delete');
      if (delBtn) {
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          confirmDeleteCustomer(cust);
        });
      }

      container.appendChild(card);
    });
  }

  function confirmDeleteCustomer(cust) {
    showConfirmDialog({
      title: 'Delete Customer Profile?',
      message: `Remove "${cust.name}" from the Ledger? Existing cash memos will NOT be deleted.`,
      okLabel: 'Delete',
      okClass: 'bg-[#C62828] text-white',
      onConfirm: async () => {
        await DB.deleteCustomer(cust.id);
        if (state.activeProfileCustomerId === cust.id) {
          closeModal('customerProfileModal');
          state.activeProfileCustomerId = null;
        }
        renderCustomerList();
        refreshCustomerLedgerIndicator();
        showToast(`Deleted "${cust.name}" from Ledger`, 'info');
      }
    });
  }

  function openCustomerFormModal(customer = null) {
    state.editingCustomerId = customer ? customer.id : null;
    $('#customerFormTitle').textContent = customer ? 'Edit Customer' : 'Add Customer';
    $('#custFormName').value = customer ? (customer.name || '') : '';
    $('#custFormPhone').value = customer ? (customer.phoneNumber || '') : '';
    $('#custFormAddress').value = customer ? (customer.address || '') : '';
    $('#btnSaveCustomerForm').disabled = !String($('#custFormName').value).trim();
    openModal('customerFormModal');
    setTimeout(() => $('#custFormName').focus(), 40);
  }

  async function submitCustomerForm() {
    const name = String($('#custFormName').value || '').trim();
    const phone = String($('#custFormPhone').value || '').trim();
    const address = String($('#custFormAddress').value || '').trim();
    if (!name) {
      showToast('Customer name is required', 'error');
      return;
    }

    if (state.editingCustomerId) {
      const existing = DB.getAllCustomers().find(c => String(c.id) === String(state.editingCustomerId));
      if (existing) {
        await DB.saveCustomer({
          ...existing,
          name,
          phoneNumber: phone,
          address,
          lastTransactionAt: Date.now()
        });
        showToast(`Updated "${name}"`, 'success');
      }
    } else {
      const existingMatch = Domain.CustomerMatcher.findMatch(DB.getAllCustomers(), name, phone);
      if (existingMatch) {
        showToast(`"${existingMatch.name}" is already in Ledger`, 'info');
      } else {
        await DB.addRegularCustomer(name, phone, address);
        showToast(`Added "${name}" to Ledger`, 'success');
      }
    }

    closeModal('customerFormModal');
    renderCustomerList();
    refreshCustomerLedgerIndicator();
    if (state.activeProfileCustomerId) {
      openCustomerProfileModal(state.activeProfileCustomerId);
    }
  }

  function openCustomerProfileModal(customerId) {
    const cust = DB.getAllCustomers().find(c => String(c.id) === String(customerId));
    if (!cust) return;
    state.activeProfileCustomerId = cust.id;

    const due = Number(cust.outstandingBalance) || 0;
    $('#profileCustName').textContent = cust.name;
    $('#profileCustMeta').textContent = [cust.phoneNumber, cust.address].filter(Boolean).join(' • ') || 'No phone or address';

    const dueEl = $('#profileCustDue');
    dueEl.textContent = formatInr(due);
    dueEl.className = due > 0.009
      ? 'text-xl font-black font-mono text-[#C62828]'
      : 'text-xl font-black font-mono text-[#1B6B3A]';

    $('#profileCustTotals').textContent = `Billed: ${formatInr(cust.totalPurchased)} • Paid: ${formatInr(cust.totalPaid)}`;

    const settleBtn = $('#btnProfileSettleDue');
    if (due > 0.009) {
      settleBtn.classList.remove('hidden');
    } else {
      settleBtn.classList.add('hidden');
    }

    const custBills = getBillsForCustomer(cust);
    $('#profileBillsHeading').textContent = `Billing History (${custBills.length})`;
    const listEl = $('#profileBillsList');
    listEl.innerHTML = '';

    if (custBills.length === 0) {
      listEl.innerHTML = `
        <div class="p-6 text-center text-xs text-gray-500 bg-white rounded-xl border border-[#E2D9D0]">
          No saved cash memos for this customer yet.
        </div>
      `;
    } else {
      custBills.forEach(bill => {
        const billDue = Number(bill.balanceDue) || 0;
        const row = document.createElement('div');
        row.className = 'bg-white border border-[#E2D9D0] rounded-xl p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2';
        row.innerHTML = `
          <div>
            <div class="text-xs font-bold text-[#1F1A1C]">
              Memo #${escapeHtml(bill.memoNumber)} • ${escapeHtml(bill.date)}
              ${bill.isWholesale ? '<span class="ml-1.5 px-1.5 py-0.5 text-[10px] rounded bg-[#E6F4EA] text-[#1B6B3A]">Wholesale</span>' : ''}
            </div>
            <div class="text-[11px] font-mono mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
              <span>Total: ₹${escapeHtml(formatNumberIn(bill.grandTotal, false))}</span>
              <span>| Paid: ₹${escapeHtml(formatNumberIn(bill.paidAmount, false))}</span>
              <span class="font-bold ${billDue > 0.009 ? 'text-[#C62828]' : 'text-[#1B6B3A]'}">
                | Due: ₹${escapeHtml(formatNumberIn(billDue, false))}
              </span>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <button type="button" class="btn-prof-bill-edit px-2.5 py-1 bg-[#FDF2F4] text-[#8B1527] hover:bg-[#8B1527] hover:text-white rounded-lg text-[11px] font-bold">Edit</button>
            <button type="button" class="btn-prof-bill-print px-2.5 py-1 bg-amber-100 text-amber-900 hover:bg-amber-200 rounded-lg text-[11px] font-bold">Print</button>
            <button type="button" class="btn-prof-bill-jpeg px-2.5 py-1 bg-gray-100 text-gray-800 hover:bg-gray-200 rounded-lg text-[11px] font-bold">JPEG</button>
            <button type="button" class="btn-prof-bill-pdf px-2.5 py-1 bg-gray-100 text-gray-800 hover:bg-gray-200 rounded-lg text-[11px] font-bold">PDF</button>
          </div>
        `;

        row.querySelector('.btn-prof-bill-edit').addEventListener('click', () => {
          loadMemoIntoEditor(bill);
        });
        row.querySelector('.btn-prof-bill-print').addEventListener('click', () => {
          loadMemoIntoEditor(bill);
          setTimeout(() => window.print(), 100);
        });
        row.querySelector('.btn-prof-bill-jpeg').addEventListener('click', () => {
          showToast('JPEG export will be enabled in Phase 5; use Print for now', 'info');
        });
        row.querySelector('.btn-prof-bill-pdf').addEventListener('click', () => {
          showToast('PDF export will be enabled in Phase 5; use Print for now', 'info');
        });

        listEl.appendChild(row);
      });
    }

    openModal('customerProfileModal');
  }

  function openSettleDueModal(customerId) {
    const cust = DB.getAllCustomers().find(c => String(c.id) === String(customerId));
    if (!cust) return;
    state.settlingCustomerId = cust.id;
    const due = Number(cust.outstandingBalance) || 0;
    $('#settleCustName').textContent = cust.name;
    $('#settleDueAmount').textContent = formatInr(due);
    $('#settleAmountInput').value = due > 0.009 ? formatEditable(due) : '';
    $('#settleNoteInput').value = 'Paid in Cash';
    $('#settleAmountError').classList.add('hidden');
    $('#btnConfirmSettle').disabled = due <= 0;
    openModal('paymentSettleModal');
    setTimeout(() => {
      const inp = $('#settleAmountInput');
      if (inp) { inp.focus(); inp.select(); }
    }, 40);
  }

  async function submitSettleDue() {
    const custId = state.settlingCustomerId;
    if (!custId) return;
    const amount = Number($('#settleAmountInput').value);
    const errEl = $('#settleAmountError');
    if (!amount || amount <= 0) {
      errEl.textContent = 'Enter a positive payment amount';
      errEl.classList.remove('hidden');
      return;
    }
    errEl.classList.add('hidden');

    const note = String($('#settleNoteInput').value || '').trim() || 'Paid in Cash';
    const updated = await DB.recordCustomerPayment(custId, amount, note);
    closeModal('paymentSettleModal');
    state.settlingCustomerId = null;

    if (updated) {
      showToast(`Recorded ${formatInr(amount, false)} payment for ${updated.name}`, 'success');
    }
    renderCustomerList();
    if (state.activeProfileCustomerId === custId && !$('#customerProfileModal').classList.contains('hidden')) {
      openCustomerProfileModal(custId);
    }
  }

  // =========================================================================
  // Ledger -> Plant Rates Tab, CRUD Dialog, Export CSV/JSON & Paste/Import Review
  // =========================================================================
  function formatShortUpdatedDate(ts) {
    const ms = Number(ts) || 0;
    if (ms <= 0) return '';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return '';
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yy = String(d.getFullYear()).slice(-2);
    return `Updated ${dd}/${mm}/${yy}`;
  }

  function renderRateEngineControls() {
    const profile = DB.getBusinessProfile();
    const isGemini = (profile.scanEngine || 'gemini') !== 'other_ai';
    const gBtn = $('#btnRatesEngineGemini');
    const oBtn = $('#btnRatesEngineOther');
    if (gBtn && oBtn) {
      gBtn.className = isGemini
        ? 'px-3 py-1 bg-[#8B1527] text-white transition-colors'
        : 'px-3 py-1 bg-white text-gray-700 hover:bg-gray-50 transition-colors';
      oBtn.className = !isGemini
        ? 'px-3 py-1 bg-[#8B1527] text-white transition-colors'
        : 'px-3 py-1 bg-white text-gray-700 hover:bg-gray-50 transition-colors';
    }
    const styleVal = profile.rateNameStyle || 'roman_with_hindi';
    document.querySelectorAll('.rate-style-chip').forEach(btn => {
      const active = btn.dataset.style === styleVal;
      btn.className = active
        ? 'rate-style-chip px-2.5 py-1 rounded-full font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'rate-style-chip px-2.5 py-1 rounded-full font-semibold border border-gray-300 bg-white text-gray-700 hover:border-[#8B1527]/50';
    });
  }

  function getDistinctRateCategories(ratesList = DB.getAllRates()) {
    const set = new Set();
    ratesList.forEach(r => {
      const c = String(r.category || '').trim();
      if (c) set.add(c);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
  }

  function renderRatesList() {
    const container = $('#ratesListContainer');
    const emptyState = $('#ratesEmptyState');
    const chipsBox = $('#ratesCategoryChips');
    const countLabel = $('#ratesCountLabel');
    if (!container) return;

    updateLedgerTabCounts();
    renderRateEngineControls();

    const allRates = DB.getAllRates();
    const categories = getDistinctRateCategories(allRates);

    if (categories.length < 2) {
      state.ratesSelectedCategory = 'ALL';
      if (chipsBox) {
        chipsBox.classList.add('hidden');
        chipsBox.innerHTML = '';
      }
    } else if (chipsBox) {
      if (state.ratesSelectedCategory !== 'ALL' && !categories.includes(state.ratesSelectedCategory)) {
        state.ratesSelectedCategory = 'ALL';
      }
      chipsBox.classList.remove('hidden');
      chipsBox.innerHTML = '';
      ['ALL', ...categories].forEach(cat => {
        const active = state.ratesSelectedCategory === cat;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.textContent = cat === 'ALL' ? 'All Categories' : cat;
        chip.className = active
          ? 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#8B1527] text-white'
          : 'px-2.5 py-1 rounded-full text-[11px] font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200';
        chip.addEventListener('click', () => {
          state.ratesSelectedCategory = cat;
          renderRatesList();
        });
        chipsBox.appendChild(chip);
      });
    }

    if (allRates.length === 0) {
      if (emptyState) emptyState.classList.remove('hidden');
      container.innerHTML = '';
      if (countLabel) countLabel.textContent = '0 plants';
      return;
    }
    if (emptyState) emptyState.classList.add('hidden');

    const q = String($('#ratesSearchInput')?.value || '').trim().toLowerCase();
    const sortMode = $('#ratesSortSelect')?.value || state.ratesSort || 'az';
    state.ratesSort = sortMode;

    let filtered = allRates.filter(r => {
      if (state.ratesSelectedCategory !== 'ALL' && String(r.category || '').trim() !== state.ratesSelectedCategory) {
        return false;
      }
      if (!q) return true;
      return String(r.name || '').toLowerCase().includes(q) || String(r.category || '').toLowerCase().includes(q);
    });

    const effectivePrice = r => (Number(r.retailPrice) || 0) > 0 ? Number(r.retailPrice) : (Number(r.wholesalePrice) || 0);
    filtered.sort((a, b) => {
      if (sortMode === 'recent') {
        const diff = (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
        if (diff !== 0) return diff;
      } else if (sortMode === 'price_asc') {
        const diff = effectivePrice(a) - effectivePrice(b);
        if (diff !== 0) return diff;
      } else if (sortMode === 'price_desc') {
        const diff = effectivePrice(b) - effectivePrice(a);
        if (diff !== 0) return diff;
      }
      return String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' });
    });

    if (countLabel) {
      countLabel.textContent = filtered.length === 1 ? '1 plant' : `${filtered.length} plants`;
    }

    container.innerHTML = '';
    if (filtered.length === 0) {
      container.innerHTML = `<div class="text-center py-8 text-xs text-gray-500">No plants match your search or category filter.</div>`;
      return;
    }

    filtered.forEach(r => {
      const updatedLabel = formatShortUpdatedDate(r.updatedAt);
      const card = document.createElement('div');
      card.className = 'p-3.5 rounded-xl border border-[#E2D9D0] bg-[#FFFDF9] hover:border-[#8B1527]/50 transition-colors cursor-pointer flex items-center justify-between gap-3 text-xs';
      card.innerHTML = `
        <div class="min-w-0 flex-1 space-y-1">
          <div class="font-bold text-sm text-[#1F1A1C] truncate">${escapeHtml(r.name)}</div>
          <div class="flex flex-wrap items-center gap-1.5 text-[10px]">
            ${r.category ? `<span class="px-2 py-0.5 rounded-full bg-[#FDF2F4] text-[#8B1527] font-bold">${escapeHtml(r.category)}</span>` : ''}
            ${updatedLabel ? `<span class="text-[#6B5F63]">${escapeHtml(updatedLabel)}</span>` : ''}
          </div>
        </div>
        <div class="flex flex-col items-end gap-0.5 shrink-0 font-mono text-xs">
          <span class="text-[#1B6B3A] font-bold">W: ₹${escapeHtml(formatNumberIn(r.wholesalePrice || 0, false))}</span>
          <span class="text-[#8B1527] font-bold">R: ₹${escapeHtml(formatNumberIn(r.retailPrice || 0, false))}</span>
        </div>
      `;
      card.addEventListener('click', () => openPlantRateDialog(r));
      container.appendChild(card);
    });
  }

  function updatePlantRateDialogValidation() {
    const name = String($('#rateFormName')?.value || '').trim();
    const retail = Number($('#rateFormRetail')?.value) || 0;
    const wholesale = Number($('#rateFormWholesale')?.value) || 0;

    const dupWarn = $('#rateFormDupWarn');
    if (dupWarn) {
      const dup = name
        ? DB.getAllRates().find(r =>
          String(r.id) !== String(state.editingRateId || '') &&
          Domain.PlantNameMatcher.matches(r.name, name)
        )
        : null;
      if (dup) {
        dupWarn.textContent = `Similar plant already in catalog: ${dup.name}`;
        dupWarn.classList.remove('hidden');
      } else {
        dupWarn.classList.add('hidden');
      }
    }

    const saveBtn = $('#btnSavePlantRate');
    if (saveBtn) {
      saveBtn.disabled = !(name.length > 0 && (retail > 0 || wholesale > 0));
    }
  }

  function openPlantRateDialog(rateObj = null) {
    state.editingRateId = rateObj ? rateObj.id : null;
    $('#plantRateDialogTitle').textContent = rateObj ? 'Edit Plant Rate' : 'Add Plant Rate';
    $('#rateFormName').value = rateObj ? (rateObj.name || '') : '';
    $('#rateFormCategory').value = rateObj ? (rateObj.category || '') : '';
    $('#rateFormRetail').value = rateObj && Number(rateObj.retailPrice) > 0 ? formatEditable(rateObj.retailPrice) : '';
    $('#rateFormWholesale').value = rateObj && Number(rateObj.wholesalePrice) > 0 ? formatEditable(rateObj.wholesalePrice) : '';

    const delBtn = $('#btnDeletePlantRate');
    if (delBtn) {
      if (rateObj) delBtn.classList.remove('hidden');
      else delBtn.classList.add('hidden');
    }

    const chipsEl = $('#rateFormCatChips');
    if (chipsEl) {
      chipsEl.innerHTML = '';
      const cats = getDistinctRateCategories().slice(0, 6);
      cats.forEach(cat => {
        const cBtn = document.createElement('button');
        cBtn.type = 'button';
        cBtn.textContent = cat;
        cBtn.className = 'px-2 py-0.5 rounded-full bg-gray-100 hover:bg-[#FDF2F4] hover:text-[#8B1527] text-[11px] font-semibold border border-gray-200';
        cBtn.addEventListener('click', () => {
          $('#rateFormCategory').value = cat;
        });
        chipsEl.appendChild(cBtn);
      });
    }

    updatePlantRateDialogValidation();
    openModal('plantRateDialogModal');
    setTimeout(() => $('#rateFormName')?.focus(), 40);
  }

  async function submitPlantRateDialog() {
    const name = String($('#rateFormName').value || '').trim();
    const category = String($('#rateFormCategory').value || '').trim();
    const retailPrice = Domain.round2(Math.max(0, Number($('#rateFormRetail').value) || 0));
    const wholesalePrice = Domain.round2(Math.max(0, Number($('#rateFormWholesale').value) || 0));
    if (!name || (retailPrice <= 0 && wholesalePrice <= 0)) {
      showToast('Enter a plant name and at least one price > 0', 'error');
      return;
    }

    const saved = await DB.saveRate({
      id: state.editingRateId || undefined,
      name,
      category,
      retailPrice,
      wholesalePrice,
      updatedAt: Date.now()
    });
    closeModal('plantRateDialogModal');
    state.editingRateId = null;
    renderRatesList();
    renderItemsTable();
    recalculateTotalsAndRender();
    showToast(`Saved "${saved.name}"`, 'success');
  }

  function openRatePasteModal() {
    const profile = DB.getBusinessProfile();
    const style = profile.rateNameStyle || 'roman_with_hindi';
    const labels = {
      roman_with_hindi: 'Roman + Hindi',
      english_with_hindi: 'English + Hindi',
      as_written: 'As written'
    };
    $('#ratePromptStyleLabel').textContent = `Style: ${labels[style] || 'Roman + Hindi'}`;
    if (window.CashmemoAiParser) {
      $('#ratePromptPreviewText').textContent = window.CashmemoAiParser.AiPrompts.getRateListPrompt(style);
    }
    $('#ratePasteTextarea').value = '';
    openModal('ratePasteAiModal');
    setTimeout(() => $('#ratePasteTextarea')?.focus(), 40);
  }

  function openRateImportReviewModal(parsedEntries) {
    if (!parsedEntries || parsedEntries.length === 0) {
      showToast('No valid plant rates found to review', 'error');
      return;
    }
    state.rateReviewItems = parsedEntries.map(e => ({
      selected: true,
      name: String(e.name || '').trim(),
      category: String(e.category || '').trim(),
      retailPrice: Domain.round2(Math.max(0, Number(e.retailPrice) || 0)),
      wholesalePrice: Domain.round2(Math.max(0, Number(e.wholesalePrice) || 0))
    }));
    state.rateReviewPolicy = 'ADD_NEW_AND_UPDATE_EXISTING';
    document.querySelectorAll('input[name="rateImportPolicy"]').forEach(r => {
      r.checked = r.value === state.rateReviewPolicy;
    });
    renderRateImportReviewList();
    openModal('rateImportReviewModal');
  }

  function updateRateImportReviewSummary() {
    const selected = state.rateReviewItems.filter(it => it.selected && it.name && (it.retailPrice > 0 || it.wholesalePrice > 0));
    const sim = DB.simulateImportRates(selected, state.rateReviewPolicy);
    $('#rateImportSummaryText').textContent = `${sim.added} added, ${sim.updated} updated, ${sim.unchanged} unchanged`;
    $('#rateImportSelectedCount').textContent = `${selected.length} of ${state.rateReviewItems.length} selected`;
    $('#btnConfirmRateImport').disabled = selected.length === 0;
  }

  function renderRateImportReviewList() {
    const container = $('#rateImportPreviewList');
    if (!container) return;
    container.innerHTML = '';

    state.rateReviewItems.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'bg-white border border-[#E2D9D0] rounded-xl p-2.5 flex flex-wrap items-center gap-2 text-xs';
      row.innerHTML = `
        <input type="checkbox" data-idx="${idx}" class="rev-rate-chk rounded text-[#8B1527]" ${item.selected ? 'checked' : ''} />
        <input type="text" data-idx="${idx}" class="rev-rate-name flex-1 min-w-[140px] border border-gray-300 rounded-lg px-2 py-1 font-bold" value="${escapeHtml(item.name)}" placeholder="Name" />
        <input type="text" data-idx="${idx}" class="rev-rate-cat w-28 border border-gray-300 rounded-lg px-2 py-1" value="${escapeHtml(item.category)}" placeholder="Category" />
        <div class="flex items-center gap-1 font-mono">
          <span class="text-[10px] font-bold text-[#8B1527]">R:</span>
          <input type="number" step="any" min="0" data-idx="${idx}" class="rev-rate-ret w-20 border border-gray-300 rounded-lg px-2 py-1 text-right font-bold" value="${escapeHtml(item.retailPrice)}" />
        </div>
        <div class="flex items-center gap-1 font-mono">
          <span class="text-[10px] font-bold text-[#1B6B3A]">W:</span>
          <input type="number" step="any" min="0" data-idx="${idx}" class="rev-rate-wh w-20 border border-gray-300 rounded-lg px-2 py-1 text-right font-bold" value="${escapeHtml(item.wholesalePrice)}" />
        </div>
      `;
      container.appendChild(row);
    });

    container.querySelectorAll('.rev-rate-chk').forEach(chk => {
      chk.addEventListener('change', (e) => {
        state.rateReviewItems[Number(e.target.dataset.idx)].selected = e.target.checked;
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-name').forEach(inp => {
      inp.addEventListener('input', (e) => {
        state.rateReviewItems[Number(e.target.dataset.idx)].name = e.target.value.trim();
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-cat').forEach(inp => {
      inp.addEventListener('input', (e) => {
        state.rateReviewItems[Number(e.target.dataset.idx)].category = e.target.value.trim();
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-ret').forEach(inp => {
      inp.addEventListener('input', (e) => {
        state.rateReviewItems[Number(e.target.dataset.idx)].retailPrice = Math.max(0, Number(e.target.value) || 0);
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-wh').forEach(inp => {
      inp.addEventListener('input', (e) => {
        state.rateReviewItems[Number(e.target.dataset.idx)].wholesalePrice = Math.max(0, Number(e.target.value) || 0);
        updateRateImportReviewSummary();
      });
    });

    updateRateImportReviewSummary();
  }

  async function confirmRateImportReview() {
    const selected = state.rateReviewItems.filter(it => it.selected && it.name && (it.retailPrice > 0 || it.wholesalePrice > 0));
    if (selected.length === 0) return;
    const res = await DB.importPlantRates(selected, state.rateReviewPolicy);
    closeModal('rateImportReviewModal');
    renderRatesList();
    renderItemsTable();
    recalculateTotalsAndRender();
    showToast(`Imported: ${res.added || 0} added, ${res.updated || 0} updated`, 'success');
  }

  function openHistoryDrawer() {
    renderHistoryDrawer();
    openModal('historyDrawer');
  }

  function renderHistoryDrawer() {
    const q = $('#historySearchInput')?.value || '';
    const filter = $('#historyFilterSelect')?.value || 'ALL';
    const allMemos = DB.getAllMemos();
    const filtered = DB.searchMemos(q, filter, '');

    let totalSales = 0;
    let totalCollected = 0;
    let carryForward = 0;
    allMemos.forEach(m => {
      totalSales += (Number(m.grandTotal) || 0) + (Number(m.previousDues) || 0);
      totalCollected += Number(m.paidAmount) || 0;
      carryForward += Number(m.balanceDue) || 0;
    });

    $('#historyKpiTotalSales').textContent = formatInr(totalSales, false);
    $('#historyKpiCollected').textContent = formatInr(totalCollected, false);
    $('#historyKpiPendingDues').textContent = formatInr(carryForward, false);

    const container = $('#historyListContainer');
    container.innerHTML = '';
    if (filtered.length === 0) {
      container.innerHTML = `<div class="text-center py-8 text-xs text-gray-500">No cash memos found.</div>`;
      return;
    }

    filtered.forEach(m => {
      const due = Number(m.balanceDue) || 0;
      const card = document.createElement('div');
      card.className = 'p-3 rounded-xl border border-gray-200 bg-[#FFFDF9] space-y-1.5 text-xs';
      card.innerHTML = `
        <div class="flex justify-between items-start gap-2">
          <div>
            <div class="font-bold text-gray-900">
              Memo #${escapeHtml(m.memoNumber)}
              ${m.isWholesale ? '<span class="ml-1 px-1.5 py-0.5 text-[10px] rounded bg-[#E6F4EA] text-[#1B6B3A]">Wholesale</span>' : ''}
            </div>
            <div class="text-[11px] text-gray-600">${escapeHtml(m.customerName || '—')} ${m.customerMobile ? `• ${escapeHtml(m.customerMobile)}` : ''}</div>
            <div class="text-[10px] text-gray-400">${escapeHtml(m.date)}</div>
          </div>
          <div class="text-right font-mono">
            <div class="font-bold text-gray-900">₹${escapeHtml(formatNumberIn(m.grandTotal, false))}</div>
            <div class="text-[11px] font-bold ${due > 0.009 ? 'text-[#C62828]' : 'text-[#1B6B3A]'}">
              ${due > 0.009 ? `Due: ₹${escapeHtml(formatNumberIn(due, false))}` : 'Paid'}
            </div>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-1 border-t border-gray-100">
          <button type="button" class="btn-hist-edit px-2.5 py-1 bg-[#FDF2F4] text-[#8B1527] rounded font-bold">Edit</button>
          <button type="button" class="btn-hist-del px-2.5 py-1 text-[#C62828] hover:bg-red-50 rounded font-bold">Delete</button>
        </div>
      `;
      card.querySelector('.btn-hist-edit').addEventListener('click', () => loadMemoIntoEditor(m));
      card.querySelector('.btn-hist-del').addEventListener('click', () => {
        showConfirmDialog({
          title: 'Delete Cash Memo?',
          message: `Delete Memo #${m.memoNumber}? Linked customer dues will be recalculated.`,
          okLabel: 'Delete',
          onConfirm: async () => {
            await DB.deleteMemo(m.id);
            renderHistoryDrawer();
            updateLedgerTabCounts();
            if (state.currentMemoId === m.id) resetBlankMemo();
            showToast(`Deleted Memo #${m.memoNumber}`, 'info');
          }
        });
      });
      container.appendChild(card);
    });
  }

  // =========================================================================
  // Settings & Backup Modals
  // =========================================================================
  function openSettingsModal() {
    const p = DB.getBusinessProfile();
    $('#cfgShopNameHindi').value = p.shopNameHindi || '';
    $('#cfgShopNameEnglish').value = p.shopNameEnglish || '';
    $('#cfgTagline').value = p.tagline || '';
    $('#cfgPhone').value = p.phoneNumber || '';
    $('#cfgGstin').value = Domain.cleanGstin(p.gstin);
    $('#cfgAddress1').value = p.addressLine1 || '';
    $('#cfgAddress2').value = p.addressLine2 || '';
    $('#cfgUpiVpa').value = p.upiVpa || '';
    $('#cfgSignerName').value = p.authorizedSignatory || '';
    $('#cfgNextMemoNum').value = p.nextMemoNumber || 1001;
    $('#cfgEnableTax').checked = Boolean(p.enableTax);
    $('#cfgTaxRate').value = p.taxPercentage || 0;
    $('#cfgTerms').value = p.termsAndFooter || '';
    openModal('settingsModal');
  }

  async function saveSettingsFromModal() {
    const p = DB.getBusinessProfile();
    const gstin = Domain.cleanGstin($('#cfgGstin').value);
    if (gstin && !Domain.isValidGstin(gstin)) {
      showToast('GSTIN must be blank or 15 alphanumeric characters', 'error');
      return;
    }

    const updated = await DB.saveBusinessProfile({
      ...p,
      shopNameHindi: $('#cfgShopNameHindi').value.trim(),
      shopNameEnglish: $('#cfgShopNameEnglish').value.trim(),
      tagline: $('#cfgTagline').value.trim(),
      phoneNumber: $('#cfgPhone').value.trim(),
      gstin,
      addressLine1: $('#cfgAddress1').value.trim(),
      addressLine2: $('#cfgAddress2').value.trim(),
      upiVpa: $('#cfgUpiVpa').value.trim(),
      authorizedSignatory: $('#cfgSignerName').value.trim(),
      nextMemoNumber: parseInt($('#cfgNextMemoNum').value, 10) || p.nextMemoNumber || 1001,
      enableTax: Boolean($('#cfgEnableTax').checked),
      taxPercentage: parseFloat($('#cfgTaxRate').value) || 0,
      termsAndFooter: $('#cfgTerms').value.trim()
    });

    closeModal('settingsModal');
    updateNavbarShopInfo();
    if (!state.currentMemoId) {
      state.memoNumber = String(updated.nextMemoNumber || state.memoNumber);
      syncInputsFromState();
    }
    recalculateTotalsAndRender();
    showToast('Settings saved', 'success');
  }

  // =========================================================================
  // Slip Preview (Classic & Modern - NO hardcoded dummy fallbacks)
  // =========================================================================
  function renderSlipPreview(calcInput = null) {
    const container = $('#slipPreviewContainer');
    if (!container) return;
    const calc = calcInput || getCalculation();
    const profile = DB.getBusinessProfile();
    const memoNum = $('#editorMemoNumber')?.value || state.memoNumber || '';
    const dateVal = $('#editorDate')?.value || state.date || '';
    const custName = $('#editorCustomerName')?.value || state.customerName || '';
    const custMobile = $('#editorCustomerMobile')?.value || state.customerMobile || '';
    const custAddress = $('#editorCustomerAddress')?.value || state.customerAddress || '';
    const cleanGstin = Domain.cleanGstin(profile.gstin);

    const addressJoined = [profile.addressLine1, profile.addressLine2].filter(Boolean).join(', ');
    const validItems = state.items.filter(it =>
      String(it.description || '').trim() !== '' || (Number(it.rate) || 0) > 0
    );

    const minRows = 10;
    const rowsHtml = [];
    for (let i = 0; i < Math.max(validItems.length, minRows); i++) {
      const it = validItems[i];
      if (it) {
        const qVal = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const qtyStr = Number.isInteger(qVal) ? String(qVal) : Domain.round2(qVal);
        rowsHtml.push(`
          <tr>
            <td class="text-center w-8">${i + 1}</td>
            <td class="font-medium">${escapeHtml(it.description)}</td>
            <td class="text-center font-mono">${escapeHtml(qtyStr)}</td>
            <td class="text-right font-mono">${escapeHtml(formatNumberIn(it.rate))}</td>
            <td class="text-right font-mono font-semibold">${escapeHtml(formatNumberIn(it.amount))}</td>
          </tr>
        `);
      } else {
        rowsHtml.push(`
          <tr>
            <td class="text-center text-transparent">.</td><td></td><td></td><td></td><td></td>
          </tr>
        `);
      }
    }

    const wordsTarget = calc.totalPayable > 0 ? calc.totalPayable : calc.grandTotal;
    const wordsText = window.NumberToWordsConverter
      ? window.NumberToWordsConverter.convertToIndianRupees(wordsTarget)
      : 'Zero Rupees Only';

    const validUpi = Domain.isValidUpiVpa(profile.upiVpa);
    const qrAmount = Domain.resolveBillQrAmount(calc.effectivePaid, calc.totalPayable, calc.balanceDue);
    const isModern = state.slipTheme === 'modern';

    const statusBadge = calc.balanceDue > 0.009
      ? `<span class="inline-block px-2 py-0.5 text-[10px] font-bold rounded border border-[#C62828]/40 bg-[#FFF1F2] text-[#C62828]">Balance Due: ${escapeHtml(formatInr(calc.balanceDue))}</span>`
      : `<span class="inline-block px-2 py-0.5 text-[10px] font-bold rounded border border-[#1B6B3A]/40 bg-[#E6F4EA] text-[#1B6B3A]">PAID</span>`;

    const qrBlockHtml = validUpi
      ? `<div class="text-center">
           <div id="slipQrBox" class="upi-qr-container inline-block p-1 bg-white border border-gray-300 rounded"></div>
           <div class="text-[9px] text-gray-600 font-mono mt-0.5">Scan & Pay (UPI)</div>
         </div>`
      : '';

    container.innerHTML = `
      <div class="cashmemo-slip ${isModern ? 'border border-gray-300 p-4' : ''}">
        <div class="${isModern ? '' : 'cashmemo-slip-outer-border'}">
          <div class="${isModern ? '' : 'cashmemo-slip-inner-border'} space-y-2.5 text-xs">
            <div class="text-center border-b border-[#8B1527]/30 pb-2">
              <div class="flex justify-between items-center text-[10px] font-bold mb-1">
                <span>${isModern ? 'CASH MEMO' : 'कैश मेमो / CASH MEMO'}</span>
                ${profile.phoneNumber ? `<span>Mo.: ${escapeHtml(profile.phoneNumber)}</span>` : '<span></span>'}
              </div>
              ${profile.shopNameHindi ? `<div class="slip-title-hindi text-xl leading-tight">${escapeHtml(profile.shopNameHindi)}</div>` : ''}
              ${profile.shopNameEnglish ? `<div class="text-sm font-black uppercase tracking-wide">${escapeHtml(profile.shopNameEnglish)}</div>` : ''}
              ${profile.tagline ? `<div class="text-[10px] opacity-90">${escapeHtml(profile.tagline)}</div>` : ''}
              ${addressJoined ? `<div class="text-[10px] font-semibold mt-0.5">${escapeHtml(addressJoined)}</div>` : ''}
              ${cleanGstin ? `<div class="text-[10px] font-mono">GSTIN: ${escapeHtml(cleanGstin)}</div>` : ''}
            </div>

            <div class="flex justify-between items-start gap-2 text-[11px] bg-[#8B1527]/[0.03] p-2 rounded border border-[#8B1527]/20">
              <div class="space-y-0.5 flex-1">
                <div><span class="font-bold">To:</span> ${escapeHtml(custName || '—')}</div>
                ${custMobile ? `<div><span class="font-bold">Mo.:</span> ${escapeHtml(custMobile)}</div>` : ''}
                ${custAddress ? `<div><span class="font-bold">Address:</span> ${escapeHtml(custAddress)}</div>` : ''}
              </div>
              <div class="text-right shrink-0 space-y-0.5 font-mono">
                <div><span class="font-bold">No.:</span> ${escapeHtml(memoNum)}</div>
                <div><span class="font-bold">Date:</span> ${escapeHtml(dateVal)}</div>
              </div>
            </div>

            <table class="slip-table">
              <thead>
                <tr>
                  <th class="w-8">Sr</th>
                  <th class="text-left">Particulars</th>
                  <th class="w-14">Qty</th>
                  <th class="w-20 text-right">Rate</th>
                  <th class="w-24 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml.join('')}
              </tbody>
            </table>

            <div class="grid grid-cols-12 gap-2 pt-1 items-end">
              <div class="col-span-7 space-y-2">
                <div class="slip-words text-[11px] leading-snug">
                  <span class="font-bold not-italic">${isModern ? 'In Words:' : 'शब्दों में:'}</span> ${escapeHtml(wordsText)}
                </div>
                <div>${statusBadge}</div>
                ${qrBlockHtml}
              </div>
              <div class="col-span-5 text-[11px] space-y-1 border border-[#8B1527]/30 rounded p-2 bg-[#8B1527]/[0.02]">
                <div class="flex justify-between"><span>Subtotal:</span><span class="font-mono">${escapeHtml(formatInr(calc.subtotal))}</span></div>
                ${calc.overallDiscountAmount > 0 ? `<div class="flex justify-between"><span>Discount:</span><span class="font-mono">- ${escapeHtml(formatInr(calc.overallDiscountAmount))}</span></div>` : ''}
                ${calc.taxAmount > 0 ? `<div class="flex justify-between"><span>Tax:</span><span class="font-mono">+ ${escapeHtml(formatInr(calc.taxAmount))}</span></div>` : ''}
                <div class="flex justify-between font-bold border-t border-[#8B1527]/30 pt-1"><span>Grand Total:</span><span class="font-mono">${escapeHtml(formatInr(calc.grandTotal))}</span></div>
                ${calc.previousDues > 0 ? `<div class="flex justify-between"><span>Prev Dues:</span><span class="font-mono">${escapeHtml(formatInr(calc.previousDues))}</span></div>` : ''}
                ${calc.previousDues > 0 ? `<div class="flex justify-between font-bold"><span>Total Payable:</span><span class="font-mono">${escapeHtml(formatInr(calc.totalPayable))}</span></div>` : ''}
                <div class="flex justify-between"><span>Paid (${escapeHtml(state.paymentMethod)}):</span><span class="font-mono">${escapeHtml(formatInr(calc.effectivePaid))}</span></div>
                <div class="flex justify-between font-black border-t border-[#8B1527]/30 pt-1">
                  <span>Balance Due:</span><span class="font-mono">${escapeHtml(formatInr(calc.balanceDue))}</span>
                </div>
              </div>
            </div>

            <div class="flex justify-between items-end pt-2 border-t border-[#8B1527]/20 text-[10px]">
              <div class="italic">${escapeHtml(profile.termsAndFooter || '')}</div>
              <div class="digital-signature-badge font-bold">
                ${escapeHtml(profile.authorizedSignatory || profile.shopNameEnglish || profile.shopNameHindi || 'Authorized Signatory')}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    if (validUpi && window.QRCode) {
      const qrBox = document.getElementById('slipQrBox');
      if (qrBox) {
        qrBox.innerHTML = '';
        const upiUri = Domain.buildUpiUri(
          profile.upiVpa,
          profile.shopNameEnglish || profile.shopNameHindi || 'Nursery',
          qrAmount,
          `Memo #${memoNum}`
        );
        if (upiUri) {
          new window.QRCode(qrBox, {
            text: upiUri,
            width: 82,
            height: 82,
            colorDark: '#1F1A1C',
            colorLight: '#FFFFFF',
            correctLevel: window.QRCode.CorrectLevel.M
          });
        }
      }
    }
  }

  // =========================================================================
  // Wire UI Event Listeners
  // =========================================================================
  function bindEvents() {
    // Navbar view navigation
    $('#btnNavReview')?.addEventListener('click', () => switchView('review'));
    $('#btnNavLedger')?.addEventListener('click', () => switchView('ledger', state.ledgerTab));
    $('#tabLedgerCustomers')?.addEventListener('click', () => switchLedgerTab('customers'));
    $('#tabLedgerRates')?.addEventListener('click', () => switchLedgerTab('rates'));

    $('#btnNewMemo')?.addEventListener('click', handleNewMemoClick);
    $('#btnSaveMemo')?.addEventListener('click', () => handleSaveMemo(false));
    $('#btnPrintMemo')?.addEventListener('click', () => handleSaveMemo(true));

    $('#btnOpenHistory')?.addEventListener('click', openHistoryDrawer);
    $('#btnOpenSettings')?.addEventListener('click', openSettingsModal);
    $('#btnOpenBackup')?.addEventListener('click', () => openModal('backupModal'));
    $('#btnOpenShortcuts')?.addEventListener('click', () => openModal('shortcutsModal'));

    // Modal close buttons
    document.querySelectorAll('.btn-close-modal').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const modal = e.target.closest('.modal-backdrop, .drawer-backdrop');
        if (modal) modal.classList.add('hidden');
      });
    });

    // Confirm dialog
    $('#btnConfirmCancel')?.addEventListener('click', closeConfirmDialog);
    $('#btnConfirmOk')?.addEventListener('click', async () => {
      const cb = confirmCallback;
      closeConfirmDialog();
      if (typeof cb === 'function') await cb();
    });

    // Review editor header & customer inputs
    $('#editorMemoNumber')?.addEventListener('input', (e) => {
      state.memoNumber = e.target.value;
      updateEditorHeader();
      renderSlipPreview();
    });
    $('#editorDate')?.addEventListener('input', (e) => {
      state.date = e.target.value;
      renderSlipPreview();
    });

    $('#rateModeToggle')?.addEventListener('change', (e) => {
      applyWholesaleToggle(e.target.checked, true);
    });

    $('#editorCustomerName')?.addEventListener('input', (e) => {
      state.customerName = e.target.value;
      renderCustomerSuggestions();
      recalculateTotalsAndRender();
    });
    $('#editorCustomerName')?.addEventListener('blur', () => {
      setTimeout(hideCustomerSuggestions, 150);
    });

    $('#editorCustomerMobile')?.addEventListener('input', (e) => {
      state.customerMobile = e.target.value;
      if (state.customerMobile.trim().length > 0) {
        hideCustomerSuggestions();
      } else {
        renderCustomerSuggestions();
      }
      recalculateTotalsAndRender();
    });

    $('#editorCustomerAddress')?.addEventListener('input', (e) => {
      state.customerAddress = e.target.value;
      renderSlipPreview();
    });

    // + Add / ✓ Ledger Pill in Review Screen
    $('#btnCustomerLedgerPill')?.addEventListener('click', async () => {
      const cleanName = String(state.customerName || '').trim();
      const cleanMobile = String(state.customerMobile || '').trim();
      const cleanAddr = String(state.customerAddress || '').trim();
      if (!cleanName && !cleanMobile) return;

      const existing = findMatchedLedgerCustomer();
      if (existing) {
        openCustomerProfileModal(existing.id);
        return;
      }

      const added = await DB.addRegularCustomer(cleanName, cleanMobile, cleanAddr);
      updateLedgerTabCounts();
      refreshCustomerLedgerIndicator();
      showToast(`Added "${added ? added.name : cleanName}" to Ledger`, 'success');
    });

    // Add Row
    $('#btnAddRow')?.addEventListener('click', () => addRow(true));

    // Totals & Settlement inputs
    $('#editorDiscount')?.addEventListener('input', (e) => {
      state.discount = e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0);
      recalculateTotalsAndRender();
    });
    $('#editorDiscountType')?.addEventListener('change', (e) => {
      state.discountType = e.target.value === '%' ? '%' : 'amount';
      recalculateTotalsAndRender();
    });
    $('#editorTax')?.addEventListener('input', (e) => {
      state.taxPercentage = e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0);
      recalculateTotalsAndRender();
    });
    $('#editorPreviousDues')?.addEventListener('input', (e) => {
      state.previousDues = e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0);
      recalculateTotalsAndRender();
    });
    $('#editorPaymentMethod')?.addEventListener('change', (e) => {
      state.paymentMethod = e.target.value || 'Cash';
      renderSlipPreview();
    });
    $('#editorPaidAmount')?.addEventListener('input', (e) => {
      const raw = String(e.target.value || '').trim();
      if (raw === '') {
        state.hasCustomPayment = false;
        state.paidAmount = 0;
      } else {
        state.hasCustomPayment = true;
        state.paidAmount = parseFloat(raw) || 0;
      }
      recalculateTotalsAndRender();
    });
    $('#editorDueNote')?.addEventListener('input', (e) => {
      state.dueNote = e.target.value;
    });

    // Theme selector
    $('#themeSelectTraditional')?.addEventListener('click', () => {
      state.slipTheme = 'traditional';
      $('#themeSelectTraditional').className = 'px-2.5 py-1 text-xs font-bold rounded-l-md bg-[#8B1527] text-white transition-colors';
      $('#themeSelectModern').className = 'px-2.5 py-1 text-xs font-semibold rounded-r-md bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors';
      renderSlipPreview();
    });
    $('#themeSelectModern')?.addEventListener('click', () => {
      state.slipTheme = 'modern';
      $('#themeSelectTraditional').className = 'px-2.5 py-1 text-xs font-semibold rounded-l-md bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors';
      $('#themeSelectModern').className = 'px-2.5 py-1 text-xs font-bold rounded-r-md bg-[#8B1527] text-white transition-colors';
      renderSlipPreview();
    });

    // Ledger -> Customers actions
    $('#btnAddCustomerProfile')?.addEventListener('click', () => openCustomerFormModal(null));
    $('#customerSearchInput')?.addEventListener('input', renderCustomerList);
    $('#custFormName')?.addEventListener('input', (e) => {
      $('#btnSaveCustomerForm').disabled = !String(e.target.value || '').trim();
    });
    $('#btnSaveCustomerForm')?.addEventListener('click', submitCustomerForm);

    // Customer Profile modal buttons
    $('#btnCloseCustomerProfile')?.addEventListener('click', () => {
      closeModal('customerProfileModal');
      state.activeProfileCustomerId = null;
    });
    $('#btnProfileSettleDue')?.addEventListener('click', () => {
      if (state.activeProfileCustomerId) openSettleDueModal(state.activeProfileCustomerId);
    });
    $('#btnProfileEditCustomer')?.addEventListener('click', () => {
      const cust = DB.getAllCustomers().find(c => c.id === state.activeProfileCustomerId);
      if (cust) openCustomerFormModal(cust);
    });
    $('#btnProfileNewBill')?.addEventListener('click', () => {
      const cust = DB.getAllCustomers().find(c => c.id === state.activeProfileCustomerId);
      if (cust) createNewBillForCustomer(cust);
    });

    // Settle Due modal
    $('#settleAmountInput')?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      $('#btnConfirmSettle').disabled = !v || v <= 0;
      $('#settleAmountError').classList.add('hidden');
    });
    $('#btnConfirmSettle')?.addEventListener('click', submitSettleDue);

    // Ledger -> Plant Rates Tab, CRUD Dialog, Export CSV/JSON & Paste/Import Review
    $('#ratesSearchInput')?.addEventListener('input', renderRatesList);
    $('#ratesSortSelect')?.addEventListener('change', renderRatesList);
    $('#btnAddNewRateModal')?.addEventListener('click', () => openPlantRateDialog(null));
    $('#btnEmptyRateManual')?.addEventListener('click', () => openPlantRateDialog(null));
    $('#btnEmptyRateImport')?.addEventListener('click', () => $('#ratesImportFileInput')?.click());
    $('#btnEmptyRatePaste')?.addEventListener('click', openRatePasteModal);
    $('#btnPasteAiRates')?.addEventListener('click', openRatePasteModal);

    $('#btnRatesEngineGemini')?.addEventListener('click', async () => {
      await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), scanEngine: 'gemini' });
      renderRateEngineControls();
    });
    $('#btnRatesEngineOther')?.addEventListener('click', async () => {
      await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), scanEngine: 'other_ai' });
      renderRateEngineControls();
    });
    document.querySelectorAll('.rate-style-chip').forEach(btn => {
      btn.addEventListener('click', async () => {
        await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), rateNameStyle: btn.dataset.style });
        renderRateEngineControls();
      });
    });

    $('#btnRatesScanList')?.addEventListener('click', (e) => {
      e.stopPropagation();
      $('#ratesOverflowDropdown')?.classList.add('hidden');
      $('#ratesScanMenu')?.classList.toggle('hidden');
    });
    $('#btnEmptyRateScan')?.addEventListener('click', () => {
      const inp = $('#ratesScanFileInput');
      if (inp) { inp.removeAttribute('capture'); inp.click(); }
    });
    $('#btnRatesScanCamera')?.addEventListener('click', () => {
      $('#ratesScanMenu')?.classList.add('hidden');
      const inp = $('#ratesScanFileInput');
      if (inp) { inp.setAttribute('capture', 'environment'); inp.click(); }
    });
    $('#btnRatesScanGallery')?.addEventListener('click', () => {
      $('#ratesScanMenu')?.classList.add('hidden');
      const inp = $('#ratesScanFileInput');
      if (inp) { inp.removeAttribute('capture'); inp.click(); }
    });
    $('#ratesScanFileInput')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      showToast('OCR image scanning will connect in Phase 6 — use Paste AI text or Import CSV/JSON meanwhile', 'info');
    });

    $('#btnRatesOverflowMenu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      $('#ratesScanMenu')?.classList.add('hidden');
      $('#ratesOverflowDropdown')?.classList.toggle('hidden');
    });
    $('#btnImportRatesFile')?.addEventListener('click', () => {
      $('#ratesOverflowDropdown')?.classList.add('hidden');
      $('#ratesImportFileInput')?.click();
    });
    $('#btnExportRatesCsv')?.addEventListener('click', () => {
      $('#ratesOverflowDropdown')?.classList.add('hidden');
      const csv = window.CashmemoAiParser.exportPlantRatesCsv(DB.getAllRates());
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `plant_rates_${getTodayFormatted().replace(/\//g, '-')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported Plant Rates CSV', 'success');
    });
    $('#btnExportRatesJson')?.addEventListener('click', () => {
      $('#ratesOverflowDropdown')?.classList.add('hidden');
      const json = JSON.stringify(DB.getAllRates(), null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `plant_rates_${getTodayFormatted().replace(/\//g, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported Plant Rates JSON', 'success');
    });
    $('#ratesImportFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = window.CashmemoAiParser.parseRateList(text);
        openRateImportReviewModal(parsed);
      } catch (err) {
        showToast(`Failed reading rate file: ${err.message}`, 'error');
      }
    });

    // Plant Rate Dialog
    $('#rateFormName')?.addEventListener('input', updatePlantRateDialogValidation);
    $('#rateFormRetail')?.addEventListener('input', updatePlantRateDialogValidation);
    $('#rateFormWholesale')?.addEventListener('input', updatePlantRateDialogValidation);
    $('#btnSavePlantRate')?.addEventListener('click', submitPlantRateDialog);
    $('#btnDeletePlantRate')?.addEventListener('click', () => {
      const id = state.editingRateId;
      if (!id) return;
      const rate = DB.getAllRates().find(r => String(r.id) === String(id));
      showConfirmDialog({
        title: 'Delete Plant Rate?',
        message: `Remove "${rate ? rate.name : 'this plant'}" from Plant Rates?`,
        okLabel: 'Delete',
        onConfirm: async () => {
          await DB.deleteRate(id);
          closeModal('plantRateDialogModal');
          state.editingRateId = null;
          renderRatesList();
          showToast('Deleted plant rate', 'info');
        }
      });
    });

    // Paste AI modal & Review modal
    $('#btnCopyRatePrompt')?.addEventListener('click', async () => {
      const text = $('#ratePromptPreviewText')?.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        showToast('Copied AI rate-list prompt', 'success');
      } catch (_e) {
        showToast('Expand Preview prompt to copy manually', 'info');
      }
    });
    $('#btnParseRatePaste')?.addEventListener('click', () => {
      const raw = $('#ratePasteTextarea')?.value || '';
      const parsed = window.CashmemoAiParser.parseRateList(raw);
      if (parsed.length === 0) {
        showToast('Could not detect any plant rates in pasted text', 'error');
        return;
      }
      closeModal('ratePasteAiModal');
      openRateImportReviewModal(parsed);
    });

    document.querySelectorAll('input[name="rateImportPolicy"]').forEach(radio => {
      radio.addEventListener('change', (e) => {
        state.rateReviewPolicy = e.target.value;
        updateRateImportReviewSummary();
      });
    });
    $('#btnRateReviewSelectAll')?.addEventListener('click', () => {
      state.rateReviewItems.forEach(it => { it.selected = true; });
      renderRateImportReviewList();
    });
    $('#btnRateReviewSelectNone')?.addEventListener('click', () => {
      state.rateReviewItems.forEach(it => { it.selected = false; });
      renderRateImportReviewList();
    });
    $('#btnRateReviewSwapWR')?.addEventListener('click', () => {
      state.rateReviewItems.forEach(it => {
        const tmp = it.retailPrice;
        it.retailPrice = it.wholesalePrice;
        it.wholesalePrice = tmp;
      });
      renderRateImportReviewList();
    });
    $('#btnConfirmRateImport')?.addEventListener('click', confirmRateImportReview);

    // History drawer filters
    $('#historySearchInput')?.addEventListener('input', renderHistoryDrawer);
    $('#historyFilterSelect')?.addEventListener('change', renderHistoryDrawer);

    // Settings modal & Recalculate All Customers
    $('#btnSaveSettings')?.addEventListener('click', saveSettingsFromModal);
    $('#btnRecalculateAllCustomers')?.addEventListener('click', () => {
      showConfirmDialog({
        title: 'Recalculate All Customers?',
        message: 'Recompute Total Purchased, Total Paid, Outstanding Balance, and Notes for every customer in the Ledger from saved bills?',
        okLabel: 'Recalculate',
        okClass: 'bg-[#8B1527] text-white',
        onConfirm: async () => {
          const updated = await DB.recalculateAllCustomers();
          updateLedgerTabCounts();
          renderCustomerList();
          refreshCustomerLedgerIndicator();
          showToast(`Recalculated ${updated.length} customers from bills`, 'success');
        }
      });
    });

    // Backup modal
    $('#btnDownloadBackup')?.addEventListener('click', () => {
      const jsonStr = DB.exportFullBackup();
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cashmemo_backup_${getTodayFormatted().replace(/\//g, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Backup JSON downloaded', 'success');
    });

    $('#backupFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const res = await DB.importFullBackup(text, 'merge');
        if (res && res.success) {
          closeModal('backupModal');
          updateNavbarShopInfo();
          updateLedgerTabCounts();
          renderCustomerList();
          renderRatesList();
          showToast('Backup merged successfully', 'success');
        } else {
          showToast(res?.error || 'Restore failed', 'error');
        }
      } catch (err) {
        showToast(`Invalid backup file: ${err.message}`, 'error');
      } finally {
        e.target.value = '';
      }
    });

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#rateSuggest_' + state.activeRateDropdownRowIndex) &&
          !e.target.classList.contains('item-desc-input')) {
        hideAllRateSuggestions();
      }
      if (!e.target.closest('#customerSuggestions') && e.target.id !== 'editorCustomerName') {
        hideCustomerSuggestions();
      }
      if (!e.target.closest('#ratesScanMenu') && !e.target.closest('#btnRatesScanList')) {
        $('#ratesScanMenu')?.classList.add('hidden');
      }
      if (!e.target.closest('#ratesOverflowDropdown') && !e.target.closest('#btnRatesOverflowMenu')) {
        $('#ratesOverflowDropdown')?.classList.add('hidden');
      }
    });

    // Keyboard shortcuts
    if (window.KeyboardShortcuts) {
      window.KeyboardShortcuts.init({
        onEscape: () => {
          hideAllRateSuggestions();
          hideCustomerSuggestions();
          closeTopModal();
        },
        onSaveAndPrint: () => handleSaveMemo(true),
        onSaveOnly: () => handleSaveMemo(false),
        onNewRow: () => {
          if (state.currentView === 'review') addRow(true);
        },
        onToggleHistory: () => openHistoryDrawer(),
        onToggleCustomers: () => switchView('ledger', 'customers'),
        onToggleRates: () => switchView('ledger', 'rates')
      });
    }
  }

  // =========================================================================
  // Boot
  // =========================================================================
  async function bootstrap() {
    DB.onConnectionStatusChange(updateConnectionChip);
    bindEvents();
    resetBlankMemo();
    const conn = await DB.initDatabase();
    updateConnectionChip(conn);
    updateNavbarShopInfo();
    updateLedgerTabCounts();
    if (!state.currentMemoId && !hasUnsavedDraftContent()) {
      resetBlankMemo();
    } else {
      recalculateTotalsAndRender();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
