/**
 * Cashmemo Web - Application Controller (Phase 1: Customers, Ledger & Core Flow)
 * Uses CashmemoDomain (js/domain.js) and CashmemoDB (js/db.js).
 * Zero hardcoded sample defaults (no "Walk-in Customer", "Sasaram", UPI VPA, or "NaN" GSTIN).
 */
(function () {
  'use strict';

  const Domain = window.CashmemoDomain;
  const RollForward = window.CashmemoRollForward;
  const LedgerMod = window.CashmemoLedger;
  const PhotoCodec = window.CashmemoPhoto;
  const CustomerUtils = window.CashmemoCustomerUtils;
  const DB = window.CashmemoDB;
  const EditorLogic = window.CashmemoEditorLogic;
  const ReorderLogic = window.CashmemoReorderLogic;
  const LedgerLogic = window.CashmemoLedgerLogic;
  const HistoryLogic = window.CashmemoHistoryLogic;
  const NotesLogic = window.CashmemoNotesLogic;
  const SyncController = window.CashmemoSyncController;
  const SyncModels = window.CashmemoSyncModels;
  const SyncUiHelpers = window.CashmemoSyncUiHelpers;
  const DraftStore = window.CashmemoDraftStore;
  const Appearance = window.CashmemoAppearance;
  const PanelsLogic = window.CashmemoPanelsLogic;

  // =========================================================================
  // Application State
  // =========================================================================
  const state = {
    currentView: 'review',       // 'review' | 'ledger' | 'scan' | 'history' | 'notes' | 'settings'
    ledgerTab: 'customers',      // 'customers' | 'rates'
    customerFilterMode: 'ALL',   // 'ALL' | 'DUE'
    profilePaymentsExpanded: false,
    billPayDialog: null,
    pendingCustomerPhoto: null,
    isProcessingProfilePhoto: false,
    isSavingProfilePhoto: false,
    openCustomerOverflowId: null,
    historyTab: 'sales',         // 'sales' | 'orders'
    notesTab: 'notes',           // 'notes' | 'todos'
    todoFilter: 'ALL',           // 'ALL' | 'PENDING' | 'OVERDUE' | 'DONE'
    noteEditorDraft: null,
    noteEditorBaseline: null,
    todoEditorDraft: null,
    currentMemoId: null,
    createdAt: null,
    memoType: 'CASH',            // 'CASH' | 'ORDER'
    orderStatus: 'PENDING',      // 'PENDING' | 'DELIVERED' | 'CANCELLED'
    linkedMemoId: '',
    deliveringOrderId: null,
    isWholesale: false,
    userOverrodeTier: false,
    memoNumber: '1001',
    date: getTodayFormatted(),
    dueDate: '',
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
    notes: '',
    slipTheme: 'traditional',    // 'traditional' | 'modern'
    editingCustomerId: null,
    activeProfileCustomerId: null,
    activeRateDropdownRowIndex: -1,
    activeItemIndex: 0,
    activeItemId: null,
    isReorderMode: false,
    lastAutoAppliedTierKey: '',
    editingRateId: null,
    ratesSort: 'az',             // 'az' | 'recent' | 'price_asc' | 'price_desc'
    ratesSelectedCategory: 'ALL',
    rateReviewItems: [],
    rateReviewPolicy: 'ADD_NEW_AND_UPDATE_EXISTING',
    rateReviewSource: 'file',    // 'file' | 'scan' | 'paste'
    rateReviewImageUrl: '',
    rateReviewShowPhoto: false,
    historyFilter: 'ALL',
    orderFilter: 'ALL',
    historySelectedDate: '',
    expandedHistoryDates: {},
    scanImagePreviewUrl: '',
    aiReviewDraft: null,
    settingsBaseline: null,
    settingsDraft: null,
    pendingSettingsExitAction: null,
    pendingReplaceBackupJson: '',
    syncUiState: SyncUiHelpers ? SyncUiHelpers.createDefaultCentralSyncUiState() : { syncEnabled: false },
    numberTouchedByUser: false,
    remoteEditorBanner: null,
    pendingResolveConflictId: null,
    pendingTakenResult: null,
    pendingTakenPayload: null,
    pendingTakenDeliveringId: null,
    pendingTakenAndPrint: false,
    pendingOfflineShareAction: null,
    isRestoringDrafts: false,
    editorDraftRestored: false,
    settingsDraftRestored: false,
    customerFormBaseline: null,
    plantRateFormBaseline: null,
    todoEditorBaseline: null,
    fontFilterKey: 'ALL',
    customersPanelExpanded: false,
    ratesPanelExpanded: false,
    historyFiltersExpanded: false
  };

  let confirmCallback = null;
  let confirmCancelCallback = null;
  let discardConfirmHandlers = null;
  let profileSnackbarTimer = null;
  let undoPaymentInFlight = false;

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
    if (EditorLogic) return EditorLogic.createEmptyItem(1);
    return {
      id: Domain.newItemId(0),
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
  function showConfirmDialog({ title, message, okLabel = 'Confirm', okClass = 'bg-[#C62828] text-white', onConfirm, onCancel = null }) {
    const modal = $('#confirmDialogModal');
    if (!modal) return;
    $('#confirmDialogTitle').textContent = title || 'Confirm';
    $('#confirmDialogMessage').textContent = message || '';
    const okBtn = $('#btnConfirmOk');
    okBtn.textContent = okLabel;
    okBtn.className = `px-4 py-2 rounded-lg text-xs font-bold ${okClass}`;
    confirmCallback = onConfirm;
    confirmCancelCallback = typeof onCancel === 'function' ? onCancel : null;
    modal.classList.remove('hidden');
  }

  function closeConfirmDialog(runCancel = true) {
    const modal = $('#confirmDialogModal');
    if (modal) modal.classList.add('hidden');
    const cancelCb = confirmCancelCallback;
    confirmCallback = null;
    confirmCancelCallback = null;
    if (runCancel && typeof cancelCb === 'function') {
      cancelCb();
    }
  }

  function showDiscardChangesDialog({ onDiscard, onKeep } = {}) {
    const modal = $('#discardChangesModal');
    if (!modal) {
      if (typeof onDiscard === 'function') onDiscard();
      return;
    }
    discardConfirmHandlers = { onDiscard, onKeep };
    modal.classList.remove('hidden');
  }

  function closeDiscardChangesDialog(confirmed = false) {
    const modal = $('#discardChangesModal');
    if (modal) modal.classList.add('hidden');
    const handlers = discardConfirmHandlers;
    discardConfirmHandlers = null;
    if (confirmed && typeof handlers?.onDiscard === 'function') {
      handlers.onDiscard();
    } else if (!confirmed && typeof handlers?.onKeep === 'function') {
      handlers.onKeep();
    }
  }

  function getDefaultEditorTaxBaseline() {
    const profile = DB.getBusinessProfile();
    return (profile?.enableTax && Number(profile?.taxPercentage || profile?.defaultTaxPercentage) > 0)
      ? Number(profile.taxPercentage || profile.defaultTaxPercentage)
      : 0;
  }

  function renderEditorDraftRestoredChip() {
    const chip = $('#editorDraftRestoredChip');
    if (!chip) return;
    const show = Boolean(
      state.editorDraftRestored &&
      DraftStore &&
      DraftStore.hasEditorUserContent(state, getDefaultEditorTaxBaseline())
    );
    chip.classList.toggle('hidden', !show);
  }

  function renderSettingsDraftRestoredChip() {
    const chip = $('#settingsDraftRestoredChip');
    if (!chip) return;
    const show = Boolean(state.settingsDraftRestored && isSettingsDirty());
    chip.classList.toggle('hidden', !show);
  }

  function scheduleSaveNavDraft() {
    if (!DraftStore || state.isRestoringDrafts) return;
    DraftStore.scheduleSave(DraftStore.KEYS.NAVIGATION, {
      activeView: state.currentView || 'review',
      historyTab: state.historyTab || 'sales',
      ledgerTab: state.ledgerTab || 'customers',
      notesTab: state.notesTab || 'notes',
      selectedCustomerId: state.activeProfileCustomerId || null
    });
  }

  function buildEditorDraftPayload() {
    return {
      currentMemoId: state.currentMemoId || null,
      createdAt: state.createdAt || null,
      memoType: state.memoType || 'CASH',
      orderStatus: state.orderStatus || 'PENDING',
      linkedMemoId: String(state.linkedMemoId || ''),
      deliveringOrderId: state.deliveringOrderId || null,
      memoNumber: String($('#editorMemoNumber')?.value ?? state.memoNumber ?? ''),
      numberTouchedByUser: Boolean(state.numberTouchedByUser),
      date: String($('#editorDate')?.value ?? state.date ?? getTodayFormatted()),
      dueDate: String(state.dueDate || ''),
      isWholesale: Boolean(state.isWholesale),
      userOverrodeTier: Boolean(state.userOverrodeTier),
      lastAutoAppliedTierKey: String(state.lastAutoAppliedTierKey || ''),
      activeItemIndex: Number(state.activeItemIndex) || 0,
      customerName: String($('#editorCustomerName')?.value ?? state.customerName ?? ''),
      customerMobile: String($('#editorCustomerMobile')?.value ?? state.customerMobile ?? ''),
      customerAddress: String($('#editorCustomerAddress')?.value ?? state.customerAddress ?? ''),
      items: (state.items || []).map(it => ({ ...it })),
      discount: Number(state.discount) || 0,
      discountType: state.discountType === '%' ? '%' : 'amount',
      taxPercentage: Number(state.taxPercentage) || 0,
      previousDues: Number(state.previousDues) || 0,
      paymentMethod: String(state.paymentMethod || 'Cash'),
      hasCustomPayment: Boolean(state.hasCustomPayment),
      paidAmount: Number(state.paidAmount) || 0,
      dueNote: String(state.dueNote ?? ''),
      notes: String(state.notes || '')
    };
  }

  function scheduleSaveEditorDraft() {
    if (!DraftStore || state.isRestoringDrafts) return;
    const snap = buildEditorDraftPayload();
    if (!DraftStore.hasEditorUserContent(snap, getDefaultEditorTaxBaseline())) {
      DraftStore.clear(DraftStore.KEYS.EDITOR);
      state.editorDraftRestored = false;
      renderEditorDraftRestoredChip();
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.EDITOR, snap);
    renderEditorDraftRestoredChip();
  }

  function getCustomerFormCurrentValues() {
    return {
      editingCustomerId: state.editingCustomerId || null,
      name: String($('#custFormName')?.value || ''),
      phone: String($('#custFormPhone')?.value || ''),
      address: String($('#custFormAddress')?.value || '')
    };
  }

  function scheduleSaveCustomerFormDraft() {
    if (!DraftStore || state.isRestoringDrafts || $('#customerFormModal')?.classList.contains('hidden')) return;
    const cur = getCustomerFormCurrentValues();
    if (!cur.name.trim() && !cur.phone.trim() && !cur.address.trim() && !cur.editingCustomerId) {
      DraftStore.clear(DraftStore.KEYS.CUSTOMER_FORM);
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.CUSTOMER_FORM, cur);
  }

  function isCustomerFormDirty() {
    const b = state.customerFormBaseline;
    if (!b) return false;
    return JSON.stringify(getCustomerFormCurrentValues()) !== JSON.stringify(b);
  }

  function getPlantRateFormCurrentValues() {
    return {
      editingRateId: state.editingRateId || null,
      name: String($('#rateFormName')?.value || ''),
      category: String($('#rateFormCategory')?.value || ''),
      retailPrice: String($('#rateFormRetail')?.value || ''),
      wholesalePrice: String($('#rateFormWholesale')?.value || '')
    };
  }

  function scheduleSavePlantRateFormDraft() {
    if (!DraftStore || state.isRestoringDrafts || $('#plantRateDialogModal')?.classList.contains('hidden')) return;
    const cur = getPlantRateFormCurrentValues();
    if (!cur.name.trim() && !cur.category.trim() && !cur.retailPrice.trim() && !cur.wholesalePrice.trim() && !cur.editingRateId) {
      DraftStore.clear(DraftStore.KEYS.PLANT_RATE_FORM);
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.PLANT_RATE_FORM, cur);
  }

  function isPlantRateFormDirty() {
    const b = state.plantRateFormBaseline;
    if (!b) return false;
    return JSON.stringify(getPlantRateFormCurrentValues()) !== JSON.stringify(b);
  }

  function getPendingPhotoDraftKey() {
    return DraftStore && DraftStore.KEYS && DraftStore.KEYS.CUSTOMER_PHOTO_PENDING
      ? DraftStore.KEYS.CUSTOMER_PHOTO_PENDING
      : 'customer_photo_pending';
  }

  function getBillPaymentDraftKey() {
    return DraftStore && DraftStore.KEYS && DraftStore.KEYS.BILL_PAYMENT_CONFIRM
      ? DraftStore.KEYS.BILL_PAYMENT_CONFIRM
      : 'bill_payment_confirm';
  }

  function savePendingPhotoDraftNow() {
    if (!DraftStore || state.isRestoringDrafts) return;
    const key = getPendingPhotoDraftKey();
    const p = state.pendingCustomerPhoto;
    if (!p || !String(p.customerId || '').trim() || (!String(p.base64 || '').trim() && !p.showRemoveConfirm)) {
      DraftStore.clear(key);
      return;
    }
    DraftStore.saveNow(key, {
      customerId: String(p.customerId),
      previewBase64: String(p.base64 || ''),
      showRemoveConfirm: Boolean(p.showRemoveConfirm)
    });
  }

  function clearPendingPhotoDraft() {
    state.pendingCustomerPhoto = null;
    if (DraftStore) DraftStore.clear(getPendingPhotoDraftKey());
  }

  function scheduleSaveBillPaymentDraft() {
    if (!DraftStore || state.isRestoringDrafts || !state.billPayDialog || $('#billPaymentModal')?.classList.contains('hidden')) return;
    const d = state.billPayDialog;
    if (!String(d.customerId || '').trim() || !String(d.billId || '').trim() || !String(d.pendingPaymentId || '').trim()) return;
    DraftStore.scheduleSave(getBillPaymentDraftKey(), {
      customerId: String(d.customerId),
      billId: String(d.billId),
      billNumber: String(d.billNumber || ''),
      amountText: String(d.amountText || ''),
      pendingPaymentId: String(d.pendingPaymentId)
    });
  }

  function clearBillPaymentDraft() {
    if (DraftStore) DraftStore.clear(getBillPaymentDraftKey());
  }

  function dismissProfileSnackbar() {
    if (profileSnackbarTimer) {
      clearTimeout(profileSnackbarTimer);
      profileSnackbarTimer = null;
    }
    const host = $('#profileSnackbarHost');
    if (host) {
      host.innerHTML = '';
      host.classList.add('hidden');
    }
  }

  function showProfileSnackbar(message, actionLabel = null, onAction = null, durationMs = null) {
    dismissProfileSnackbar();
    const host = $('#profileSnackbarHost');
    if (!host) {
      showToast(message, 'info');
      return;
    }
    const hasAction = Boolean(actionLabel && typeof onAction === 'function');
    const ttl = durationMs !== null && durationMs !== undefined
      ? durationMs
      : (hasAction ? 10000 : 4000);
    host.innerHTML = `
      <div class="profile-snackbar">
        <span class="min-w-0 flex-1 break-words">${escapeHtml(message)}</span>
        ${hasAction ? `<button type="button" id="btnProfileSnackbarAction" class="profile-snackbar-action shrink-0">${escapeHtml(actionLabel)}</button>` : ''}
      </div>
    `;
    host.classList.remove('hidden');
    if (hasAction) {
      $('#btnProfileSnackbarAction')?.addEventListener('click', () => {
        dismissProfileSnackbar();
        onAction();
      });
    }
    profileSnackbarTimer = setTimeout(() => {
      dismissProfileSnackbar();
    }, ttl);
  }

  function closeCustomerProfileAndClearDrafts() {
    clearBillPaymentDraft();
    clearPendingPhotoDraft();
    dismissProfileSnackbar();
    state.billPayDialog = null;
    state.isProcessingProfilePhoto = false;
    state.isSavingProfilePhoto = false;
    $('#profileAvatarSpinner')?.classList.add('hidden');
    closeModal('billPaymentModal');
    closeModal('customerPhotoPreviewModal');
    closeModal('customerPhotoSheetModal');
    closeModal('customerProfileModal');
    state.activeProfileCustomerId = null;
    scheduleSaveNavDraft();
  }

  function scheduleSaveNoteFormDraft() {
    if (!DraftStore || state.isRestoringDrafts || !state.noteEditorDraft || $('#noteEditorModal')?.classList.contains('hidden')) return;
    const d = state.noteEditorDraft;
    if (!String(d.title || '').trim() && !String(d.body || '').trim() && !String(d.customerName || '').trim() && !d.id) {
      DraftStore.clear(DraftStore.KEYS.NOTE_FORM);
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.NOTE_FORM, { ...d });
  }

  function scheduleSaveTodoFormDraft() {
    if (!DraftStore || state.isRestoringDrafts || !state.todoEditorDraft || $('#todoEditorModal')?.classList.contains('hidden')) return;
    const d = state.todoEditorDraft;
    if (!String(d.title || '').trim() && !String(d.dueDate || '').trim() && !String(d.customerName || '').trim() && !d.id) {
      DraftStore.clear(DraftStore.KEYS.TODO_FORM);
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.TODO_FORM, { ...d });
  }

  function isTodoEditorDirty() {
    const d = state.todoEditorDraft;
    const b = state.todoEditorBaseline;
    if (!d || !b) return false;
    return d.title !== b.title || d.dueDate !== b.dueDate || d.priority !== b.priority || d.customerName !== b.customerName;
  }

  function scheduleSaveScannerDialogDraft() {
    if (!DraftStore || state.isRestoringDrafts) return;
    const isAiPasteOpen = !$('#aiPasteMemoModal')?.classList.contains('hidden');
    const isAiReviewOpen = !$('#aiScanReviewModal')?.classList.contains('hidden');
    const aiPasteText = String($('#memoPasteTextarea')?.value || '');
    const pendingAiReview = isAiReviewOpen ? state.aiReviewDraft : null;
    if (!isAiPasteOpen && !pendingAiReview && !aiPasteText.trim()) {
      DraftStore.clear(DraftStore.KEYS.SCANNER_DIALOG);
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.SCANNER_DIALOG, {
      isAiPasteOpen,
      aiPasteText,
      pendingAiReview
    });
  }

  function scheduleSaveRateImportDialogDraft() {
    if (!DraftStore || state.isRestoringDrafts) return;
    const isPasteOpen = !$('#ratePasteAiModal')?.classList.contains('hidden');
    const isReviewOpen = !$('#rateImportReviewModal')?.classList.contains('hidden');
    const pasteText = String($('#ratePasteTextarea')?.value || '');
    const pendingRows = isReviewOpen && Array.isArray(state.rateReviewItems) ? state.rateReviewItems : null;
    if (!isPasteOpen && !pendingRows && !pasteText.trim()) {
      DraftStore.clear(DraftStore.KEYS.RATE_IMPORT_DIALOG);
      return;
    }
    DraftStore.scheduleSave(DraftStore.KEYS.RATE_IMPORT_DIALOG, {
      isPasteOpen,
      pasteText,
      pendingRows,
      policy: state.rateReviewPolicy,
      source: state.rateReviewSource
    });
  }

  function attemptCloseModalWithDraftGuard(modalId) {
    if (!modalId) return false;
    const clearAndClose = (key, resetFn) => {
      if (DraftStore && key) DraftStore.clear(key);
      if (typeof resetFn === 'function') resetFn();
      closeModal(modalId);
    };
    const guardDirty = (dirty, key, resetFn) => {
      if (dirty) {
        showDiscardChangesDialog({ onDiscard: () => clearAndClose(key, resetFn) });
        return true;
      }
      clearAndClose(key, resetFn);
      return true;
    };

    if (modalId === 'noteEditorModal') {
      closeNoteEditorWithGuard();
      return true;
    }
    if (modalId === 'customerFormModal') {
      return guardDirty(isCustomerFormDirty(), DraftStore?.KEYS.CUSTOMER_FORM, () => { state.customerFormBaseline = null; });
    }
    if (modalId === 'plantRateDialogModal') {
      return guardDirty(isPlantRateFormDirty(), DraftStore?.KEYS.PLANT_RATE_FORM, () => { state.plantRateFormBaseline = null; });
    }
    if (modalId === 'billPaymentModal') {
      if (state.billPayDialog?.isSubmitting) return false;
      closeModal('billPaymentModal');
      state.billPayDialog = null;
      clearBillPaymentDraft();
      return true;
    }
    if (modalId === 'customerPhotoPreviewModal') {
      if (state.isSavingProfilePhoto) return false;
      closeModal('customerPhotoPreviewModal');
      clearPendingPhotoDraft();
      return true;
    }
    if (modalId === 'customerPhotoSheetModal') {
      closeModal('customerPhotoSheetModal');
      return true;
    }
    if (modalId === 'todoEditorModal') {
      return guardDirty(isTodoEditorDirty(), DraftStore?.KEYS.TODO_FORM, () => {
        state.todoEditorDraft = null;
        state.todoEditorBaseline = null;
      });
    }
    if (modalId === 'aiPasteMemoModal') {
      const dirty = String($('#memoPasteTextarea')?.value || '').trim().length > 0;
      return guardDirty(dirty, DraftStore?.KEYS.SCANNER_DIALOG);
    }
    if (modalId === 'aiScanReviewModal') {
      return guardDirty(Boolean(state.aiReviewDraft), DraftStore?.KEYS.SCANNER_DIALOG, () => { state.aiReviewDraft = null; });
    }
    if (modalId === 'ratePasteAiModal') {
      const dirty = String($('#ratePasteTextarea')?.value || '').trim().length > 0;
      return guardDirty(dirty, DraftStore?.KEYS.RATE_IMPORT_DIALOG);
    }
    if (modalId === 'rateImportReviewModal') {
      return guardDirty(Array.isArray(state.rateReviewItems) && state.rateReviewItems.length > 0, DraftStore?.KEYS.RATE_IMPORT_DIALOG, () => {
        state.rateReviewItems = [];
      });
    }
    if (modalId === 'customerProfileModal') {
      if (state.billPayDialog?.isSubmitting || state.isSavingProfilePhoto) return false;
      closeCustomerProfileAndClearDrafts();
      return true;
    }
    closeModal(modalId);
    return true;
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
    if (!$('#discardChangesModal')?.classList.contains('hidden')) {
      closeDiscardChangesDialog(false);
      return true;
    }
    if (!$('#confirmDialogModal').classList.contains('hidden')) {
      closeConfirmDialog(true);
      return true;
    }
    const noteModal = $('#noteEditorModal');
    if (noteModal && !noteModal.classList.contains('hidden')) {
      closeNoteEditorWithGuard();
      return true;
    }
    const ftModal = $('#firstTimeSyncModal');
    if (ftModal && !ftModal.classList.contains('hidden')) {
      if (SyncController) SyncController.closeFirstTimeSetup();
      else ftModal.classList.add('hidden');
      return true;
    }
    const order = [
      'syncOfflineShareModal',
      'syncTakenNumberModal',
      'syncDuplicateResolveModal',
      'syncConflictsModal',
      'replaceConfirmModal',
      'unsavedSettingsModal',
      'todoEditorModal',
      'geminiKeyModal',
      'aiScanReviewModal',
      'aiPasteMemoModal',
      'upiQrModal',
      'shareSheetModal',
      'rateImportReviewModal',
      'ratePasteAiModal',
      'plantRateDialogModal',
      'customerFormModal',
      'customerPhotoPreviewModal',
      'customerPhotoSheetModal',
      'billPaymentModal',
      'customerProfileModal',
      'backupModal',
      'shortcutsModal',
      'fontPickerModal'
    ];
    for (const id of order) {
      const el = document.getElementById(id);
      if (el && !el.classList.contains('hidden')) {
        attemptCloseModalWithDraftGuard(id);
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
  // View Switching (Review / Ledger / Scan / History / Settings) & Back Stack
  // =========================================================================
  function switchView(viewName, ledgerTab = state.ledgerTab, { fromPopstate = false, replaceHistory = false, bypassSettingsGuard = false } = {}) {
    if (
      state.currentView === 'settings' &&
      !bypassSettingsGuard &&
      viewName !== 'settings' &&
      isSettingsDirty()
    ) {
      if (fromPopstate) {
        try {
          window.history.pushState({ view: 'settings' }, '', '#settings');
        } catch (_e) {}
      }
      state.pendingSettingsExitAction = () =>
        switchView(viewName, ledgerTab, { fromPopstate: false, bypassSettingsGuard: true });
      openModal('unsavedSettingsModal');
      return;
    }

    const prevView = state.currentView;
    const prevTab = state.ledgerTab;
    state.currentView = viewName;
    if (ledgerTab) state.ledgerTab = ledgerTab;

    if (!fromPopstate && (replaceHistory || prevView !== viewName || (viewName === 'ledger' && prevTab !== state.ledgerTab))) {
      try {
        const histState = { view: viewName, ledgerTab: state.ledgerTab };
        const histUrl = `#${viewName}${viewName === 'ledger' ? '-' + state.ledgerTab : ''}`;
        if (replaceHistory) {
          window.history.replaceState(histState, '', histUrl);
        } else {
          window.history.pushState(histState, '', histUrl);
        }
      } catch (_e) {}
    }

    const viewReview = $('#viewReview');
    const viewLedger = $('#viewLedger');
    const viewHistory = $('#viewHistory');
    const viewNotes = $('#viewNotes');
    const viewScan = $('#viewScan');
    const viewSettings = $('#viewSettings');
    const btnReview = $('#btnNavReview');
    const btnLedger = $('#btnNavLedger');
    const btnScan = $('#btnNavScan');
    const btnHistory = $('#btnOpenHistory');
    const btnNotes = $('#btnNavNotes');
    const btnSettings = $('#btnOpenSettings');

    const navInactive = 'px-2.5 py-1.5 bg-white/10 hover:bg-white/20 rounded-md text-white text-xs font-semibold transition-colors';
    const navActive = 'px-3 py-1.5 bg-white text-[#8B1527] rounded-md text-xs font-black transition-all shadow-sm';

    viewReview.classList.add('hidden');
    viewLedger.classList.add('hidden');
    viewHistory?.classList.add('hidden');
    viewNotes?.classList.add('hidden');
    viewScan?.classList.add('hidden');
    viewSettings?.classList.add('hidden');
    btnReview.className = navInactive;
    btnLedger.className = navInactive;
    if (btnScan) btnScan.className = navInactive;
    if (btnHistory) btnHistory.className = navInactive;
    if (btnNotes) btnNotes.className = navInactive;
    if (btnSettings) btnSettings.className = navInactive;

    if (viewName === 'ledger') {
      viewLedger.classList.remove('hidden');
      btnLedger.className = navActive;
      switchLedgerTab(state.ledgerTab);
    } else if (viewName === 'scan') {
      viewScan?.classList.remove('hidden');
      if (btnScan) btnScan.className = navActive;
      renderScanView();
    } else if (viewName === 'history') {
      viewHistory?.classList.remove('hidden');
      if (btnHistory) btnHistory.className = navActive;
      state.expandedHistoryDates = {};
      renderHistoryView();
    } else if (viewName === 'notes') {
      viewNotes?.classList.remove('hidden');
      if (btnNotes) btnNotes.className = navActive;
      renderNotesView();
    } else if (viewName === 'settings') {
      viewSettings?.classList.remove('hidden');
      if (btnSettings) btnSettings.className = navActive;
      openSettingsView();
    } else {
      viewReview.classList.remove('hidden');
      btnReview.className = navActive;
      refreshCustomerLedgerIndicator();
    }
    scheduleSaveNavDraft();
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
    scheduleSaveNavDraft();
  }

  // =========================================================================
  // Calculation & Ledger Tracking Pill
  // =========================================================================
  function getCalculation() {
    if (EditorLogic) {
      return EditorLogic.computeEditorCalculation(state);
    }
    const isOrder = state.memoType === 'ORDER';
    return Domain.computeMemoCalculation({
      items: state.items,
      discount: state.discount,
      discountType: state.discountType,
      taxPercentage: state.taxPercentage,
      previousDues: isOrder ? 0 : state.previousDues,
      paidAmount: state.paidAmount,
      hasCustomPayment: state.hasCustomPayment || isOrder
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
    const bills = DB.getAllCashMemos ? DB.getAllCashMemos() : DB.getAllMemos().filter(b => Domain.parseMemoType(b.memoType) !== 'ORDER');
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
    const isOrder = state.memoType === 'ORDER';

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
      if (!isOrder && !matched && computed.balanceDue > 0.009) {
        warn.classList.remove('hidden');
      } else {
        warn.classList.add('hidden');
      }
    }
  }

  function autoCapitalizeWordsPreserveCaret(inputEl) {
    if (!inputEl) return;
    const raw = inputEl.value;
    const next = raw.replace(/(^|\s)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
    if (next !== raw) {
      const start = inputEl.selectionStart;
      const end = inputEl.selectionEnd;
      inputEl.value = next;
      try { inputEl.setSelectionRange(start, end); } catch (_e) {}
    }
  }

  function autoCapitalizeSentencePreserveCaret(inputEl) {
    if (!inputEl) return;
    const raw = inputEl.value;
    const next = raw
      .replace(/^(\s*)([a-z])/, (_, sep, ch) => sep + ch.toUpperCase())
      .replace(/(\.\s+)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
    if (next !== raw) {
      const start = inputEl.selectionStart;
      const end = inputEl.selectionEnd;
      inputEl.value = next;
      try { inputEl.setSelectionRange(start, end); } catch (_e) {}
    }
  }

  function updateTierUi() {
    const rBtn = $('#btnTierRetail');
    const wBtn = $('#btnTierWholesale');
    if (rBtn && wBtn) {
      rBtn.className = !state.isWholesale
        ? 'px-2.5 sm:px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white transition-colors'
        : 'px-2.5 sm:px-3 py-1 rounded-full font-semibold text-gray-700 hover:text-[#8B1527] transition-colors';
      wBtn.className = state.isWholesale
        ? 'px-2.5 sm:px-3 py-1 rounded-full font-bold bg-[#1B6B3A] text-white transition-colors'
        : 'px-2.5 sm:px-3 py-1 rounded-full font-semibold text-gray-700 hover:text-[#1B6B3A] transition-colors';
    }

    const banner = $('#customerLastTierBanner');
    const bannerText = $('#customerLastTierText');
    if (banner && bannerText) {
      const isOrder = state.memoType === 'ORDER';
      const hasCust = Boolean(String(state.customerName || '').trim() || String(state.customerMobile || '').trim());
      const lastTier = (!isOrder && !state.currentMemoId && !state.deliveringOrderId && hasCust)
        ? findLastTierForCustomer(state.customerName, state.customerMobile)
        : null;
      if (lastTier !== null && lastTier !== state.isWholesale) {
        bannerText.textContent = `Last bill: ${lastTier ? 'Wholesale' : 'Retail'} - `;
        banner.dataset.lastTier = lastTier ? '1' : '0';
        banner.classList.remove('hidden');
      } else {
        banner.classList.add('hidden');
      }
    }
  }

  function maybeAutoApplyRememberedTier(customerLabel = '') {
    if (state.memoType === 'ORDER' || state.currentMemoId || state.deliveringOrderId || state.userOverrodeTier) {
      updateTierUi();
      return;
    }
    const cleanName = String(state.customerName || '').trim();
    const cleanMobile = String(state.customerMobile || '').trim();
    if (!cleanName && !cleanMobile) {
      updateTierUi();
      return;
    }
    const lastTier = findLastTierForCustomer(cleanName, cleanMobile);
    if (lastTier === null) {
      updateTierUi();
      return;
    }
    const key = `${cleanMobile || cleanName.toLowerCase()}:${lastTier}`;
    if (lastTier !== state.isWholesale) {
      applyWholesaleToggle(lastTier, false);
      const label = customerLabel || cleanName || cleanMobile;
      if (state.lastAutoAppliedTierKey !== key) {
        state.lastAutoAppliedTierKey = key;
        showToast(`${label}: ${lastTier ? 'Wholesale' : 'Retail'} (from last bill)`, 'info');
      }
    } else if (state.lastAutoAppliedTierKey !== key && customerLabel) {
      state.lastAutoAppliedTierKey = key;
    }
    updateTierUi();
  }

  function ddMmYyyyToIsoDate(dateStr) {
    const m = String(dateStr || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return '';
    return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  function updateOrderStatusChipsUi() {
    const cur = Domain.parseOrderStatus(state.orderStatus);
    document.querySelectorAll('.order-status-chip').forEach(btn => {
      const st = Domain.parseOrderStatus(btn.dataset.status);
      const active = st === cur;
      btn.className = active
        ? 'order-status-chip py-1.5 rounded-full text-xs font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'order-status-chip py-1.5 rounded-full text-xs font-semibold border border-gray-300 bg-white text-gray-700 hover:bg-gray-50';
    });
  }

  function updateEditorHeader() {
    const isOrder = state.memoType === 'ORDER';
    const canSwitchDocType = !state.currentMemoId && !state.deliveringOrderId;

    const btnCash = $('#btnDocTypeCash');
    const btnOrder = $('#btnDocTypeOrder');
    const group = $('#docTypePillGroup');
    if (btnCash && btnOrder) {
      btnCash.disabled = !canSwitchDocType;
      btnOrder.disabled = !canSwitchDocType;
      btnCash.className = !isOrder
        ? 'px-2.5 sm:px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white transition-colors'
        : 'px-2.5 sm:px-3 py-1 rounded-full font-medium text-[#8B1527] hover:bg-[#8B1527]/5 transition-colors';
      btnOrder.className = isOrder
        ? 'px-2.5 sm:px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white transition-colors'
        : 'px-2.5 sm:px-3 py-1 rounded-full font-medium text-[#8B1527] hover:bg-[#8B1527]/5 transition-colors';
    }
    if (group) {
      group.classList.toggle('opacity-60', !canSwitchDocType);
    }

    const titleEl = $('#editorHeaderTitle');
    if (titleEl) {
      const label = isOrder ? 'ORDER' : 'MEMO';
      titleEl.textContent = `${label} #${state.memoNumber || ''}`;
    }

    const captionEl = $('#editorModeCaption');
    if (captionEl) {
      if (state.deliveringOrderId) {
        captionEl.textContent = 'Delivering Order -> Cash Memo';
        captionEl.classList.remove('hidden');
      } else if (state.currentMemoId) {
        captionEl.textContent = `Editing ${isOrder ? 'Order' : 'Memo'} #${state.memoNumber || ''}`;
        captionEl.classList.remove('hidden');
      } else {
        captionEl.classList.add('hidden');
      }
    }

    if ($('#editorMemoNumLabel')) $('#editorMemoNumLabel').textContent = isOrder ? 'Order #' : 'Memo #';
    if ($('#editorDateLabel')) $('#editorDateLabel').textContent = isOrder ? 'Order Date' : 'Date (DD/MM/YYYY)';

    const orderDeliveryRow = $('#editorOrderDeliveryRow');
    if (orderDeliveryRow) {
      orderDeliveryRow.classList.toggle('hidden', !isOrder);
    }
    const deliveryDisp = $('#editorDeliveryDateDisplay');
    const clearDueBtn = $('#btnClearDueDate');
    const duePicker = $('#editorDueDatePicker');
    if (deliveryDisp) {
      const cleanDue = String(state.dueDate || '').trim();
      if (cleanDue) {
        deliveryDisp.textContent = cleanDue;
        deliveryDisp.className = 'text-xs font-semibold text-[#1F1A1C]';
      } else {
        deliveryDisp.textContent = 'Tap to select delivery date';
        deliveryDisp.className = 'text-xs text-[#6B5F63]';
      }
      if (clearDueBtn) clearDueBtn.classList.toggle('hidden', !cleanDue);
      if (duePicker) duePicker.value = ddMmYyyyToIsoDate(cleanDue);
    }

    const statusRow = $('#editorOrderStatusRow');
    if (statusRow) {
      statusRow.classList.toggle('hidden', !(isOrder && state.currentMemoId));
    }
    if (isOrder) updateOrderStatusChipsUi();

    if ($('#editorPrevDuesWrap')) $('#editorPrevDuesWrap').classList.toggle('hidden', isOrder);
    if ($('#calcPrevDuesRow')) $('#calcPrevDuesRow').classList.toggle('hidden', isOrder);
    if ($('#editorPaidLabel')) $('#editorPaidLabel').textContent = isOrder ? 'Advance Paid (Optional)' : 'Paid (Blank = Full)';
    if ($('#editorPaidAmount')) $('#editorPaidAmount').placeholder = isOrder ? '0' : 'Full';
    if ($('#editorDueNoteLabel')) {
      $('#editorDueNoteLabel').textContent = isOrder ? 'Order Note (Optional)' : 'Settlement Note (e.g. Carry Forward, Paid Online)';
    }
    if ($('#editorDueNote')) $('#editorDueNote').placeholder = isOrder ? '' : 'Carry Forward';
    if ($('#calcTotalLabel')) $('#calcTotalLabel').textContent = isOrder ? 'Order Total:' : 'Total Payable (कुल देय):';
    if ($('#calcPaidLabel')) $('#calcPaidLabel').textContent = isOrder ? 'Advance Paid:' : 'Paid Amount:';
    if ($('#calcBalanceLabel')) $('#calcBalanceLabel').textContent = isOrder ? 'Balance:' : 'Balance Due:';

    updatePaymentMethodUi();
    updateTierUi();
    updateEditorNumberSyncRow();
    renderRemoteEditorBanner();
  }

  function recalculateTotalsAndRender() {
    const isOrder = state.memoType === 'ORDER';
    const calc = getCalculation();
    if (!isOrder && !state.hasCustomPayment) {
      state.paidAmount = calc.totalPayable;
    }

    $('#calcSubtotal').textContent = formatInr(calc.subtotal);
    const discEl = $('#calcDiscountAmount');
    if (discEl) discEl.textContent = `- ${formatInr(calc.overallDiscountAmount)}`;
    $('#calcTaxAmount').textContent = `+ ${formatInr(calc.taxAmount)}`;
    const prevEl = $('#calcPrevDues');
    if (prevEl) prevEl.textContent = formatInr(calc.previousDues);
    $('#calcTotalPayable').textContent = formatInr(calc.totalPayable);
    const paidEl = $('#calcPaidAmount');
    if (paidEl) paidEl.textContent = formatInr(calc.effectivePaid);
    $('#calcBalanceDue').textContent = formatInr(calc.balanceDue);

    const balWrap = $('#calcBalanceDueContainer');
    if (balWrap) {
      if (calc.balanceDue > 0.009) {
        balWrap.className = 'flex justify-between text-[#C62828] font-bold border-t border-gray-200 pt-1';
      } else {
        balWrap.className = 'flex justify-between text-[#1B6B3A] font-bold border-t border-gray-200 pt-1';
      }
    }

    const wordsTarget = calc.totalPayable > 0 ? calc.totalPayable : calc.grandTotal;
    $('#calcAmountInWords').textContent = window.NumberToWordsConverter
      ? window.NumberToWordsConverter.convertToIndianRupees(wordsTarget)
      : 'Zero Rupees Only';

    // Update Pinned Bottom Bar
    const barTitle = $('#bottomBarTitle');
    const barTotal = $('#bottomBarTotal');
    const barBadge = $('#bottomBarStatusBadge');
    if (barTitle) barTitle.textContent = isOrder ? 'Order Total' : 'Total Payable';
    if (barTotal) {
      barTotal.textContent = isOrder
        ? `Total: ${formatInr(calc.totalPayable)} • Adv: ${formatInr(calc.effectivePaid)}`
        : formatInr(calc.totalPayable);
    }
    if (barBadge) {
      if (isOrder) {
        if (calc.totalPayable > 0.009) {
          barBadge.textContent = `Bal: ${formatInr(calc.balanceDue, false)}`;
          barBadge.className = calc.balanceDue > 0.009
            ? 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#FFF1F2] text-[#C62828] border border-[#C62828]/30'
            : 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E6F4EA] text-[#1B6B3A] border border-[#1B6B3A]/30';
          barBadge.classList.remove('hidden');
        } else {
          barBadge.classList.add('hidden');
        }
      } else {
        barBadge.classList.remove('hidden');
        if (calc.balanceDue > 0.009) {
          barBadge.textContent = `Due: ${formatInr(calc.balanceDue, false)}`;
          barBadge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#FFF1F2] text-[#C62828] border border-[#C62828]/30';
        } else {
          barBadge.textContent = 'Fully Paid';
          barBadge.className = 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E6F4EA] text-[#1B6B3A] border border-[#1B6B3A]/30';
        }
      }
    }

    refreshCustomerLedgerIndicator(calc);
    renderSlipPreview(calc);
    scheduleSaveEditorDraft();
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

  function ensureItemIds() {
    state.items.forEach((it, idx) => {
      if (!it.id) {
        it.id = Domain.newItemId(idx);
      }
    });
  }

  function syncActiveItemSelection({ pendingExpandNewRow = false } = {}) {
    ensureItemIds();
    if (ReorderLogic) {
      const nextId = ReorderLogic.resolveExpandedItemId(state.items, state.activeItemId, { pendingExpandNewRow });
      state.activeItemId = nextId;
      const idx = nextId ? state.items.findIndex(it => String(it.id) === String(nextId)) : -1;
      state.activeItemIndex = idx >= 0 ? idx : Math.max(0, state.items.length - 1);
    } else {
      if (pendingExpandNewRow) state.activeItemIndex = Math.max(0, state.items.length - 1);
      if (state.activeItemIndex < 0 || state.activeItemIndex >= state.items.length) {
        state.activeItemIndex = Math.max(0, state.items.length - 1);
      }
      state.activeItemId = state.items[state.activeItemIndex]?.id || null;
    }
    if (state.items.length <= 1) {
      state.isReorderMode = false;
    }
  }

  function moveActiveRowBy(delta) {
    ensureItemIds();
    if (state.items.length <= 1) return;
    syncActiveItemSelection();
    const curIdx = state.activeItemIndex;
    const targetIdx = curIdx + delta;
    if (targetIdx < 0 || targetIdx >= state.items.length || !ReorderLogic) return;
    state.items = ReorderLogic.moveItemRow(state.items, curIdx, targetIdx);
    syncActiveItemSelection();
    renderItemsTable();
    recalculateTotalsAndRender();
  }

  function resolveTierPrice(rateObj, isWholesale) {
    if (!rateObj) return 0;
    return Domain.priceForTier(rateObj, isWholesale);
  }

  function renderRowRateStatus(rowIdx) {
    const el = document.getElementById(`rowRateStatus_${rowIdx}`);
    if (!el) return;
    const item = state.items[rowIdx];
    const rates = DB.getAllRates();
    const linkInfo = ReorderLogic
      ? ReorderLogic.getRateRowStatus(item, rates, state.isWholesale)
      : { status: 'none' };

    if (!linkInfo || linkInfo.status === 'none') {
      el.innerHTML = '';
      return;
    }
    if (linkInfo.status === 'missing_tier') {
      el.innerHTML = `<span class="text-[#6B5F63] font-medium">${escapeHtml(linkInfo.text)}</span>`;
      return;
    }
    if (linkInfo.status === 'custom') {
      const priceText = escapeHtml(formatNumberIn(linkInfo.savedTierPrice, false));
      el.innerHTML = `<button type="button" data-row="${rowIdx}" class="btn-reset-rate text-[#8B1527] hover:underline font-semibold text-left">Custom — saved ${escapeHtml(linkInfo.tierLabel)} ₹${priceText} (tap to reset)</button>`;
      el.querySelector('.btn-reset-rate')?.addEventListener('click', () => {
        item.rate = linkInfo.savedTierPrice;
        item.linkedRateId = linkInfo.plant.id;
        item.isCustomPrice = false;
        item.amount = Domain.round2((Number(item.quantity) || 0) * linkInfo.savedTierPrice);
        const rateInp = document.querySelector(`.item-rate-input[data-row="${rowIdx}"]`);
        if (rateInp) rateInp.value = formatEditable(linkInfo.savedTierPrice) || String(linkInfo.savedTierPrice);
        const amtEl = document.getElementById(`rowAmount_${rowIdx}`);
        if (amtEl) amtEl.textContent = formatInr(item.amount);
        renderRowRateStatus(rowIdx);
        recalculateTotalsAndRender();
      });
    } else {
      const priceText = escapeHtml(formatNumberIn(linkInfo.savedTierPrice, false));
      el.innerHTML = `<span class="text-[#1B6B3A] font-semibold">Saved ${escapeHtml(linkInfo.tierLabel)} ₹${priceText}</span>`;
    }
  }

  function updateReorderToggleButtonUi() {
    const btn = $('#btnToggleReorderRows');
    const icon = $('#reorderBtnIcon');
    const lbl = $('#reorderBtnLabel');
    if (!btn) return;
    if (state.items.length <= 1) {
      btn.classList.add('hidden');
      state.isReorderMode = false;
      return;
    }
    btn.classList.remove('hidden');
    if (state.isReorderMode) {
      if (icon) icon.textContent = '✓';
      if (lbl) lbl.textContent = 'Done';
      btn.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border border-[#8B1527] bg-[#8B1527] text-white transition-colors';
      btn.title = 'Done reordering';
    } else {
      if (icon) icon.textContent = '↕';
      if (lbl) lbl.textContent = 'Reorder';
      btn.className = 'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border border-[#8B1527]/40 bg-[#FDF2F4] text-[#8B1527] hover:bg-[#8B1527] hover:text-white transition-colors';
      btn.title = 'Reorder rows';
    }
  }

  function renderReorderItemsMode(container) {
    const frag = document.createDocumentFragment();
    state.items.forEach((item, idx) => {
      const qtyNum = Number(item.quantity) || 0;
      const rateNum = Number(item.rate) || 0;
      item.amount = Domain.round2(qtyNum * rateNum);

      const row = document.createElement('div');
      row.className = 'reorder-item-row rounded-lg border border-[#E2D9D0] bg-[#F8F5F0] min-h-[48px] pr-3 flex items-center gap-2 text-xs select-none transition-shadow';
      row.dataset.rowId = String(item.id);
      row.innerHTML = `
        <button type="button" class="reorder-drag-handle w-12 h-12 flex items-center justify-center text-[#6B5F63] hover:text-[#8B1527] cursor-grab active:cursor-grabbing shrink-0 text-base font-bold" style="touch-action: none;" aria-label="Drag to reorder" title="Drag to reorder">⋮⋮</button>
        <span class="reorder-sr-badge px-1.5 py-0.5 rounded bg-[#FDF2F4] text-[#8B1527] font-mono font-bold text-[11px] shrink-0">#${idx + 1}</span>
        <span class="flex-1 min-w-0 font-medium text-[#1F1A1C] truncate">${escapeHtml(String(item.description || '').trim() || 'Untitled Item')}</span>
        <span class="font-mono font-bold text-[#1F1A1C] shrink-0">${escapeHtml(formatInr(item.amount, false))}</span>
      `;
      frag.appendChild(row);
    });
    container.innerHTML = '';
    container.appendChild(frag);
    bindReorderDragEvents(container);
  }

  function bindReorderDragEvents(container) {
    const cards = container.querySelectorAll('.reorder-item-row');
    cards.forEach(card => {
      const handle = card.querySelector('.reorder-drag-handle');
      if (!handle) return;

      handle.addEventListener('pointerdown', (e) => {
        if (!state.isReorderMode) return;
        e.preventDefault();
        const itemId = card.dataset.rowId;
        let lastClientY = e.clientY;
        let dragOffsetY = 0;
        let stepPx = Math.max(48, card.getBoundingClientRect().height + 8);
        let active = true;
        let rafId = null;

        try { handle.setPointerCapture(e.pointerId); } catch (_err) {}
        card.style.position = 'relative';
        card.style.zIndex = '20';
        card.style.transform = 'scale(1.02)';
        card.className = 'reorder-item-row rounded-lg border-2 border-[#8B1527] bg-[#FFFDF9] min-h-[48px] pr-3 flex items-center gap-2 text-xs select-none shadow-lg';

        const applyDomSwapIfNeeded = () => {
          if (!ReorderLogic) return;
          const curIdx = state.items.findIndex(it => String(it.id) === String(itemId));
          if (curIdx === -1) return;
          const stepRes = ReorderLogic.computeReorderDragStep({
            dragOffsetY,
            stepPx,
            currentIndex: curIdx,
            itemCount: state.items.length
          });
          if (stepRes.swapped && stepRes.toIndex !== curIdx) {
            state.items = ReorderLogic.moveItemRow(state.items, curIdx, stepRes.toIndex);
            dragOffsetY = stepRes.newOffsetY;
            const children = Array.from(container.children);
            const targetNode = children[stepRes.toIndex];
            if (targetNode && targetNode !== card) {
              if (stepRes.toIndex > curIdx) {
                container.insertBefore(card, targetNode.nextSibling);
              } else {
                container.insertBefore(card, targetNode);
              }
            }
            Array.from(container.children).forEach((el, i) => {
              const badge = el.querySelector('.reorder-sr-badge');
              if (badge) badge.textContent = `#${i + 1}`;
            });
          }
          card.style.transform = `translateY(${Math.round(dragOffsetY)}px) scale(1.02)`;
        };

        const autoScrollLoop = () => {
          if (!active) return;
          const rect = card.getBoundingClientRect();
          const centerY = rect.top + rect.height * 0.5;
          const vh = window.innerHeight || document.documentElement.clientHeight || 700;
          const scrollDelta = ReorderLogic
            ? ReorderLogic.computeEdgeAutoScrollStep({ visualCenterInViewport: centerY, viewportHeight: vh })
            : 0;
          if (scrollDelta !== 0) {
            const beforeY = window.scrollY;
            window.scrollBy(0, scrollDelta);
            const actual = window.scrollY - beforeY;
            if (Math.abs(actual) > 0.1) {
              dragOffsetY += actual;
              applyDomSwapIfNeeded();
            }
          }
          rafId = window.requestAnimationFrame(autoScrollLoop);
        };
        rafId = window.requestAnimationFrame(autoScrollLoop);

        const onPointerMove = (ev) => {
          if (!active) return;
          const dy = ev.clientY - lastClientY;
          lastClientY = ev.clientY;
          dragOffsetY += dy;
          applyDomSwapIfNeeded();
        };

        const cleanupDrag = () => {
          if (!active) return;
          active = false;
          if (rafId) window.cancelAnimationFrame(rafId);
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', cleanupDrag);
          window.removeEventListener('pointercancel', cleanupDrag);
          try { handle.releasePointerCapture(e.pointerId); } catch (_err) {}
          syncActiveItemSelection();
          renderItemsTable();
          recalculateTotalsAndRender();
        };

        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', cleanupDrag);
        window.addEventListener('pointercancel', cleanupDrag);
      });
    });
  }

  function renderItemsTable() {
    const container = $('#itemsListContainer');
    if (!container) return;
    syncActiveItemSelection();
    updateReorderToggleButtonUi();

    const countChip = $('#itemsCountChip');
    if (countChip) {
      countChip.textContent = `${state.items.length} ${state.items.length === 1 ? 'row' : 'rows'}`;
    }

    if (state.isReorderMode && state.items.length > 1) {
      renderReorderItemsMode(container);
      return;
    }

    const frag = document.createDocumentFragment();
    state.items.forEach((item, idx) => {
      const qtyNum = Number(item.quantity) || 0;
      const rateNum = Number(item.rate) || 0;
      item.amount = Domain.round2(qtyNum * rateNum);

      if (String(item.id) === String(state.activeItemId)) {
        state.activeItemIndex = idx;
        const card = document.createElement('div');
        card.className = 'rounded-xl border-2 border-[#8B1527]/55 bg-[#FFFDF9] p-3 space-y-2 shadow-sm';
        card.dataset.activeRow = String(idx);
        card.dataset.rowId = String(item.id);
        card.innerHTML = `
          <div class="flex items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2">
              <span class="px-2 py-0.5 rounded-full bg-[#8B1527] text-white font-mono font-bold text-[10px]">#${idx + 1}</span>
              <span class="text-[11px] font-bold text-[#6B5F63]">Active Item</span>
            </div>
            <div class="flex items-center gap-2">
              <span id="rowAmount_${idx}" class="font-mono font-black text-sm text-[#1F1A1C]">${formatInr(item.amount)}</span>
              <button type="button" data-row="${idx}" class="btn-clone-row px-1.5 py-0.5 rounded text-gray-500 hover:text-[#8B1527] hover:bg-[#FDF2F4] text-xs font-bold" title="Duplicate row">❐</button>
              <button type="button" data-row="${idx}" class="btn-delete-row px-1.5 py-0.5 rounded text-gray-400 hover:text-[#C62828] hover:bg-red-50 text-xs font-bold" title="Remove row">✕</button>
            </div>
          </div>

          <div>
            <label class="block text-[10px] font-bold text-gray-600 mb-0.5">Plant / Item Description (पौधा व सामग्री)</label>
            <div class="relative">
              <input type="text" data-row="${idx}" class="item-desc-input w-full text-xs font-semibold border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-[#8B1527]" value="${escapeHtml(item.description)}" placeholder="Plant or item name" autocomplete="off" />
              <div id="rateSuggest_${idx}" class="hidden absolute left-0 right-0 top-full bg-white shadow-xl border border-gray-200 rounded-lg mt-0.5 z-30 max-h-64 overflow-y-auto"></div>
            </div>
            <div id="rowRateStatus_${idx}" class="mt-0.5 text-[10px] leading-tight px-0.5"></div>
          </div>

          <div class="grid grid-cols-2 gap-2.5">
            <div>
              <label class="block text-[10px] font-bold text-gray-600 mb-0.5">Qty</label>
              <input type="number" min="0" step="any" data-row="${idx}" class="item-qty-input w-full text-xs font-mono font-bold border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white text-center focus:outline-none focus:ring-1 focus:ring-[#8B1527]" value="${escapeHtml(item.quantity === '' ? '' : item.quantity)}" />
            </div>
            <div>
              <label class="block text-[10px] font-bold text-gray-600 mb-0.5">Rate (₹)</label>
              <input type="number" min="0" step="any" data-row="${idx}" class="item-rate-input w-full text-xs font-mono font-bold border border-gray-300 rounded-lg px-2.5 py-1.5 bg-white text-right focus:outline-none focus:ring-1 focus:ring-[#8B1527]" value="${escapeHtml(item.rate === '' ? '' : item.rate)}" placeholder="0" />
            </div>
          </div>
        `;
        frag.appendChild(card);
      } else {
        const qText = item.quantity === '' ? '0' : (Number.isInteger(qtyNum) ? String(qtyNum) : String(Domain.round2(qtyNum)));
        const rText = formatNumberIn(rateNum, false);
        const aText = formatNumberIn(item.amount, false);
        const row = document.createElement('div');
        row.className = 'collapsed-item-row rounded-xl border border-gray-200 bg-gray-50/70 hover:border-[#8B1527]/45 hover:bg-white px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors';
        row.dataset.row = String(idx);
        row.dataset.rowId = String(item.id);
        row.innerHTML = `
          <div class="min-w-0 flex-1 flex items-center gap-2">
            <span class="font-mono font-bold text-[11px] text-gray-500 shrink-0">#${idx + 1}</span>
            <span class="font-semibold text-[#1F1A1C] truncate">${escapeHtml(item.description || '(Tap to enter item)')}</span>
            ${item.isCustomPrice ? '<span class="px-1.5 py-0.5 rounded bg-[#FDF2F4] text-[#8B1527] text-[9px] font-bold shrink-0">Custom</span>' : ''}
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span class="font-mono text-[11px] text-gray-700">${escapeHtml(qText)} × ₹${escapeHtml(rText)} = <strong class="text-[#1F1A1C]">₹${escapeHtml(aText)}</strong></span>
            <button type="button" data-row="${idx}" class="btn-clone-row px-1.5 py-0.5 rounded text-gray-500 hover:text-[#8B1527] hover:bg-[#FDF2F4] font-bold" title="Duplicate row">❐</button>
            <button type="button" data-row="${idx}" class="btn-delete-row px-1.5 py-0.5 rounded text-gray-400 hover:text-[#C62828] hover:bg-red-50 font-bold" title="Remove row">✕</button>
          </div>
        `;
        frag.appendChild(row);
      }
    });

    container.innerHTML = '';
    container.appendChild(frag);
    renderRowRateStatus(state.activeItemIndex);
    bindItemRowEvents();
  }

  function cloneItemRow(idx) {
    ensureItemIds();
    const src = state.items[idx];
    if (!src) return;
    const copy = {
      ...src,
      id: Domain.newItemId(idx + 1)
    };
    state.items.splice(idx + 1, 0, copy);
    state.activeItemId = copy.id;
    state.activeItemIndex = idx + 1;
    renderItemsTable();
    recalculateTotalsAndRender();
    const desc = document.querySelector(`.item-desc-input[data-row="${state.activeItemIndex}"]`);
    if (desc) desc.focus();
  }

  function bindItemRowEvents() {
    document.querySelectorAll('.collapsed-item-row').forEach(el => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('.btn-clone-row') || e.target.closest('.btn-delete-row')) return;
        const idx = Number(el.dataset.row);
        state.activeItemIndex = idx;
        state.activeItemId = state.items[idx]?.id || null;
        renderItemsTable();
        const desc = document.querySelector(`.item-desc-input[data-row="${idx}"]`);
        if (desc) desc.focus();
      });
    });

    document.querySelectorAll('.btn-clone-row').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        cloneItemRow(Number(e.currentTarget.dataset.row));
      });
    });

    document.querySelectorAll('.item-desc-input').forEach(inp => {
      inp.addEventListener('input', (e) => {
        autoCapitalizeSentencePreserveCaret(e.target);
        const idx = Number(e.target.dataset.row);
        const item = state.items[idx];
        if (!item) return;
        item.description = e.target.value;
        if (item.linkedRateId) {
          const linked = DB.getAllRates().find(r => String(r.id) === String(item.linkedRateId));
          if (!linked || e.target.value.trim().toLowerCase() !== String(linked.name || '').trim().toLowerCase()) {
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
          if (qtyInp) {
            qtyInp.focus();
            qtyInp.select();
          }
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
          if (rateInp) {
            rateInp.focus();
            rateInp.select();
          }
        }
      });
    });

    document.querySelectorAll('.item-rate-input').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.row);
        const item = state.items[idx];
        if (!item) return;
        item.rate = e.target.value === '' ? '' : (Number(e.target.value) || 0);
        const rates = DB.getAllRates();
        const descClean = String(item.description || '').trim().toLowerCase();
        const linked = item.linkedRateId
          ? rates.find(r => String(r.id) === String(item.linkedRateId))
          : (descClean ? rates.find(r => String(r.name || '').trim().toLowerCase() === descClean) : null);
        if (linked) {
          item.linkedRateId = linked.id;
          const hasTier = Domain.hasPriceForTier(linked, state.isWholesale);
          const tierPrice = hasTier ? Domain.priceForTier(linked, state.isWholesale) : 0;
          item.isCustomPrice = hasTier && Math.abs((Number(item.rate) || 0) - tierPrice) > 0.009;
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
            state.activeItemIndex = idx + 1;
            state.activeItemId = state.items[idx + 1]?.id || null;
            renderItemsTable();
            const nextDesc = document.querySelector(`.item-desc-input[data-row="${idx + 1}"]`);
            if (nextDesc) nextDesc.focus();
          }
        }
      });
    });

    document.querySelectorAll('.btn-delete-row').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = Number(e.currentTarget.dataset.row);
        const removing = state.items[idx];
        const wasActive = removing && String(removing.id) === String(state.activeItemId);
        if (state.items.length <= 1) {
          const fresh = createEmptyItem();
          state.items[0] = fresh;
          state.activeItemId = fresh.id;
          state.activeItemIndex = 0;
        } else {
          const nextFallback = state.items[idx + 1]?.id || state.items[idx - 1]?.id || null;
          state.items.splice(idx, 1);
          if (wasActive) {
            state.activeItemId = nextFallback;
          }
          syncActiveItemSelection();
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
        saveBtn.textContent = `Save "${cleanQ}" to Plant Rates`;
        saveBtn.addEventListener('mousedown', async (e) => {
          e.preventDefault();
          const payload = ReorderLogic
            ? ReorderLogic.buildQuickSaveRatePayload(cleanQ, curRate, state.isWholesale, Date.now())
            : {
              name: cleanQ,
              category: '',
              retailPrice: state.isWholesale ? 0 : curRate,
              wholesalePrice: state.isWholesale ? curRate : 0,
              updatedAt: Date.now()
            };
          const saved = await DB.saveRate(payload);
          if (curItem) {
            curItem.description = saved.name;
            curItem.linkedRateId = saved.id;
            curItem.isCustomPrice = false;
          }
          hideAllRateSuggestions();
          renderRowRateStatus(rowIdx);
          updateLedgerTabCounts();
          const tierSuffix = state.isWholesale ? ' (Wholesale)' : ' (Retail)';
          showToast(`Saved plant rate: ${saved.name}${tierSuffix}`, 'success');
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
    state.isReorderMode = false;
    const fresh = createEmptyItem();
    state.items.push(fresh);
    state.activeItemId = fresh.id;
    state.activeItemIndex = state.items.length - 1;
    renderItemsTable();
    recalculateTotalsAndRender();
    if (focusNew) {
      const idx = state.activeItemIndex;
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
    const due = state.memoType === 'ORDER' ? 0 : (Number(cust.outstandingBalance) || 0);
    state.previousDues = due > 0.009 ? Domain.round2(due) : 0;

    $('#editorCustomerName').value = state.customerName;
    $('#editorCustomerMobile').value = state.customerMobile;
    $('#editorCustomerAddress').value = state.customerAddress;
    $('#editorPreviousDues').value = state.previousDues > 0 ? formatEditable(state.previousDues) : '';

    hideCustomerSuggestions();

    // Remember retail/wholesale tier for new cash memos unless user already overrode
    maybeAutoApplyRememberedTier(cust.name);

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

    updateTierUi();

    const rates = DB.getAllRates();
    let updatedCount = 0;
    let customKeptCount = 0;

    if (ReorderLogic) {
      const switched = ReorderLogic.applyTierSwitchToItems(state.items, rates, state.isWholesale);
      state.items = switched.items;
      updatedCount = switched.updatedCount;
      customKeptCount = switched.customKeptCount;
    }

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
    if (DraftStore) {
      return DraftStore.hasEditorUserContent(buildEditorDraftPayload(), getDefaultEditorTaxBaseline());
    }
    if (String(state.customerName || '').trim()) return true;
    if (String(state.customerMobile || '').trim()) return true;
    if (String(state.customerAddress || '').trim()) return true;
    if (Number(state.previousDues) > 0) return true;
    if (Number(state.discount) > 0) return true;
    if (state.hasCustomPayment && String($('#editorPaidAmount')?.value || '').trim() !== '') return true;
    return state.items.some(it => String(it.description || '').trim() !== '' || (Number(it.rate) || 0) > 0);
  }

  function updateDiscountTypeUi() {
    const isPct = state.discountType === '%';
    const aBtn = $('#btnDiscountTypeAmount');
    const pBtn = $('#btnDiscountTypePercent');
    if (aBtn && pBtn) {
      aBtn.className = !isPct ? 'px-2 py-1 bg-[#8B1527] text-white' : 'px-2 py-1 bg-white text-gray-700';
      pBtn.className = isPct ? 'px-2 py-1 bg-[#8B1527] text-white' : 'px-2 py-1 bg-white text-gray-700';
    }
  }

  function updatePaymentMethodUi() {
    const isOrder = state.memoType === 'ORDER';
    document.querySelectorAll('.pay-method-chip').forEach(btn => {
      const method = btn.dataset.method || 'Cash';
      if (method === 'Credit') {
        btn.classList.toggle('hidden', isOrder);
      }
      const active = method === (state.paymentMethod || 'Cash');
      const hiddenClass = (method === 'Credit' && isOrder) ? ' hidden' : '';
      btn.className = (active
        ? 'pay-method-chip flex-1 py-1.5 rounded-full text-xs font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'pay-method-chip flex-1 py-1.5 rounded-full text-xs font-semibold border border-gray-300 bg-white text-gray-700') + hiddenClass;
    });
  }

  function applyDraftObjectToState(draft) {
    if (!draft) return;
    state.currentMemoId = draft.currentMemoId || null;
    state.createdAt = draft.createdAt || null;
    state.memoType = Domain.parseMemoType(draft.memoType);
    state.orderStatus = Domain.parseOrderStatus(draft.orderStatus);
    state.linkedMemoId = String(draft.linkedMemoId || '');
    state.deliveringOrderId = draft.deliveringOrderId || null;
    state.memoNumber = String(draft.memoNumber || '');
    state.date = String(draft.date || getTodayFormatted());
    state.dueDate = String(draft.dueDate || '');
    state.isWholesale = Boolean(draft.isWholesale);
    state.userOverrodeTier = Boolean(draft.userOverrodeTier);
    state.lastAutoAppliedTierKey = String(draft.lastAutoAppliedTierKey || '');
    state.activeItemIndex = Number(draft.activeItemIndex) || 0;
    state.isReorderMode = false;
    state.customerName = String(draft.customerName || '');
    state.customerMobile = String(draft.customerMobile || '');
    state.customerAddress = String(draft.customerAddress || '');
    state.items = Array.isArray(draft.items) && draft.items.length > 0 ? draft.items : [createEmptyItem()];
    ensureItemIds();
    state.activeItemId = state.items[state.activeItemIndex]?.id || state.items[0]?.id || null;
    state.discount = Number(draft.discount) || 0;
    state.discountType = draft.discountType === '%' ? '%' : 'amount';
    state.taxPercentage = Number(draft.taxPercentage) || 0;
    state.previousDues = state.memoType === 'ORDER' ? 0 : (Number(draft.previousDues) || 0);
    state.paymentMethod = String(draft.paymentMethod || 'Cash') || 'Cash';
    state.hasCustomPayment = Boolean(draft.hasCustomPayment);
    state.paidAmount = Number(draft.paidAmount) || 0;
    state.dueNote = draft.dueNote !== undefined && draft.dueNote !== null ? String(draft.dueNote) : (state.memoType === 'ORDER' ? '' : 'Carry Forward');
    state.notes = String(draft.notes || '');
  }

  function syncLiveNumberForNewDraft() {
    if (!SyncController || !SyncController.isEnabled() || state.currentMemoId || state.numberTouchedByUser) return;
    const ui = SyncController.getUiState ? SyncController.getUiState() : state.syncUiState;
    const isOrder = state.memoType === 'ORDER';
    const liveNum = isOrder ? (Number(ui?.liveNextOrderNumber) || 0) : (Number(ui?.liveNextMemoNumber) || 0);
    if (liveNum > 0) {
      state.memoNumber = String(liveNum);
    }
  }

  function syncInputsFromState() {
    const profile = DB.getBusinessProfile();
    updateEditorHeader();
    $('#editorMemoNumber').value = state.memoNumber;
    $('#editorDate').value = state.date;
    $('#editorCustomerName').value = state.customerName;
    $('#editorCustomerMobile').value = state.customerMobile;
    $('#editorCustomerAddress').value = state.customerAddress;
    $('#editorDiscount').value = state.discount > 0 ? formatEditable(state.discount) : '';
    updateDiscountTypeUi();
    $('#editorTax').value = state.taxPercentage > 0
      ? formatEditable(state.taxPercentage)
      : (profile.enableTax && profile.taxPercentage > 0 ? formatEditable(profile.taxPercentage) : '');
    $('#editorPreviousDues').value = (state.memoType !== 'ORDER' && state.previousDues > 0) ? formatEditable(state.previousDues) : '';
    updatePaymentMethodUi();
    $('#editorPaidAmount').value = state.hasCustomPayment ? formatEditable(state.paidAmount) : '';
    $('#editorDueNote').value = state.dueNote !== undefined && state.dueNote !== null
      ? String(state.dueNote)
      : (state.memoType === 'ORDER' ? '' : 'Carry Forward');
  }

  function resetBlankMemo(prefillCustomer = null) {
    const profile = DB.getBusinessProfile();
    if (EditorLogic) {
      const blank = EditorLogic.createBlankDraft(profile, prefillCustomer, getTodayFormatted());
      applyDraftObjectToState(blank);
    } else {
      state.currentMemoId = null;
      state.createdAt = null;
      state.memoType = 'CASH';
      state.orderStatus = 'PENDING';
      state.linkedMemoId = '';
      state.deliveringOrderId = null;
      state.memoNumber = String(profile.nextMemoNumber || 1001);
      state.date = getTodayFormatted();
      state.dueDate = '';
      state.isWholesale = false;
      state.userOverrodeTier = false;
      state.lastAutoAppliedTierKey = '';
      state.activeItemIndex = 0;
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
      state.notes = '';
    }

    state.numberTouchedByUser = false;
    state.remoteEditorBanner = null;
    syncLiveNumberForNewDraft();

    let rememberedTierApplied = null;
    if (prefillCustomer) {
      const remembered = findLastTierForCustomer(state.customerName, state.customerMobile);
      if (remembered !== null) {
        state.isWholesale = remembered;
        rememberedTierApplied = remembered;
      }
    }

    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();

    if (rememberedTierApplied !== null && prefillCustomer) {
      const tierLabel = rememberedTierApplied ? 'Wholesale' : 'Retail';
      showToast(`${prefillCustomer.name}: ${tierLabel} (from last bill)`, 'info');
    }
    state.editorDraftRestored = false;
    if (DraftStore && !prefillCustomer && !state.isRestoringDrafts) {
      DraftStore.clear(DraftStore.KEYS.EDITOR);
    }
    renderEditorDraftRestoredChip();
  }

  function handleToggleMemoType(nextType) {
    if (state.currentMemoId || state.deliveringOrderId) return;
    const targetType = Domain.parseMemoType(nextType);
    if (state.memoType === targetType) return;
    if (EditorLogic) {
      const nextDraft = EditorLogic.toggleMemoTypeDraft(state, targetType, DB.getBusinessProfile());
      applyDraftObjectToState(nextDraft);
    } else {
      state.memoType = targetType;
    }
    state.numberTouchedByUser = false;
    syncLiveNumberForNewDraft();
    syncInputsFromState();
    recalculateTotalsAndRender();
  }

  function handleNewMemoClick() {
    if (hasUnsavedDraftContent()) {
      showDiscardChangesDialog({
        onDiscard: () => {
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
    closeCustomerProfileAndClearDrafts();
    resetBlankMemo(cust);
    switchView('review');
  }

  function duplicateMemoToEditor(memo) {
    if (!memo) return;
    const profile = DB.getBusinessProfile();
    closeCustomerProfileAndClearDrafts();
    switchView('review');

    if (EditorLogic) {
      applyDraftObjectToState(EditorLogic.duplicateMemoDraft(memo, profile, getTodayFormatted()));
    } else {
      state.currentMemoId = null;
      state.createdAt = null;
      state.memoType = Domain.parseMemoType(memo.memoType);
      state.orderStatus = 'PENDING';
      state.linkedMemoId = '';
      state.deliveringOrderId = null;
      state.memoNumber = String(Domain.defaultNewMemoNumber(profile, state.memoType));
      state.date = getTodayFormatted();
      state.dueDate = state.memoType === 'ORDER' ? String(memo.dueDate || '') : '';
      state.isWholesale = Boolean(memo.isWholesale);
      state.userOverrodeTier = false;
      state.lastAutoAppliedTierKey = '';
      state.activeItemIndex = 0;
      state.customerName = memo.customerName || '';
      state.customerMobile = memo.customerMobile || '';
      state.customerAddress = memo.customerAddress || '';
      state.items = (Array.isArray(memo.items) && memo.items.length > 0)
        ? memo.items.map(it => {
          const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
          const r = Number(it.rate) || 0;
          return {
            id: EditorLogic ? EditorLogic.createEmptyItem().id : undefined,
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
      state.previousDues = 0;
      state.paymentMethod = memo.paymentMethod || 'Cash';
      state.hasCustomPayment = false;
      state.paidAmount = 0;
      state.dueNote = state.memoType === 'ORDER' ? String(memo.paymentStatusNote || '') : 'Carry Forward';
      state.notes = String(memo.notes || '');
    }

    state.numberTouchedByUser = false;
    state.remoteEditorBanner = null;
    syncLiveNumberForNewDraft();
    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();
    const docLabel = state.memoType === 'ORDER' ? 'Order' : 'Memo';
    showToast(`Duplicated ${docLabel} #${memo.memoNumber} as #${state.memoNumber}`, 'info');
  }

  function startDeliverOrder(order) {
    if (!order) return;
    const profile = DB.getBusinessProfile();
    closeCustomerProfileAndClearDrafts();
    switchView('review');
    if (EditorLogic) {
      applyDraftObjectToState(EditorLogic.createDeliverOrderDraft(order, profile, getTodayFormatted()));
    }
    state.numberTouchedByUser = false;
    state.remoteEditorBanner = null;
    syncLiveNumberForNewDraft();
    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();
    showToast(`Delivering Order #${order.memoNumber || ''} as Cash Memo #${state.memoNumber}`, 'info');
  }

  function loadMemoIntoEditor(memo) {
    if (!memo) return;
    closeCustomerProfileAndClearDrafts();
    switchView('review');

    const mType = Domain.parseMemoType(memo.memoType);
    const isOrder = mType === 'ORDER';

    state.currentMemoId = memo.id;
    state.createdAt = memo.createdAt || null;
    state.memoType = mType;
    state.orderStatus = isOrder ? Domain.parseOrderStatus(memo.orderStatus) : 'PENDING';
    state.linkedMemoId = isOrder ? String(memo.linkedMemoId || '') : '';
    state.deliveringOrderId = null;
    state.memoNumber = String(memo.memoNumber || '');
    state.date = memo.date || getTodayFormatted();
    state.dueDate = isOrder ? String(memo.dueDate || '') : '';
    state.isWholesale = Boolean(memo.isWholesale);
    state.userOverrodeTier = false;
    state.numberTouchedByUser = false;
    state.remoteEditorBanner = null;
    state.lastAutoAppliedTierKey = '';
    state.activeItemIndex = 0;
    state.isReorderMode = false;
    state.customerName = memo.customerName || '';
    state.customerMobile = memo.customerMobile || '';
    state.customerAddress = memo.customerAddress || '';
    state.notes = String(memo.notes || '');
    state.items = (Array.isArray(memo.items) && memo.items.length > 0)
      ? memo.items.map((it, idx) => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        return {
          id: it.id || Domain.newItemId(idx),
          description: String(it.description || ''),
          quantity: q,
          rate: r,
          amount: Domain.round2(q * r),
          linkedRateId: it.linkedRateId || null,
          isCustomPrice: Boolean(it.isCustomPrice)
        };
      })
      : [createEmptyItem()];
    ensureItemIds();
    state.activeItemId = state.items[0]?.id || null;
    state.discount = Number(memo.discount) || 0;
    state.discountType = memo.discountType === '%' ? '%' : 'amount';
    state.taxPercentage = Number(memo.taxPercentage) || 0;
    state.paymentMethod = memo.paymentMethod || 'Cash';

    if (isOrder) {
      const paidNum = Number(memo.paidAmount) || 0;
      state.previousDues = 0;
      state.hasCustomPayment = paidNum > 0.009;
      state.paidAmount = paidNum;
      state.dueNote = String(memo.paymentStatusNote || '');
    } else {
      state.previousDues = Number(memo.previousDues) || 0;
      const calcFull = Domain.computeMemoCalculation({
        items: state.items,
        discount: state.discount,
        discountType: state.discountType,
        taxPercentage: state.taxPercentage,
        previousDues: state.previousDues,
        paidAmount: memo.paidAmount,
        hasCustomPayment: true
      });
      const paidNum = Number(memo.paidAmount) || 0;
      const isCustomPaid = calcFull.balanceDue > 0.009 || (paidNum > 0 && Math.abs(paidNum - calcFull.totalPayable) > 0.01);
      state.hasCustomPayment = isCustomPaid;
      state.paidAmount = isCustomPaid ? paidNum : calcFull.totalPayable;
      state.dueNote = memo.paymentStatusNote || 'Carry Forward';
    }

    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();
    showToast(`Loaded ${isOrder ? 'Order' : 'Memo'} #${memo.memoNumber}`, 'info');
  }

  const saveMemoGuard = EditorLogic ? EditorLogic.createActionGuard() : null;
  const saveCustomerGuard = EditorLogic ? EditorLogic.createActionGuard() : null;
  const settlePaymentGuard = EditorLogic ? EditorLogic.createActionGuard() : null;

  function setButtonsBusy(selectors, busy) {
    for (const sel of selectors) {
      const btn = $(sel);
      if (!btn) continue;
      btn.disabled = Boolean(busy);
      if (busy) btn.setAttribute('aria-busy', 'true');
      else btn.removeAttribute('aria-busy');
    }
  }

  async function handleSaveMemo(andPrint = false) {
    if (state.isSavingMemo || (saveMemoGuard && saveMemoGuard.isBusy())) return null;
    const isOrder = state.memoType === 'ORDER';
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
    const cleanMethod = (isOrder && String(state.paymentMethod || '').toLowerCase() === 'credit')
      ? 'Cash'
      : (state.paymentMethod || 'Cash');
    const cleanDueNote = isOrder
      ? String(state.dueNote || '').trim()
      : (calc.balanceDue > 0.009 ? (String(state.dueNote || '').trim() || 'Carry Forward') : 'Fully Paid');

    const payload = {
      id: state.currentMemoId || undefined,
      memoType: isOrder ? 'ORDER' : 'CASH',
      orderStatus: isOrder ? Domain.parseOrderStatus(state.orderStatus) : '',
      linkedMemoId: isOrder ? String(state.linkedMemoId || '') : '',
      memoNumber: String($('#editorMemoNumber').value || state.memoNumber || '').trim(),
      date: String($('#editorDate').value || state.date || getTodayFormatted()).trim(),
      dueDate: isOrder ? String(state.dueDate || '').trim() : '',
      customerName: String($('#editorCustomerName').value || '').trim(),
      customerMobile: String($('#editorCustomerMobile').value || '').trim(),
      customerAddress: String($('#editorCustomerAddress').value || '').trim(),
      items: validItems,
      subtotal: calc.subtotal,
      discount: Number(state.discount) || 0,
      discountType: state.discountType,
      taxPercentage: Number(state.taxPercentage) || 0,
      taxAmount: calc.taxAmount,
      previousDues: isOrder ? 0 : (Number(state.previousDues) || 0),
      grandTotal: calc.grandTotal,
      paidAmount: calc.effectivePaid,
      balanceDue: calc.balanceDue,
      paymentMethod: cleanMethod,
      paymentStatusNote: cleanDueNote,
      notes: String(state.notes || '').trim(),
      isWholesale: Boolean(state.isWholesale),
      createdAt: state.createdAt || now,
      updatedAt: now
    };

    const runSave = async () => {
      state.isSavingMemo = true;
      setButtonsBusy(['#btnSaveMemo', '#btnPrintMemo', '#btnBottomSave'], true);
      try {
        const deliveringId = !isOrder ? state.deliveringOrderId : null;
        if (SyncController && SyncController.isEnabled()) {
          return await claimAndSaveWithSync(payload, deliveringId, andPrint, calc);
        }
        const saved = await DB.saveMemo(payload, deliveringId);
        await finalizeSavedMemo({ saved, isOrder, andPrint, calc });
        return saved;
      } catch (e) {
        showToast(`Failed to save ${isOrder ? 'order' : 'memo'}: ${e.message}`, 'error');
        return null;
      } finally {
        state.isSavingMemo = false;
        setButtonsBusy(['#btnSaveMemo', '#btnPrintMemo', '#btnBottomSave'], false);
      }
    };
    return saveMemoGuard ? saveMemoGuard.run(runSave) : runSave();
  }

  async function finalizeSavedMemo({ saved, isOrder, andPrint, calc, customToast = '' }) {
    updateLedgerTabCounts();
    if (state.currentView === 'ledger' && state.ledgerTab === 'customers') {
      renderCustomerList();
    }
    showToast(
      customToast || `${isOrder ? 'Order' : 'Memo'} #${saved.memoNumber} saved successfully`,
      'success'
    );
    if (DraftStore) DraftStore.clear(DraftStore.KEYS.EDITOR);
    state.editorDraftRestored = false;
    renderEditorDraftRestoredChip();
    if (andPrint) {
      const snap = saved || buildCurrentMemoSnapshot(calc);
      await printMemoDocument(snap);
      resetBlankMemo();
    } else {
      state.historyTab = isOrder ? 'orders' : 'sales';
      resetBlankMemo();
      switchView('history', state.ledgerTab, { replaceHistory: true });
    }
  }

  async function claimAndSaveWithSync(payload, deliveringId, andPrint, calc, modeOverride = null) {
    const isOrder = Domain.parseMemoType(payload.memoType) === 'ORDER';
    const series = SyncModels ? SyncModels.seriesForMemo(payload) : (isOrder ? 'order' : 'cash');
    const ui = state.syncUiState || SyncController.getUiState();
    const liveNext = series === 'order' ? (Number(ui?.liveNextOrderNumber) || 101) : (Number(ui?.liveNextMemoNumber) || 1001);
    const parsedTyped = SyncModels ? SyncModels.parseNumericMemoNumber(payload.memoNumber) : (Number(String(payload.memoNumber || '').replace(/\D+/g, '')) || null);

    let mode = modeOverride;
    if (!mode) {
      if (state.currentMemoId) {
        mode = { type: 'KEEP' };
      } else if (state.numberTouchedByUser && parsedTyped) {
        mode = { type: 'EXACT', number: parsedTyped };
      } else {
        mode = { type: 'AUTO' };
      }
    }

    const expectedUiNumber = parsedTyped || liveNext;
    const res = await SyncController.claimNumberAndSave({
      bill: payload,
      series,
      mode,
      expectedUiNumber,
      linkedOrderId: deliveringId
    });

    if (res.kind === 'TAKEN') {
      state.pendingTakenResult = res;
      state.pendingTakenPayload = payload;
      state.pendingTakenDeliveringId = deliveringId;
      state.pendingTakenAndPrint = andPrint;
      const docLabel = isOrder ? 'Order' : 'Cash Memo';
      if ($('#syncTakenNumberMessage')) {
        $('#syncTakenNumberMessage').textContent =
          `${docLabel} #${res.requested} was just taken on another device. Save using next free #${res.suggestion} instead?`;
      }
      if ($('#btnTakenUseNext')) {
        $('#btnTakenUseNext').textContent = `Use #${res.suggestion}`;
      }
      openModal('syncTakenNumberModal');
      return null;
    }

    if (res.kind === 'FAILED') {
      showToast(res.reason || `Failed to save ${isOrder ? 'order' : 'memo'}`, 'error');
      return null;
    }

    if (res.kind === 'OFFLINE') {
      await finalizeSavedMemo({
        saved: res.bill,
        isOrder,
        andPrint,
        calc,
        customToast: `Saved offline as provisional #${res.number}`
      });
      return res.bill;
    }

    const toastMsg = res.wasBumped
      ? `#${expectedUiNumber} was taken — saved as #${res.number}`
      : `${isOrder ? 'Order' : 'Memo'} #${res.number} saved & synced`;
    await finalizeSavedMemo({
      saved: res.bill,
      isOrder,
      andPrint,
      calc,
      customToast: toastMsg
    });
    return res.bill;
  }

  // =========================================================================
  // Ledger -> Customers Tab, Customer Card, Profile, Per-Bill Payment & Photos
  // =========================================================================
  function getBillsForCustomer(cust) {
    if (!cust) return [];
    const source = DB.getAllCashMemos ? DB.getAllCashMemos() : DB.getAllMemos();
    const cashMemos = (source || []).filter(b => Domain.parseMemoType(b.memoType) !== 'ORDER');
    if (LedgerMod) {
      return LedgerMod.filterBillsForCustomer(cust, cashMemos);
    }
    if (LedgerLogic) {
      return LedgerLogic.filterBillsForCustomer(cust, cashMemos);
    }
    return cashMemos.filter(bill =>
      Domain.CustomerMatcher.matches(bill.customerName, bill.customerMobile, cust.name, cust.phoneNumber)
    );
  }

  function buildStatusPillHtml({ hasDue, paidLabel = 'Settled', carriedToMemoNumber = null }) {
    const pill = CustomerUtils
      ? CustomerUtils.statusPill({ hasDue, paidLabel, carriedToMemoNumber })
      : (carriedToMemoNumber != null
        ? { kind: 'carried', label: `Carried To #${carriedToMemoNumber}` }
        : (hasDue ? { kind: 'due', label: 'Due' } : { kind: 'paid', label: paidLabel }));
    if (pill.kind === 'carried') {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#F8F5F0] text-[#6B5F63] border border-[#E2D9D0] shrink-0">${escapeHtml(pill.label)}</span>`;
    }
    if (pill.kind === 'due') {
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#FFF1F2] text-[#C62828] border border-[#C62828]/20 shrink-0">${escapeHtml(pill.label)}</span>`;
    }
    return `<span class="px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#E6F4EA] text-[#1B6B3A] border border-[#1B6B3A]/20 shrink-0">${escapeHtml(pill.label)}</span>`;
  }

  function applyStatusPillToEl(el, opts) {
    if (!el) return;
    const pill = CustomerUtils
      ? CustomerUtils.statusPill(opts)
      : (opts.carriedToMemoNumber != null
        ? { kind: 'carried', label: `Carried To #${opts.carriedToMemoNumber}` }
        : (opts.hasDue ? { kind: 'due', label: 'Due' } : { kind: 'paid', label: opts.paidLabel || 'Settled' }));
    el.textContent = pill.label;
    if (pill.kind === 'carried') {
      el.className = 'px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#F8F5F0] text-[#6B5F63] border border-[#E2D9D0] shrink-0';
    } else if (pill.kind === 'due') {
      el.className = 'px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#FFF1F2] text-[#C62828] border border-[#C62828]/20 shrink-0';
    } else {
      el.className = 'px-2 py-0.5 rounded-full text-[11px] font-bold font-mono bg-[#E6F4EA] text-[#1B6B3A] border border-[#1B6B3A]/20 shrink-0';
    }
  }

  function renderCustomerAvatarFallbackHtml(cust, sizePx = 36) {
    const initials = CustomerUtils ? CustomerUtils.initialsFor(cust?.name) : '';
    if (initials) {
      return `<span class="font-bold select-none leading-none ${sizePx >= 50 ? 'text-lg' : 'text-xs'}">${escapeHtml(initials)}</span>`;
    }
    const iconSize = sizePx >= 50 ? 'w-6 h-6' : 'w-4 h-4';
    return `<svg class="${iconSize}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
  }

  function hydrateCustomerAvatarEl(el, cust, sizePx = 36) {
    if (!el || !cust) return;
    const due = (Number(cust.outstandingBalance) || 0) > 0.009;
    const toneClass = due
      ? 'bg-[#FFF1F2] text-[#C62828] border border-[#C62828]/25'
      : 'bg-[#E6F4EA] text-[#1B6B3A] border border-[#1B6B3A]/25';
    const baseSizeClass = sizePx >= 50
      ? 'w-14 h-14 rounded-full overflow-hidden flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-[#8B1527]'
      : 'cust-card-avatar w-9 h-9 rounded-full overflow-hidden shrink-0 flex items-center justify-center mt-0.5';
    el.className = `${baseSizeClass} ${toneClass}`;

    const photoUpdatedAt = DB.getCustomerPhotoUpdatedAt ? DB.getCustomerPhotoUpdatedAt(cust.id) : 0;
    const renderKey = `${cust.id}:${photoUpdatedAt}:${String(cust.name || '')}:${due ? 1 : 0}`;
    el.dataset.avatarRenderKey = renderKey;

    const cached = DB.peekCustomerPhotoDataUrl ? DB.peekCustomerPhotoDataUrl(cust.id) : null;
    if (cached) {
      el.innerHTML = '';
      const img = document.createElement('img');
      img.src = cached;
      img.alt = '';
      img.className = 'w-full h-full object-cover rounded-full';
      img.onerror = () => {
        if (el.isConnected && el.dataset.avatarRenderKey === renderKey) {
          el.innerHTML = renderCustomerAvatarFallbackHtml(cust, sizePx);
        }
      };
      el.appendChild(img);
      return;
    }

    el.innerHTML = renderCustomerAvatarFallbackHtml(cust, sizePx);
    if (photoUpdatedAt > 0 && DB.getCustomerPhotoDataUrl) {
      DB.getCustomerPhotoDataUrl(cust.id).then((url) => {
        if (!url || !el.isConnected || el.dataset.avatarRenderKey !== renderKey) return;
        el.innerHTML = '';
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        img.className = 'w-full h-full object-cover rounded-full';
        img.onerror = () => {
          if (el.isConnected && el.dataset.avatarRenderKey === renderKey) {
            el.innerHTML = renderCustomerAvatarFallbackHtml(cust, sizePx);
          }
        };
        el.appendChild(img);
      });
    }
  }

  function applyPanelToggleUi(btnSel, dotSel, panelSels, meta) {
    const btn = $(btnSel);
    const dot = $(dotSel);
    if (btn) {
      btn.setAttribute('aria-expanded', meta.ariaExpanded);
      btn.setAttribute('aria-label', meta.ariaLabel);
      btn.title = meta.ariaLabel;
    }
    if (dot) {
      dot.classList.toggle('hidden', !meta.showBadgeDot);
    }
    (Array.isArray(panelSels) ? panelSels : [panelSels]).forEach(sel => {
      const panel = $(sel);
      if (panel) panel.classList.toggle('hidden', !meta.expanded);
    });
  }

  function updateCustomersPanelUi() {
    const q = $('#customerSearchInput')?.value || '';
    const hasActive = PanelsLogic
      ? PanelsLogic.isCustomersFilterActive(q, state.customerFilterMode)
      : (String(q).trim().length > 0 || state.customerFilterMode === 'DUE');
    const meta = PanelsLogic
      ? PanelsLogic.resolveToggleMeta({
        expanded: state.customersPanelExpanded,
        hasActiveFilter: hasActive,
        expandLabel: 'Show Customer Filters',
        collapseLabel: 'Hide Customer Filters'
      })
      : { expanded: Boolean(state.customersPanelExpanded), showBadgeDot: hasActive && !state.customersPanelExpanded, ariaLabel: state.customersPanelExpanded ? 'Hide Customer Filters' : 'Show Customer Filters', ariaExpanded: state.customersPanelExpanded ? 'true' : 'false' };
    applyPanelToggleUi('#btnCustomersFiltersToggle', '#customersFiltersDot', '#customersFiltersPanel', meta);
  }

  function updatePlantRatesPanelUi() {
    const hasActive = PanelsLogic
      ? PanelsLogic.isPlantRatesCategoryActive(state.ratesSelectedCategory)
      : (String(state.ratesSelectedCategory || 'ALL').toUpperCase() !== 'ALL');
    const meta = PanelsLogic
      ? PanelsLogic.resolveToggleMeta({
        expanded: state.ratesPanelExpanded,
        hasActiveFilter: hasActive,
        expandLabel: 'Show Plant Rate Tools',
        collapseLabel: 'Hide Plant Rate Tools'
      })
      : { expanded: Boolean(state.ratesPanelExpanded), showBadgeDot: hasActive && !state.ratesPanelExpanded, ariaLabel: state.ratesPanelExpanded ? 'Hide Plant Rate Tools' : 'Show Plant Rate Tools', ariaExpanded: state.ratesPanelExpanded ? 'true' : 'false' };
    applyPanelToggleUi('#btnPlantRatesToolsToggle', '#plantRatesToolsDot', '#plantRatesToolsPanel', meta);
  }

  function updateHistoryPanelUi() {
    const hasActive = PanelsLogic
      ? PanelsLogic.isHistoryFilterActive(state.historyTab, state.historyFilter, state.orderFilter)
      : (state.historyTab === 'orders' ? state.orderFilter !== 'ALL' : state.historyFilter !== 'ALL');
    const meta = PanelsLogic
      ? PanelsLogic.resolveToggleMeta({
        expanded: state.historyFiltersExpanded,
        hasActiveFilter: hasActive,
        expandLabel: 'Show Filters',
        collapseLabel: 'Hide Filters'
      })
      : { expanded: Boolean(state.historyFiltersExpanded), showBadgeDot: hasActive && !state.historyFiltersExpanded, ariaLabel: state.historyFiltersExpanded ? 'Hide Filters' : 'Show Filters', ariaExpanded: state.historyFiltersExpanded ? 'true' : 'false' };
    applyPanelToggleUi('#btnHistoryFiltersToggle', '#historyFiltersDot', ['#historySalesFiltersPanel', '#historyOrdersFiltersPanel'], meta);
  }

  function renderCustomerFilterChipsUi(summary) {
    const allBtn = $('#btnCustFilterAll');
    const dueBtn = $('#btnCustFilterDue');
    if (allBtn && summary) allBtn.textContent = `All (${summary.totalCount})`;
    if (dueBtn && summary) dueBtn.textContent = `Due (${summary.dueCount})`;
    document.querySelectorAll('.cust-filter-chip').forEach(btn => {
      const active = (btn.dataset.filter || 'ALL') === (state.customerFilterMode || 'ALL');
      btn.className = active
        ? 'cust-filter-chip px-3 py-1 rounded-full text-xs font-bold bg-[#8B1527] text-white'
        : 'cust-filter-chip px-3 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200';
    });
  }

  function closeAllCustomerOverflowMenus() {
    state.openCustomerOverflowId = null;
    document.querySelectorAll('.cust-overflow-menu').forEach(menu => menu.classList.add('hidden'));
  }

  function renderCustomerList() {
    const container = $('#customerListContainer');
    if (!container) return;
    updateLedgerTabCounts();
    state.openCustomerOverflowId = null;

    const allCustomers = DB.getAllCustomers();
    const summary = LedgerLogic ? LedgerLogic.computeCustomersSummary(allCustomers) : {
      totalCount: allCustomers.length,
      dueCount: allCustomers.filter(c => (Number(c.outstandingBalance) || 0) > 0.009).length,
      totalBilled: allCustomers.reduce((s, c) => s + (Number(c.totalPurchased) || 0), 0),
      totalDue: allCustomers.reduce((s, c) => s + Math.max(0, Number(c.outstandingBalance) || 0), 0)
    };
    if ($('#custKpiCountLabel')) $('#custKpiCountLabel').textContent = `Customers (${summary.totalCount})`;
    if ($('#custKpiDueCount')) $('#custKpiDueCount').textContent = `${summary.dueCount} Due`;
    if ($('#custKpiBilled')) $('#custKpiBilled').textContent = formatInr(summary.totalBilled);
    if ($('#custKpiBalanceDue')) $('#custKpiBalanceDue').textContent = formatInr(summary.totalDue);
    renderCustomerFilterChipsUi(summary);
    updateCustomersPanelUi();

    const q = String($('#customerSearchInput')?.value || '').trim();
    const list = LedgerLogic
      ? LedgerLogic.filterCustomers(allCustomers, q, state.customerFilterMode)
      : allCustomers.filter(c => {
        if (state.customerFilterMode === 'DUE' && (Number(c.outstandingBalance) || 0) <= 0.009) return false;
        if (!q) return true;
        const ql = q.toLowerCase();
        return String(c.name || '').toLowerCase().includes(ql) ||
          String(c.phoneNumber || '').toLowerCase().includes(ql) ||
          String(c.address || '').toLowerCase().includes(ql);
      });

    container.innerHTML = '';
    if (list.length === 0) {
      container.innerHTML = `
        <div class="text-center py-10 text-gray-500 text-xs border border-dashed border-gray-300 rounded-xl bg-gray-50/50">
          ${allCustomers.length === 0
            ? 'No customers saved in Ledger yet. Tap "+ Add Customer" or "+ Add" on a bill.'
            : 'No customers match your filter.'}
        </div>
      `;
      return;
    }

    list.forEach(cust => {
      const due = Number(cust.outstandingBalance) || 0;
      const hasDue = due > 0.009;
      const purchased = Number(cust.totalPurchased) || 0;
      const displayName = String(cust.name || '').trim() || 'Unnamed Customer';
      const contactLine = [cust.phoneNumber, cust.address].map(v => String(v || '').trim()).filter(Boolean).join(' • ');
      const displayNote = CustomerUtils ? CustomerUtils.customerDisplayNote(cust) : null;

      const card = document.createElement('div');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.className = `relative p-3.5 min-h-[64px] rounded-xl border border-[#E2D9D0] ${hasDue ? 'border-l-4 border-l-[#C62828]' : ''} bg-[#FFFDF9] hover:border-[#8B1527]/50 transition-colors cursor-pointer flex items-start gap-3`;
      card.innerHTML = `
        <div class="cust-card-avatar shrink-0"></div>
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="font-bold text-sm text-[#1F1A1C] leading-snug line-clamp-2">${escapeHtml(displayName)}</div>
              ${contactLine ? `<div class="text-xs text-[#6B5F63] truncate mt-0.5">${escapeHtml(contactLine)}</div>` : ''}
            </div>
            <div class="relative shrink-0 -mr-2 -mt-2">
              <button type="button" class="btn-cust-more w-11 h-11 rounded-full hover:bg-gray-100 text-[#6B5F63] flex items-center justify-center transition-colors" aria-label="More Options" aria-haspopup="menu" aria-expanded="false">
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
              </button>
              <div class="cust-overflow-menu hidden absolute right-0 top-10 z-20 min-w-[164px] bg-[#FFFDF9] border border-[#E2D9D0] rounded-xl shadow-lg p-1" role="menu">
                <button type="button" class="btn-cust-delete w-full min-h-[44px] px-3 py-2 rounded-lg hover:bg-[#FFF1F2] text-[#C62828] text-xs font-bold flex items-center gap-2 text-left" role="menuitem">
                  <svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
                  <span>Delete Customer</span>
                </button>
              </div>
            </div>
          </div>
          ${displayNote !== null ? `
            <div class="flex items-center gap-1 text-[11px] text-[#6B5F63] min-w-0">
              <svg class="w-3.5 h-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3z"/><path d="M15 3v6h6"/></svg>
              <span class="truncate">${escapeHtml(displayNote)}</span>
            </div>` : ''}
          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            ${buildStatusPillHtml({ hasDue })}
            ${hasDue
              ? `<span class="text-xs font-bold font-mono text-[#C62828]">${escapeHtml(formatInr(due))}</span>${purchased > 0.009 ? `<span class="text-[11px] font-mono text-[#6B5F63]">Total: ${escapeHtml(formatInr(purchased))}</span>` : ''}`
              : `<span class="text-xs font-bold font-mono text-[#1B6B3A]">Total: ${escapeHtml(formatInr(purchased))}</span>`
            }
          </div>
        </div>
      `;

      const avatarEl = card.querySelector('.cust-card-avatar');
      hydrateCustomerAvatarEl(avatarEl, cust, 36);

      card.addEventListener('click', () => {
        closeAllCustomerOverflowMenus();
        openCustomerProfileModal(cust.id);
      });
      card.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('.btn-cust-more') && !e.target.closest('.cust-overflow-menu')) {
          e.preventDefault();
          closeAllCustomerOverflowMenus();
          openCustomerProfileModal(cust.id);
        }
      });

      const moreBtn = card.querySelector('.btn-cust-more');
      const menuEl = card.querySelector('.cust-overflow-menu');
      moreBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = !menuEl.classList.contains('hidden');
        closeAllCustomerOverflowMenus();
        if (!isOpen) {
          state.openCustomerOverflowId = cust.id;
          menuEl.classList.remove('hidden');
          moreBtn.setAttribute('aria-expanded', 'true');
        } else {
          moreBtn.setAttribute('aria-expanded', 'false');
        }
      });

      const delBtn = card.querySelector('.btn-cust-delete');
      delBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        closeAllCustomerOverflowMenus();
        confirmDeleteCustomer(cust);
      });

      container.appendChild(card);
    });
  }

  function confirmDeleteCustomer(cust) {
    const label = String(cust?.name || '').trim() || 'Unnamed Customer';
    showConfirmDialog({
      title: 'Delete Customer Profile?',
      message: `Remove "${label}" from the Ledger? Existing cash memos will NOT be deleted.`,
      okLabel: 'Delete',
      okClass: 'bg-[#C62828] text-white',
      onConfirm: async () => {
        await DB.deleteCustomer(cust.id);
        if (String(state.activeProfileCustomerId || '') === String(cust.id)) {
          closeCustomerProfileAndClearDrafts();
        } else if (DraftStore) {
          const bp = DraftStore.read(getBillPaymentDraftKey());
          if (bp && String(bp.customerId) === String(cust.id)) clearBillPaymentDraft();
          const pp = DraftStore.read(getPendingPhotoDraftKey());
          if (pp && String(pp.customerId) === String(cust.id)) clearPendingPhotoDraft();
        }
        renderCustomerList();
        refreshCustomerLedgerIndicator();
        showToast(`Deleted "${label}" from Ledger`, 'info');
      }
    });
  }

  function openCustomerFormModal(customer = null) {
    state.editingCustomerId = customer ? customer.id : null;
    $('#customerFormTitle').textContent = customer ? 'Edit Customer' : 'Add Customer';
    $('#custFormName').value = customer ? (customer.name || '') : '';
    $('#custFormPhone').value = customer ? (customer.phoneNumber || '') : '';
    $('#custFormAddress').value = customer ? (customer.address || '') : '';
    state.customerFormBaseline = {
      editingCustomerId: state.editingCustomerId,
      name: $('#custFormName').value,
      phone: $('#custFormPhone').value,
      address: $('#custFormAddress').value
    };
    $('#btnSaveCustomerForm').disabled = !String($('#custFormName').value).trim();
    openModal('customerFormModal');
    setTimeout(() => $('#custFormName').focus(), 40);
  }

  async function submitCustomerForm() {
    if (state.isSubmittingCustomer || (saveCustomerGuard && saveCustomerGuard.isBusy())) return;
    const name = String($('#custFormName').value || '').trim();
    const phone = String($('#custFormPhone').value || '').trim();
    const address = String($('#custFormAddress').value || '').trim();
    if (!name) {
      showToast('Customer name is required', 'error');
      return;
    }

    const runSubmit = async () => {
      state.isSubmittingCustomer = true;
      setButtonsBusy(['#btnSaveCustomerForm'], true);
      try {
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

        if (DraftStore) DraftStore.clear(DraftStore.KEYS.CUSTOMER_FORM);
        state.customerFormBaseline = null;
        closeModal('customerFormModal');
        renderCustomerList();
        refreshCustomerLedgerIndicator();
        if (state.activeProfileCustomerId) {
          openCustomerProfileModal(state.activeProfileCustomerId, false);
        }
      } finally {
        state.isSubmittingCustomer = false;
        setButtonsBusy(['#btnSaveCustomerForm'], false);
      }
    };
    return saveCustomerGuard ? saveCustomerGuard.run(runSubmit) : runSubmit();
  }

  function getPaymentsForCustomer(cust) {
    if (!cust) return [];
    const allPayments = DB.getAllPayments ? DB.getAllPayments() : [];
    if (LedgerMod) return LedgerMod.filterPaymentsForCustomer(cust, allPayments);
    return LedgerLogic
      ? LedgerLogic.filterPaymentsForCustomer(cust, allPayments)
      : allPayments.filter(p => String(p.customerId || '') === String(cust.id));
  }

  function renderProfilePaymentsSection(cust, custBills) {
    const toggleBtn = $('#btnProfilePaymentsToggle');
    const heading = $('#profilePaymentsHeading');
    const chevron = $('#profilePaymentsChevron');
    const wrap = $('#profilePaymentsListWrap');
    const custPayments = getPaymentsForCustomer(cust);
    const billsById = new Map(custBills.map(b => [String(b.id), b]));

    if (heading) heading.textContent = `Payments (${custPayments.length})`;
    if (chevron) chevron.textContent = state.profilePaymentsExpanded ? '▾' : '▸';
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', state.profilePaymentsExpanded ? 'true' : 'false');
      toggleBtn.setAttribute('aria-label', state.profilePaymentsExpanded ? 'Collapse Payments' : 'Expand Payments');
    }
    if (!wrap) return;

    wrap.classList.toggle('hidden', !state.profilePaymentsExpanded);
    if (!state.profilePaymentsExpanded) return;

    wrap.innerHTML = '';
    if (custPayments.length === 0) {
      wrap.innerHTML = `<div class="text-xs text-[#6B5F63] py-1">No standalone payments recorded yet.</div>`;
      return;
    }

    const custLabel = String(cust.name || '').trim() || 'this customer';
    custPayments.forEach(payment => {
      const covered = LedgerLogic
        ? LedgerLogic.mapPaymentCoveredMemos(payment, billsById)
        : [];
      const card = document.createElement('div');
      card.className = 'bg-white border border-[#E2D9D0] rounded-lg px-3 py-2 flex items-center justify-between gap-2';
      card.innerHTML = `
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="text-xs font-mono font-bold text-[#1B6B3A]">
            ${escapeHtml(formatInr(payment.amount))}  •  ${escapeHtml(payment.method || 'Cash')}  •  ${escapeHtml(payment.date || '')}
          </div>
          ${covered.length > 0 ? `<div class="text-[11px] text-[#6B5F63]">Applied to: ${escapeHtml(covered.join(', '))}</div>` : ''}
          ${payment.note ? `<div class="text-[11px] text-[#6B5F63]">${escapeHtml(payment.note)}</div>` : ''}
        </div>
        <button type="button" class="btn-del-payment w-11 h-11 -mr-1.5 text-[#C62828] hover:bg-red-50 rounded-full flex items-center justify-center shrink-0" title="Delete Payment" aria-label="Delete Payment">
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
        </button>
      `;

      card.querySelector('.btn-del-payment')?.addEventListener('click', () => {
        showConfirmDialog({
          title: 'Delete Payment?',
          message: `Remove ${formatInr(payment.amount)} (${payment.method || 'Cash'} on ${payment.date || ''}) and recalculate ${custLabel}'s balance?`,
          okLabel: 'Delete',
          okClass: 'bg-[#C62828] text-white',
          onConfirm: async () => {
            try {
              await DB.deletePayment(payment.id);
              renderCustomerList();
              refreshCustomerLedgerIndicator();
              if (state.currentView === 'history') renderHistoryView();
              openCustomerProfileModal(cust.id, false);
              showToast('Payment deleted and balance updated', 'info');
            } catch (e) {
              showToast(`Delete payment failed: ${e.message}`, 'error');
            }
          }
        });
      });

      wrap.appendChild(card);
    });
  }

  function restoreCustomerProfileOverlaysFromDrafts(cust, custBills, targets) {
    if (!DraftStore || !cust) return;
    const billPayDraft = DraftStore.read(getBillPaymentDraftKey());
    if (billPayDraft && String(billPayDraft.customerId) === String(cust.id)) {
      const targetBill = (custBills || []).find(b => String(b.id) === String(billPayDraft.billId));
      const isActivelyDue = Boolean(
        targetBill &&
        !(targets && targets[targetBill.id]) &&
        Domain.hasEffectivePendingDue(Domain.withEffectiveAmounts(targetBill))
      );
      if (isActivelyDue) {
        openBillPaymentDialog(cust, targetBill, billPayDraft);
        return;
      }
      clearBillPaymentDraft();
    }

    const pendingPhotoDraft = DraftStore.read(getPendingPhotoDraftKey());
    if (pendingPhotoDraft && String(pendingPhotoDraft.customerId) === String(cust.id)) {
      if (pendingPhotoDraft.showRemoveConfirm) {
        const hasPhoto = DB.getCustomerPhotoUpdatedAt ? DB.getCustomerPhotoUpdatedAt(cust.id) > 0 : false;
        if (hasPhoto) {
          openRemoveCustomerPhotoConfirm(cust);
        } else {
          clearPendingPhotoDraft();
        }
      } else if (pendingPhotoDraft.previewBase64) {
        const valid = PhotoCodec && PhotoCodec.decodeValidSyncedPhotoBytes
          ? PhotoCodec.decodeValidSyncedPhotoBytes(pendingPhotoDraft.previewBase64)
          : null;
        if (valid) {
          openCustomerPhotoPreviewModal(cust.id, pendingPhotoDraft.previewBase64);
        } else {
          clearPendingPhotoDraft();
        }
      }
    }
  }

  function openCustomerProfileModal(customerId, resetPaymentsAccordion = null) {
    const cust = DB.getAllCustomers().find(c => String(c.id) === String(customerId));
    if (!cust) {
      if (String(state.activeProfileCustomerId || '') === String(customerId)) {
        closeCustomerProfileAndClearDrafts();
      }
      return;
    }
    const profileModalEl = $('#customerProfileModal');
    const wasProfileOpen = Boolean(profileModalEl && !profileModalEl.classList.contains('hidden'));
    const isDifferentCustomer = String(state.activeProfileCustomerId || '') !== String(cust.id);
    if (resetPaymentsAccordion === true || (resetPaymentsAccordion === null && isDifferentCustomer)) {
      state.profilePaymentsExpanded = false;
    }
    state.activeProfileCustomerId = cust.id;
    scheduleSaveNavDraft();

    const due = Number(cust.outstandingBalance) || 0;
    const hasDue = due > 0.009;
    const displayName = String(cust.name || '').trim() || 'Unnamed Customer';
    const contactMeta = [cust.phoneNumber, cust.address].map(v => String(v || '').trim()).filter(Boolean).join(' • ');

    hydrateCustomerAvatarEl($('#btnProfileAvatar'), cust, 56);
    $('#profileCustName').textContent = displayName;
    const metaEl = $('#profileCustMeta');
    if (metaEl) {
      metaEl.textContent = contactMeta;
      metaEl.classList.toggle('hidden', !contactMeta);
    }

    applyStatusPillToEl($('#profileCustHeaderPill'), { hasDue });
    applyStatusPillToEl($('#profileSummaryPill'), { hasDue });

    const dispNote = CustomerUtils ? CustomerUtils.customerDisplayNote(cust) : null;
    const noteWrap = $('#profileCustHeaderNoteWrap');
    const noteEl = $('#profileCustHeaderNote');
    if (noteWrap && noteEl) {
      if (dispNote !== null) {
        noteEl.textContent = dispNote;
        noteWrap.classList.remove('hidden');
      } else {
        noteEl.textContent = '';
        noteWrap.classList.add('hidden');
      }
    }

    const dueEl = $('#profileCustDue');
    dueEl.textContent = formatInr(due);
    dueEl.className = hasDue
      ? 'text-2xl font-black font-mono text-[#C62828]'
      : 'text-2xl font-black font-mono text-[#1B6B3A]';

    if ($('#profileCustBilledVal')) $('#profileCustBilledVal').textContent = formatInr(cust.totalPurchased || 0);
    if ($('#profileCustPaidVal')) $('#profileCustPaidVal').textContent = formatInr(cust.totalPaid || 0);

    const custBills = getBillsForCustomer(cust);
    const targets = RollForward ? RollForward.computeForCustomer(custBills) : {};

    // Auto-close per-bill payment dialog if its target bill stopped being actively due
    if (state.billPayDialog && !state.billPayDialog.isSubmitting) {
      const activeBill = custBills.find(b => String(b.id) === String(state.billPayDialog.billId));
      const activeTarget = activeBill ? (targets[activeBill.id] || null) : null;
      const activePending = activeBill && !activeTarget && Domain.hasEffectivePendingDue(Domain.withEffectiveAmounts(activeBill));
      if (!activePending || String(state.billPayDialog.customerId) !== String(cust.id)) {
        closeModal('billPaymentModal');
        state.billPayDialog = null;
        clearBillPaymentDraft();
      }
    }

    renderProfilePaymentsSection(cust, custBills);

    $('#profileBillsHeading').textContent = `Billing History (${custBills.length})`;
    const listEl = $('#profileBillsList');
    listEl.innerHTML = '';

    if (custBills.length === 0) {
      listEl.innerHTML = `
        <div class="p-6 text-center text-xs text-[#6B5F63] bg-white rounded-xl border border-[#E2D9D0]">
          No past cash memos found for this customer.
        </div>
      `;
    } else {
      custBills.forEach(bill => {
        const eff = Domain.withEffectiveAmounts(bill);
        const totalPayable = Domain.round2((Number(eff.grandTotal) || 0) + (Number(eff.previousDues) || 0));
        const hasPendingDue = Domain.hasEffectivePendingDue(eff);
        const target = targets[bill.id] || null;
        const carriedToMemoNumber = target ? target.carriedByMemoNumber : null;
        const billDue = !target && hasPendingDue;

        const accentClass = target
          ? 'border-[#E2D9D0]'
          : (billDue ? 'border-[#E2D9D0] border-l-4 border-l-[#C62828]' : 'border-[#E2D9D0] border-l-4 border-l-[#1B6B3A]');

        const row = document.createElement('div');
        row.className = `bg-white border ${accentClass} rounded-xl p-3.5 space-y-2`;
        row.innerHTML = `
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="text-xs font-bold text-[#1F1A1C] flex flex-wrap items-center gap-1.5">
                <span>#${escapeHtml(bill.memoNumber)} • ${escapeHtml(bill.date)}</span>
                ${bill.isWholesale ? '<span class="px-1.5 py-0.5 text-[10px] rounded bg-[#E6F4EA] text-[#1B6B3A] font-semibold">Wholesale</span>' : ''}
              </div>
              <div class="text-[11px] font-mono mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[#6B5F63]">
                <span>Total: <strong class="text-[#1F1A1C]">${escapeHtml(formatInr(totalPayable))}</strong></span>
                <span class="text-[#1B6B3A] font-semibold">Paid: ${escapeHtml(formatInr(eff.paidAmount))}</span>
                ${target
                  ? `<span>Carried: ${escapeHtml(formatInr(eff.balanceDue))}</span>`
                  : `<span class="${billDue ? 'text-[#C62828] font-extrabold' : 'text-[#6B5F63]'}">Due: ${escapeHtml(formatInr(eff.balanceDue))}</span>`
                }
              </div>
              ${target ? `<div class="text-[11px] text-[#6B5F63] mt-0.5">Carried forward into #${escapeHtml(carriedToMemoNumber)}</div>` : ''}
            </div>
            ${buildStatusPillHtml({ hasDue: billDue, paidLabel: 'Paid', carriedToMemoNumber })}
          </div>
          <div class="flex items-center justify-between gap-2 pt-1 border-t border-[#F8F5F0]">
            <div>
              ${billDue ? `
                <button type="button" class="btn-prof-bill-pay w-12 h-12 -my-1.5 -ml-1 rounded-full flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-[#1B6B3A]" aria-label="Receive Payment" title="Receive Payment">
                  <span class="w-10 h-10 rounded-full bg-[#E6F4EA] hover:bg-[#1B6B3A] text-[#1B6B3A] hover:text-white flex items-center justify-center transition-colors">
                    <svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg>
                  </span>
                </button>` : ''}
            </div>
            <div class="flex items-center gap-0.5">
              <button type="button" class="btn-prof-bill-edit min-w-[44px] min-h-[44px] rounded-xl text-[#8B1527] hover:bg-[#FDF2F4] flex items-center justify-center transition-colors" aria-label="Edit Bill" title="Edit Bill">
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
              </button>
              <button type="button" class="btn-prof-bill-print min-w-[44px] min-h-[44px] rounded-xl text-amber-900 hover:bg-amber-50 flex items-center justify-center transition-colors" aria-label="Print Bill" title="Print Bill">
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>
              </button>
              <button type="button" class="btn-prof-bill-jpeg min-w-[44px] min-h-[44px] rounded-xl text-[#1F1A1C] hover:bg-gray-100 flex items-center justify-center transition-colors" aria-label="Share JPEG" title="Share JPEG">
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
              </button>
              <button type="button" class="btn-prof-bill-pdf min-w-[44px] min-h-[44px] rounded-xl text-[#1F1A1C] hover:bg-gray-100 flex items-center justify-center transition-colors" aria-label="Share PDF" title="Share PDF">
                <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
              </button>
            </div>
          </div>
        `;

        const payBtn = row.querySelector('.btn-prof-bill-pay');
        if (payBtn) {
          payBtn.addEventListener('click', () => openBillPaymentDialog(cust, eff));
        }
        row.querySelector('.btn-prof-bill-edit').addEventListener('click', () => {
          loadMemoIntoEditor(bill);
        });
        row.querySelector('.btn-prof-bill-print').addEventListener('click', () => {
          printMemoDocument(eff);
        });
        row.querySelector('.btn-prof-bill-jpeg').addEventListener('click', () => {
          exportBillJpegWithToast(eff);
        });
        row.querySelector('.btn-prof-bill-pdf').addEventListener('click', () => {
          exportBillPdfWithToast(eff);
        });

        listEl.appendChild(row);
      });
    }

    openModal('customerProfileModal');
    if (!wasProfileOpen) {
      restoreCustomerProfileOverlaysFromDrafts(cust, custBills, targets);
    }
  }

  function refreshOpenCustomerProfileIfAny() {
    const profileModal = $('#customerProfileModal');
    if (state.activeProfileCustomerId && profileModal && !profileModal.classList.contains('hidden')) {
      openCustomerProfileModal(state.activeProfileCustomerId, false);
    }
  }

  function renderBillPaymentDialogUi() {
    const d = state.billPayDialog;
    if (!d) return;
    const formatMoney = (amt) => formatInr(amt, true);
    const ps = CustomerUtils
      ? CustomerUtils.billPaymentState({
        effectiveDue: d.effectiveDue,
        amountText: d.amountText,
        customerName: d.customerName,
        formatMoney
      })
      : {
        entered: Number(d.amountText) || 0,
        isValid: Number(d.amountText) > 0.009 && Number(d.amountText) <= d.effectiveDue + 0.009,
        body: '',
        errorText: '',
        isError: false,
        isPartial: false
      };

    const titleEl = $('#billPayTitle');
    if (titleEl) titleEl.textContent = `Mark Bill #${d.billNumber} As Paid?`;
    const bodyEl = $('#billPayBody');
    if (bodyEl) bodyEl.textContent = ps.body;

    const inp = $('#billPayAmountInput');
    if (inp) {
      if (inp.value !== String(d.amountText)) {
        inp.value = String(d.amountText);
      }
      inp.disabled = Boolean(d.isSubmitting);
      inp.className = ps.isError
        ? 'w-full border border-[#C62828] rounded-xl px-3.5 py-2.5 min-h-[44px] font-mono font-bold text-base text-[#1F1A1C] bg-white focus:outline-none focus:ring-2 focus:ring-[#C62828]'
        : 'w-full border border-gray-300 rounded-xl px-3.5 py-2.5 min-h-[44px] font-mono font-bold text-base text-[#1F1A1C] bg-white focus:outline-none focus:ring-2 focus:ring-[#1B6B3A]';
    }

    const errEl = $('#billPayAmountError');
    if (errEl) {
      if (ps.isError && ps.errorText) {
        errEl.textContent = ps.errorText;
        errEl.classList.remove('hidden');
      } else {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }
    }

    const okBtn = $('#btnConfirmBillPay');
    if (okBtn) {
      okBtn.textContent = d.isSubmitting ? 'Saving…' : 'Confirm';
      okBtn.disabled = !ps.isValid || Boolean(d.isSubmitting);
    }
    const cancelBtn = $('#btnCancelBillPay');
    if (cancelBtn) cancelBtn.disabled = Boolean(d.isSubmitting);
    const closeBtn = $('#btnCloseBillPayModal');
    if (closeBtn) closeBtn.disabled = Boolean(d.isSubmitting);
  }

  function openBillPaymentDialog(cust, bill, restoredDraft = null) {
    if (!cust || !bill) return;
    const eff = Domain.withEffectiveAmounts(bill);
    const effDue = Domain.round2(Math.max(0, Number(eff.balanceDue) || 0));
    state.billPayDialog = {
      customerId: String(cust.id),
      billId: String(bill.id),
      billNumber: String(restoredDraft?.billNumber || bill.memoNumber || ''),
      effectiveDue: effDue,
      customerName: String(cust.name || ''),
      amountText: restoredDraft
        ? String(restoredDraft.amountText ?? '')
        : (CustomerUtils ? CustomerUtils.formatTwoDecimalAmount(effDue) : String(effDue)),
      pendingPaymentId: String(restoredDraft?.pendingPaymentId || (CustomerUtils ? CustomerUtils.newPaymentId() : Domain.newId('pay'))),
      isSubmitting: false
    };
    renderBillPaymentDialogUi();
    openModal('billPaymentModal');
    if (!restoredDraft) scheduleSaveBillPaymentDraft();
    setTimeout(() => {
      const inp = $('#billPayAmountInput');
      if (inp && !$('#billPaymentModal')?.classList.contains('hidden')) {
        inp.focus();
        inp.select();
      }
    }, 40);
  }

  async function submitBillPaymentDialog() {
    const d = state.billPayDialog;
    if (!d || d.isSubmitting) return;
    const formatMoney = (amt) => formatInr(amt, true);
    const ps = CustomerUtils.billPaymentState({
      effectiveDue: d.effectiveDue,
      amountText: d.amountText,
      customerName: d.customerName,
      formatMoney
    });
    if (!ps.isValid) {
      renderBillPaymentDialogUi();
      return;
    }

    d.isSubmitting = true;
    renderBillPaymentDialogUi();
    try {
      const todayStr = Domain.DateUtils.todayDdMmYyyy();
      const res = await DB.receivePayment(d.customerId, {
        amount: ps.entered,
        method: 'Cash',
        date: todayStr,
        note: '',
        selectedMemoIds: [d.billId],
        paymentId: d.pendingPaymentId
      });
      const paymentId = res?.payment?.id || d.pendingPaymentId;
      const custId = d.customerId;
      const snackMessage = CustomerUtils.billPaymentSnackbar({
        amount: ps.entered,
        isPartial: ps.isPartial,
        billNumber: d.billNumber,
        formatMoney
      });

      closeModal('billPaymentModal');
      clearBillPaymentDraft();
      state.billPayDialog = null;

      renderCustomerList();
      refreshCustomerLedgerIndicator();
      if (state.currentView === 'history') renderHistoryView();
      if (String(state.activeProfileCustomerId || '') === String(custId)) {
        openCustomerProfileModal(custId, false);
      }

      showProfileSnackbar(snackMessage, 'Undo', async () => {
        if (undoPaymentInFlight) return;
        undoPaymentInFlight = true;
        try {
          await DB.deletePayment(paymentId);
          renderCustomerList();
          refreshCustomerLedgerIndicator();
          if (state.currentView === 'history') renderHistoryView();
          if (String(state.activeProfileCustomerId || '') === String(custId)) {
            openCustomerProfileModal(custId, false);
          }
          showProfileSnackbar('Payment undone.');
        } catch (_undoErr) {
          showProfileSnackbar('Could not undo payment.');
        } finally {
          undoPaymentInFlight = false;
        }
      }, 10000);
    } catch (e) {
      d.isSubmitting = false;
      renderBillPaymentDialogUi();
      showProfileSnackbar((e && e.message) ? e.message : 'Could not record payment.');
    }
  }

  function openCustomerPhotoSheet(customerId = null) {
    if (state.isProcessingProfilePhoto || state.isSavingProfilePhoto) return;
    const cid = String(customerId || state.activeProfileCustomerId || '');
    if (!cid) return;
    const hasPhoto = DB.getCustomerPhotoUpdatedAt ? DB.getCustomerPhotoUpdatedAt(cid) > 0 : false;
    const removeBtn = $('#btnPhotoRemove');
    if (removeBtn) removeBtn.classList.toggle('hidden', !hasPhoto);
    openModal('customerPhotoSheetModal');
  }

  function openCustomerPhotoPreviewModal(customerId, previewBase64) {
    if (!customerId || !previewBase64) return;
    state.pendingCustomerPhoto = {
      customerId: String(customerId),
      base64: String(previewBase64),
      showRemoveConfirm: false
    };
    state.isSavingProfilePhoto = false;
    const useBtn = $('#btnConfirmUsePhoto');
    const cancelBtn = $('#btnPhotoPreviewCancel');
    const anotherBtn = $('#btnPhotoChooseAnother');
    if (cancelBtn) cancelBtn.disabled = false;
    if (anotherBtn) anotherBtn.disabled = false;
    if (useBtn) useBtn.disabled = true;

    const img = $('#custPhotoPreviewImg');
    if (img) {
      img.onload = () => {
        if (!state.isSavingProfilePhoto && useBtn) useBtn.disabled = false;
      };
      img.onerror = () => {
        closeModal('customerPhotoPreviewModal');
        clearPendingPhotoDraft();
        showProfileSnackbar('Could not read selected image. Try another photo.');
      };
      img.src = 'data:image/jpeg;base64,' + previewBase64;
      if (img.complete && img.naturalWidth > 0 && useBtn) {
        useBtn.disabled = false;
      }
    }
    openModal('customerPhotoPreviewModal');
  }

  async function handleCustomerPhotoFilePicked(file) {
    if (!file || state.isProcessingProfilePhoto) return;
    const targetCustId = String(state.activeProfileCustomerId || '');
    if (!targetCustId) return;
    closeModal('customerPhotoSheetModal');
    state.isProcessingProfilePhoto = true;
    $('#profileAvatarSpinner')?.classList.remove('hidden');
    try {
      const bytes = await PhotoCodec.processImage(file);
      const base64 = PhotoCodec.encodeBase64(bytes);
      if (String(state.activeProfileCustomerId || '') !== targetCustId) return;
      openCustomerPhotoPreviewModal(targetCustId, base64);
      savePendingPhotoDraftNow();
    } catch (_err) {
      clearPendingPhotoDraft();
      showProfileSnackbar('Could not read selected image. Try another photo.');
    } finally {
      state.isProcessingProfilePhoto = false;
      $('#profileAvatarSpinner')?.classList.add('hidden');
    }
  }

  async function confirmUseCustomerPhoto() {
    if (state.isSavingProfilePhoto) return;
    const p = state.pendingCustomerPhoto;
    if (!p || !p.customerId || !p.base64) return;
    const bytes = PhotoCodec.decodeValidSyncedPhotoBytes(p.base64);
    if (!bytes) {
      clearPendingPhotoDraft();
      closeModal('customerPhotoPreviewModal');
      showProfileSnackbar('Could not read selected image. Try another photo.');
      return;
    }

    state.isSavingProfilePhoto = true;
    const useBtn = $('#btnConfirmUsePhoto');
    const cancelBtn = $('#btnPhotoPreviewCancel');
    const anotherBtn = $('#btnPhotoChooseAnother');
    if (useBtn) useBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    if (anotherBtn) anotherBtn.disabled = true;
    $('#profileAvatarSpinner')?.classList.remove('hidden');

    try {
      await DB.setCustomerPhoto(p.customerId, bytes);
      const savedCustId = p.customerId;
      clearPendingPhotoDraft();
      closeModal('customerPhotoPreviewModal');
      renderCustomerList();
      refreshCustomerLedgerIndicator();
      if (String(state.activeProfileCustomerId || '') === String(savedCustId)) {
        openCustomerProfileModal(savedCustId, false);
      }
      showProfileSnackbar('Customer photo saved.');
    } catch (_err) {
      showProfileSnackbar('Could not save customer photo.');
    } finally {
      state.isSavingProfilePhoto = false;
      $('#profileAvatarSpinner')?.classList.add('hidden');
      if (useBtn) useBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = false;
      if (anotherBtn) anotherBtn.disabled = false;
    }
  }

  function openRemoveCustomerPhotoConfirm(cust) {
    if (!cust) return;
    closeModal('customerPhotoSheetModal');
    state.pendingCustomerPhoto = {
      customerId: String(cust.id),
      base64: '',
      showRemoveConfirm: true
    };
    savePendingPhotoDraftNow();
    const label = (cust.name && cust.name.trim()) ? cust.name.trim() : 'this customer';
    showConfirmDialog({
      title: 'Remove Customer Photo?',
      message: `Removes the saved photo for ${label} and returns to initials.`,
      okLabel: 'Remove',
      okClass: 'bg-[#C62828] text-white',
      onConfirm: async () => {
        try {
          await DB.removeCustomerPhoto(cust.id);
          clearPendingPhotoDraft();
          renderCustomerList();
          refreshCustomerLedgerIndicator();
          if (String(state.activeProfileCustomerId || '') === String(cust.id)) {
            openCustomerProfileModal(cust.id, false);
          }
          showProfileSnackbar('Customer photo removed.');
        } catch (_err) {
          clearPendingPhotoDraft();
          showProfileSnackbar('Could not remove customer photo.');
        }
      },
      onCancel: () => {
        clearPendingPhotoDraft();
      }
    });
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
    updatePlantRatesPanelUi();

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
          scheduleSavePlantRateFormDraft();
        });
        chipsEl.appendChild(cBtn);
      });
    }

    updatePlantRateDialogValidation();
    state.plantRateFormBaseline = getPlantRateFormCurrentValues();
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
    if (DraftStore) DraftStore.clear(DraftStore.KEYS.PLANT_RATE_FORM);
    closeModal('plantRateDialogModal');
    state.editingRateId = null;
    state.plantRateFormBaseline = null;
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
    scheduleSaveRateImportDialogDraft();
    setTimeout(() => $('#ratePasteTextarea')?.focus(), 40);
  }

  function getRateReviewStatusBadgeHtml(classifiedRow) {
    const toneMap = {
      red: 'bg-[#C62828] text-white',
      amber: 'bg-amber-100 text-amber-900',
      green: 'bg-[#E6F4EA] text-[#1B6B3A]',
      maroon: 'bg-[#FDF2F4] text-[#8B1527]',
      muted: 'bg-[#F8F5F0] text-[#6B5F63]'
    };
    const cls = toneMap[classifiedRow.tone] || toneMap.muted;
    return `<span class="inline-block px-2 py-0.5 rounded-md text-[11px] font-bold ${cls}">${escapeHtml(classifiedRow.statusLabel)}</span>`;
  }

  function renderRateReviewPhotoStrip() {
    const wrap = $('#rateReviewPhotoWrap');
    const thumb = $('#rateReviewPhotoThumb');
    const full = $('#rateReviewPhotoFull');
    const label = $('#rateReviewPhotoToggleLabel');
    const chev = $('#rateReviewPhotoChevron');
    if (!wrap) return;
    if (!state.rateReviewImageUrl) {
      wrap.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    if (thumb) thumb.src = state.rateReviewImageUrl;
    if (full) {
      full.src = state.rateReviewImageUrl;
      full.classList.toggle('hidden', !state.rateReviewShowPhoto);
    }
    if (label) {
      label.textContent = state.rateReviewShowPhoto ? 'Hide photo preview' : 'Tap photo to compare digits';
    }
    if (chev) {
      chev.textContent = state.rateReviewShowPhoto ? '▴' : '▾';
    }
  }

  function syncRateReviewPolicyUi() {
    const moreWrap = $('#rateReviewMoreOptionsWrap');
    if (moreWrap) {
      moreWrap.classList.toggle('hidden', state.rateReviewSource !== 'file');
    }
    document.querySelectorAll('input[name="rateImportPolicy"]').forEach(r => {
      r.checked = r.value === state.rateReviewPolicy;
    });
  }

  function openRateImportReviewModal(parsedEntries, options = {}) {
    if (!parsedEntries || parsedEntries.length === 0) {
      showToast('No valid plant rates found to review', 'error');
      return;
    }
    const LedgerLogic = window.CashmemoLedgerLogic;
    state.rateReviewItems = LedgerLogic
      ? LedgerLogic.buildRateReviewRows(parsedEntries, DB.getAllRates())
      : parsedEntries.map((e, idx) => ({
        id: 'rr_' + idx,
        selected: true,
        name: String(e.name || '').trim(),
        category: String(e.category || '').trim(),
        retailPrice: Domain.round2(Math.max(0, Number(e.retailPrice) || 0)),
        wholesalePrice: Domain.round2(Math.max(0, Number(e.wholesalePrice) || 0))
      }));
    state.rateReviewPolicy = 'ADD_NEW_AND_UPDATE_EXISTING';
    state.rateReviewSource = options.source || 'file';
    state.rateReviewImageUrl = options.imageUrl || '';
    state.rateReviewShowPhoto = false;
    const moreDetails = $('#rateReviewMoreOptionsWrap');
    if (moreDetails && 'open' in moreDetails) moreDetails.open = false;
    syncRateReviewPolicyUi();
    renderRateReviewPhotoStrip();
    renderRateImportReviewList();
    openModal('rateImportReviewModal');
    scheduleSaveRateImportDialogDraft();
  }

  function updateRateImportReviewSummary() {
    const LedgerLogic = window.CashmemoLedgerLogic;
    const existing = DB.getAllRates();
    const res = LedgerLogic
      ? LedgerLogic.classifyRateReviewRows(state.rateReviewItems, existing)
      : { rows: [], newCount: 0, updateCount: 0, needCheckCount: 0, selectedCount: 0 };

    const parts = [`${res.newCount} new`, `${res.updateCount} update`];
    if (res.needCheckCount > 0) parts.push(`${res.needCheckCount} need checking`);
    const summaryEl = $('#rateImportSummaryText');
    if (summaryEl) summaryEl.textContent = parts.join(' • ');

    const countEl = $('#rateImportSelectedCount');
    if (countEl) countEl.textContent = `${res.selectedCount} of ${state.rateReviewItems.length} selected`;

    const btn = $('#btnConfirmRateImport');
    if (btn) {
      btn.disabled = res.selectedCount === 0;
      btn.textContent = `Save ${res.selectedCount} Plants`;
    }

    const rowCards = document.querySelectorAll('#rateImportPreviewList .rate-review-row-card');
    res.rows.forEach((cr, idx) => {
      const card = rowCards[idx];
      if (!card) return;
      const badgeHost = card.querySelector('.rev-rate-status');
      if (badgeHost) badgeHost.innerHTML = getRateReviewStatusBadgeHtml(cr);
      const chk = card.querySelector('.rev-rate-chk');
      if (chk) {
        chk.disabled = !cr.canSelect;
        if (!cr.canSelect) chk.checked = false;
      }
      card.classList.toggle('border-red-300', !cr.canSelect);
      card.classList.toggle('border-[#E2D9D0]', cr.canSelect);
    });
    scheduleSaveRateImportDialogDraft();
    return res;
  }

  function renderRateImportReviewList() {
    const container = $('#rateImportPreviewList');
    if (!container) return;
    container.innerHTML = '';
    const LedgerLogic = window.CashmemoLedgerLogic;
    const classified = LedgerLogic
      ? LedgerLogic.classifyRateReviewRows(state.rateReviewItems, DB.getAllRates())
      : { rows: [] };

    state.rateReviewItems.forEach((item, idx) => {
      const cr = classified.rows[idx] || { canSelect: true, statusLabel: 'New', tone: 'green' };
      const row = document.createElement('div');
      row.className = `rate-review-row-card bg-white border ${cr.canSelect ? 'border-[#E2D9D0]' : 'border-red-300'} rounded-xl p-2.5 space-y-2 text-xs`;
      row.innerHTML = `
        <div class="flex flex-wrap items-center gap-2">
          <input type="checkbox" data-idx="${idx}" class="rev-rate-chk rounded text-[#8B1527]" ${item.selected && cr.canSelect ? 'checked' : ''} ${cr.canSelect ? '' : 'disabled'} />
          <input type="text" data-idx="${idx}" class="rev-rate-name flex-1 min-w-[140px] border border-gray-300 rounded-lg px-2 py-1 font-bold" value="${escapeHtml(item.name)}" placeholder="Plant Name" />
          <input type="text" data-idx="${idx}" class="rev-rate-cat w-28 border border-gray-300 rounded-lg px-2 py-1" value="${escapeHtml(item.category)}" placeholder="Category" />
          <div class="flex items-center gap-1 font-mono">
            <span class="text-[10px] font-bold text-[#1B6B3A]">W:</span>
            <input type="number" step="any" min="0" data-idx="${idx}" class="rev-rate-wh w-20 border border-gray-300 rounded-lg px-2 py-1 text-right font-bold" value="${item.wholesalePrice > 0 ? escapeHtml(item.wholesalePrice) : ''}" placeholder="0" />
          </div>
          <div class="flex items-center gap-1 font-mono">
            <span class="text-[10px] font-bold text-[#8B1527]">R:</span>
            <input type="number" step="any" min="0" data-idx="${idx}" class="rev-rate-ret w-20 border border-gray-300 rounded-lg px-2 py-1 text-right font-bold" value="${item.retailPrice > 0 ? escapeHtml(item.retailPrice) : ''}" placeholder="0" />
          </div>
        </div>
        <div class="rev-rate-status pl-6">${getRateReviewStatusBadgeHtml(cr)}</div>
      `;
      container.appendChild(row);
    });

    container.querySelectorAll('.rev-rate-chk').forEach(chk => {
      chk.addEventListener('change', (e) => {
        const idx = Number(e.target.dataset.idx);
        state.rateReviewItems[idx].selected = e.target.checked;
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-name').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const it = state.rateReviewItems[idx];
        it.name = e.target.value.trim();
        if (it.name && (it.retailPrice > 0 || it.wholesalePrice > 0)) {
          it.selected = true;
          const chk = inp.closest('.rate-review-row-card')?.querySelector('.rev-rate-chk');
          if (chk) chk.checked = true;
        }
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-cat').forEach(inp => {
      inp.addEventListener('input', (e) => {
        state.rateReviewItems[Number(e.target.dataset.idx)].category = e.target.value.trim();
      });
    });
    container.querySelectorAll('.rev-rate-ret').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const it = state.rateReviewItems[idx];
        it.retailPrice = Math.max(0, Number(e.target.value) || 0);
        if (it.name && (it.retailPrice > 0 || it.wholesalePrice > 0)) {
          it.selected = true;
          const chk = inp.closest('.rate-review-row-card')?.querySelector('.rev-rate-chk');
          if (chk) chk.checked = true;
        }
        updateRateImportReviewSummary();
      });
    });
    container.querySelectorAll('.rev-rate-wh').forEach(inp => {
      inp.addEventListener('input', (e) => {
        const idx = Number(e.target.dataset.idx);
        const it = state.rateReviewItems[idx];
        it.wholesalePrice = Math.max(0, Number(e.target.value) || 0);
        if (it.name && (it.retailPrice > 0 || it.wholesalePrice > 0)) {
          it.selected = true;
          const chk = inp.closest('.rate-review-row-card')?.querySelector('.rev-rate-chk');
          if (chk) chk.checked = true;
        }
        updateRateImportReviewSummary();
      });
    });

    updateRateImportReviewSummary();
  }

  async function confirmRateImportReview() {
    const selected = state.rateReviewItems
      .filter(it => it.selected && String(it.name || '').trim() && (it.retailPrice > 0 || it.wholesalePrice > 0))
      .map(it => ({
        name: String(it.name).trim(),
        category: String(it.category || '').trim(),
        retailPrice: Domain.round2(it.retailPrice),
        wholesalePrice: Domain.round2(it.wholesalePrice > 0 ? it.wholesalePrice : it.retailPrice)
      }));
    if (selected.length === 0) return;
    const res = await DB.importPlantRates(selected, state.rateReviewPolicy);
    if (DraftStore) DraftStore.clear(DraftStore.KEYS.RATE_IMPORT_DIALOG);
    state.rateReviewItems = [];
    closeModal('rateImportReviewModal');
    renderRatesList();
    renderItemsTable();
    recalculateTotalsAndRender();
    showToast(`Imported: ${res.added || 0} added, ${res.updated || 0} updated`, 'success');
  }

  function openHistoryView() {
    switchView('history');
  }

  function parseDdMmYyyySortKey(dateStr) {
    const m = String(dateStr || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!m) return 0;
    const dd = parseInt(m[1], 10) || 0;
    const mm = parseInt(m[2], 10) || 0;
    const yyyy = parseInt(m[3], 10) || 0;
    return yyyy * 10000 + mm * 100 + dd;
  }

  function isoDateToDdMmYyyy(iso) {
    const m = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return `${m[3]}/${m[2]}/${m[1]}`;
  }

  function buildBillShareSummaryText(memo) {
    if (EditorLogic) {
      return EditorLogic.buildShareSummaryText(memo, DB.getBusinessProfile());
    }
    const due = Number(memo.balanceDue) || 0;
    const lines = [
      `Memo #${memo.memoNumber || ''} (${memo.date || ''})`,
      memo.customerName ? `Customer: ${memo.customerName}` : '',
      memo.customerMobile ? `Mobile: ${memo.customerMobile}` : '',
      ...(Array.isArray(memo.items) ? memo.items : []).map((it, i) => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        const amt = Number(it.amount) || Domain.round2(q * r);
        return `${i + 1}. ${it.description || ''} (${q} × ₹${r} = ₹${amt})`;
      }),
      `Grand Total: ${formatInr(memo.grandTotal || 0)}`,
      (Number(memo.previousDues) || 0) > 0 ? `Previous Dues: ${formatInr(memo.previousDues)}` : '',
      `Paid: ${formatInr(memo.paidAmount || 0)}`,
      due > 0.009 ? `Balance Due: ${formatInr(due)}` : 'Status: PAID'
    ];
    return lines.filter(Boolean).join('\n');
  }

  async function shareBillTextSummary(memo) {
    const text = buildBillShareSummaryText(memo);
    const prefix = Domain.parseMemoType(memo?.memoType) === 'ORDER' ? 'Order' : 'Memo';
    if (navigator.share) {
      try {
        await navigator.share({ title: `${prefix} #${memo.memoNumber}`, text });
        return;
      } catch (_e) {}
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied bill summary to clipboard', 'success');
    } catch (_e) {
      showToast('Bill summary copied', 'info');
    }
  }

  function renderHistoryFilterChipsUi() {
    document.querySelectorAll('.history-filter-chip').forEach(btn => {
      const active = btn.dataset.filter === (state.historyFilter || 'ALL');
      btn.className = active
        ? 'history-filter-chip px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white'
        : 'history-filter-chip px-3 py-1 rounded-full font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200';
    });
    document.querySelectorAll('.order-filter-chip').forEach(btn => {
      const active = btn.dataset.orderFilter === (state.orderFilter || 'ALL');
      btn.className = active
        ? 'order-filter-chip px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white'
        : 'order-filter-chip px-3 py-1 rounded-full font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200';
    });
  }

  function updateHistoryTabUi(stats, orderStats) {
    const isOrders = state.historyTab === 'orders';
    const tabSales = $('#tabHistorySales');
    const tabOrders = $('#tabHistoryOrders');
    if (tabSales && stats) tabSales.textContent = `Sales (${stats.totalMemos})`;
    if (tabOrders && orderStats) tabOrders.textContent = `Orders (${orderStats.totalOrders})`;
    if (tabSales && tabOrders) {
      tabSales.className = !isOrders
        ? 'py-2.5 px-3 text-xs sm:text-sm font-bold text-[#8B1527] border-b-2 border-[#8B1527] transition-colors truncate'
        : 'py-2.5 px-3 text-xs sm:text-sm font-bold text-gray-500 border-b-2 border-transparent hover:text-[#8B1527] transition-colors truncate';
      tabOrders.className = isOrders
        ? 'py-2.5 px-3 text-xs sm:text-sm font-bold text-[#8B1527] border-b-2 border-[#8B1527] transition-colors truncate'
        : 'py-2.5 px-3 text-xs sm:text-sm font-bold text-gray-500 border-b-2 border-transparent hover:text-[#8B1527] transition-colors truncate';
    }
    const salesPane = $('#historySalesPane');
    const ordersPane = $('#historyOrdersPane');
    if (salesPane) salesPane.classList.toggle('hidden', isOrders);
    if (ordersPane) ordersPane.classList.toggle('hidden', !isOrders);
    const searchInp = $('#historySearchInput');
    if (searchInp) {
      searchInp.placeholder = isOrders ? 'Search orders, customer, item...' : 'Search bills, customer, item...';
    }
  }

  function confirmDeleteHistoryMemo(m) {
    const isOrder = Domain.parseMemoType(m?.memoType) === 'ORDER';
    showConfirmDialog({
      title: isOrder ? 'Delete Order Memo?' : 'Delete Cash Memo?',
      message: isOrder
        ? `This removes Order #${m.memoNumber} from your database.`
        : `This removes Cash Memo #${m.memoNumber} from your database.`,
      okLabel: 'Delete',
      onConfirm: async () => {
        await DB.deleteMemo(m.id);
        renderHistoryView();
        updateLedgerTabCounts();
        if (state.currentMemoId === m.id) resetBlankMemo();
        showToast(`Deleted ${isOrder ? 'Order' : 'Memo'} #${m.memoNumber}`, 'info');
      }
    });
  }

  function renderHistorySyncBadgeHtml(memo) {
    if (!SyncController || !SyncController.isEnabled()) {
      const synced = memo.isSynced !== false;
      return `<span class="history-sync-slot text-[10px] shrink-0 ${synced ? 'text-[#1B6B3A]' : 'text-gray-500'}">${synced ? 'Synced' : 'Offline'}</span>`;
    }
    const metaUi = state.syncUiState?.billMetaById?.[String(memo.id)];
    const badge = metaUi?.badge || 'SYNCED';
    if (badge === 'DUPLICATE') {
      return `<button type="button" data-conflict-bill-id="${escapeHtml(memo.id)}" class="btn-hist-resolve-conflict px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FFF1F2] text-[#C62828] border border-red-200 hover:bg-red-100 shrink-0" title="Resolve duplicate bill number">Duplicate Number</button>`;
    }
    if (badge === 'PENDING') {
      return `<span class="history-sync-slot px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 shrink-0">Pending Sync</span>`;
    }
    return `<span class="history-sync-slot px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E6F4EA] text-[#1B6B3A] shrink-0">Synced</span>`;
  }

  let rollForwardAcrossCache = { key: '', targets: {} };

  function getAcrossRollForwardTargets(cashMemos, customers) {
    const RF = window.CashmemoRollForward;
    if (!RF) return {};
    const memosArr = Array.isArray(cashMemos) ? cashMemos : [];
    const custArr = Array.isArray(customers) ? customers : [];
    const memoKey = memosArr
      .map(m => `${m.id || ''}:${m.memoNumber || ''}:${m.createdAt || 0}:${m.previousDues || 0}:${m.balanceDue || 0}:${m.laterPaid || 0}:${m.customerName || ''}:${m.customerMobile || ''}`)
      .join('|');
    const custKey = custArr
      .map(c => `${c.id || ''}:${c.name || ''}:${c.phoneNumber || ''}`)
      .join('|');
    const key = `${memoKey}##${custKey}`;
    if (rollForwardAcrossCache.key === key) {
      return rollForwardAcrossCache.targets;
    }
    const targets = RF.computeAcrossMemos(memosArr, custArr);
    rollForwardAcrossCache = { key, targets };
    return targets;
  }

  function renderSalesHistoryList(filteredMemos, ddMmYyyy, query, rollForwardTargets = {}) {
    const container = $('#historyListContainer');
    if (!container) return;
    container.innerHTML = '';

    if (filteredMemos.length === 0) {
      container.innerHTML = `<div class="bg-white rounded-xl border border-[#E2D9D0] p-10 text-center text-xs text-gray-500">No saved cash memos match your filter.</div>`;
      return;
    }

    const groups = HistoryLogic
      ? HistoryLogic.groupMemosByDate(filteredMemos, rollForwardTargets)
      : [];
    const defaultExpanded = Boolean(ddMmYyyy || String(query || '').trim());

    groups.forEach(group => {
      const dateKey = group.dateKey;
      const isExpanded = state.expandedHistoryDates[dateKey] !== undefined
        ? Boolean(state.expandedHistoryDates[dateKey])
        : defaultExpanded;

      const groupWrap = document.createElement('div');
      groupWrap.className = 'bg-white rounded-xl border border-[#8B1527]/30 overflow-hidden shadow-sm';
      groupWrap.dataset.dateGroup = dateKey;

      const headerBtn = document.createElement('button');
      headerBtn.type = 'button';
      headerBtn.className = 'history-date-header w-full px-3.5 py-2.5 bg-[#FFFDF9] hover:bg-[#FDF2F4]/60 flex items-center justify-between gap-2 text-left transition-colors';
      headerBtn.innerHTML = `
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex items-center gap-2">
            <span class="text-xs font-extrabold text-[#8B1527]">Sales on ${escapeHtml(dateKey)}</span>
            <span class="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#FDF2F4] text-[#8B1527]">
              ${group.bills.length} ${group.bills.length === 1 ? 'Bill' : 'Bills'}
            </span>
          </div>
          <div class="text-[11px] font-mono text-[#6B5F63] truncate">
            Sales: ${escapeHtml(formatInr(group.daySales, false))}  •  Paid: ${escapeHtml(formatInr(group.dayCollected, false))}  •  Due: ${escapeHtml(formatInr(group.dayDue, false))}
          </div>
        </div>
        <span class="text-xs font-black text-[#8B1527] shrink-0">${isExpanded ? '▾' : '▸'}</span>
      `;
      headerBtn.addEventListener('click', () => {
        state.expandedHistoryDates[dateKey] = !isExpanded;
        renderHistoryView();
      });
      groupWrap.appendChild(headerBtn);

      if (isExpanded) {
        const listBody = document.createElement('div');
        listBody.className = 'p-2.5 border-t border-gray-100 space-y-2 bg-[#F8F5F0]/50';
        group.bills.forEach(m => {
          const eff = Domain.withEffectiveAmounts(m);
          const totalPayable = Domain.round2((Number(eff.grandTotal) || 0) + (Number(eff.previousDues) || 0));
          const CU = window.CashmemoCustomerUtils;
          const badge = CU
            ? CU.historyBadge(m, rollForwardTargets, (amt) => formatInr(amt, false))
            : (Domain.hasEffectivePendingDue(eff)
              ? { kind: 'due', label: `Due ${formatInr(eff.balanceDue, false)}` }
              : { kind: 'paid', label: 'Paid' });
          const badgeCls = badge.kind === 'carried'
            ? 'bg-[#F8F5F0] text-[#6B5F63] border border-[#E2D9D0]'
            : (badge.kind === 'due'
              ? 'bg-[#FFF1F2] text-[#C62828]'
              : 'bg-[#E6F4EA] text-[#1B6B3A]');
          const itemsSummary = (Array.isArray(m.items) ? m.items : [])
            .map(it => `${it.description || ''} (${it.quantity !== undefined ? it.quantity : it.qty})`)
            .filter(Boolean)
            .join(', ');
          const partyLine = [m.customerName || 'Walk-in / Cash Sale', m.customerMobile].filter(Boolean).join(' • ');

          const card = document.createElement('div');
          card.className = 'p-2.5 rounded-xl border border-[#E2D9D0] bg-[#FFFDF9] space-y-1 text-xs';
          card.innerHTML = `
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
                <span class="font-mono font-extrabold text-[13px] text-[#8B1527]">#${escapeHtml(m.memoNumber)}</span>
                <span class="text-[11px] text-[#6B5F63]">${escapeHtml(m.date || '')}</span>
                <span class="px-2 py-0.5 text-[10px] font-bold rounded-full ${badgeCls}">
                  ${escapeHtml(badge.label)}
                </span>
              </div>
              <span class="font-mono font-extrabold text-sm text-[#1F1A1C] shrink-0">${escapeHtml(formatInr(totalPayable, false))}</span>
            </div>
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-[#1F1A1C] truncate">${escapeHtml(partyLine)}</span>
              ${renderHistorySyncBadgeHtml(m)}
            </div>
            ${itemsSummary ? `<div class="text-[11px] text-[#6B5F63] truncate">${escapeHtml(itemsSummary)}</div>` : ''}
            <div class="flex justify-end items-center gap-1 pt-0.5 text-[11px]">
              <button type="button" class="btn-hist-edit px-2 py-1 rounded hover:bg-[#FDF2F4] text-[#8B1527] font-bold" title="Edit Memo" aria-label="Edit Memo">✎ Edit</button>
              <button type="button" class="btn-hist-dup px-2 py-1 rounded hover:bg-gray-100 text-gray-700 font-semibold" title="Duplicate Memo" aria-label="Duplicate Memo">⧉</button>
              <button type="button" class="btn-hist-print px-2 py-1 rounded hover:bg-amber-50 text-amber-900 font-semibold" title="Print Memo" aria-label="Print Memo">🖨️</button>
              <button type="button" class="btn-hist-jpeg px-2 py-1 rounded hover:bg-[#E6F4EA] text-[#1B6B3A] font-bold" title="Send As JPEG" aria-label="Send As JPEG">JPG</button>
              <button type="button" class="btn-hist-pdf px-2 py-1 rounded hover:bg-[#FDF2F4] text-[#8B1527] font-bold" title="Send As PDF" aria-label="Send As PDF">PDF</button>
              <button type="button" class="btn-hist-text px-2 py-1 rounded hover:bg-gray-100 text-gray-700 font-semibold" title="Share Text Summary" aria-label="Share Text Summary">↗</button>
              <button type="button" class="btn-hist-del px-2 py-1 rounded hover:bg-red-50 text-[#C62828] font-semibold" title="Delete Memo" aria-label="Delete Memo">🗑️</button>
            </div>
          `;

          card.querySelector('.btn-hist-resolve-conflict')?.addEventListener('click', (e) => {
            e.stopPropagation();
            openConflictResolveModal(m.id);
          });
          card.querySelector('.btn-hist-edit').addEventListener('click', () => loadMemoIntoEditor(m));
          card.querySelector('.btn-hist-dup').addEventListener('click', () => duplicateMemoToEditor(m));
          card.querySelector('.btn-hist-print').addEventListener('click', () => guardUnconfirmedShare(m, () => printMemoDocument(eff)));
          card.querySelector('.btn-hist-jpeg').addEventListener('click', () => guardUnconfirmedShare(m, () => exportBillJpegWithToast(eff)));
          card.querySelector('.btn-hist-pdf').addEventListener('click', () => guardUnconfirmedShare(m, () => exportBillPdfWithToast(eff)));
          card.querySelector('.btn-hist-text').addEventListener('click', () => guardUnconfirmedShare(m, () => shareBillTextSummary(eff)));
          card.querySelector('.btn-hist-del').addEventListener('click', () => confirmDeleteHistoryMemo(m));
          listBody.appendChild(card);
        });
        groupWrap.appendChild(listBody);
      }

      container.appendChild(groupWrap);
    });
  }

  function renderOrdersHistoryList(filteredOrders) {
    const container = $('#historyOrdersListContainer');
    if (!container) return;
    container.innerHTML = '';

    if (filteredOrders.length === 0) {
      container.innerHTML = `<div class="bg-white rounded-xl border border-[#E2D9D0] p-10 text-center text-xs text-gray-500">No saved order memos match your filter.</div>`;
      return;
    }

    const todayEpochDay = Domain.DateUtils.todayEpochDay();
    filteredOrders.forEach(order => {
      const st = Domain.parseOrderStatus(order.orderStatus);
      const overdue = HistoryLogic ? HistoryLogic.isOrderOverdue(order, todayEpochDay) : false;
      const badgeCls = st === 'DELIVERED'
        ? 'bg-[#E6F4EA] text-[#1B6B3A]'
        : st === 'CANCELLED'
          ? 'bg-[#F8F5F0] text-[#6B5F63]'
          : 'bg-amber-100 text-amber-900';
      const partyLine = [order.customerName || 'Walk-in Customer', order.customerMobile].filter(Boolean).join(' • ');
      const itemsSummary = (Array.isArray(order.items) ? order.items : [])
        .map(it => `${it.description || ''} (${it.quantity !== undefined ? it.quantity : it.qty})`)
        .filter(Boolean)
        .join(', ');
      const bal = Number(order.balanceDue) || 0;
      const adv = Number(order.paidAmount) || 0;
      const deliveryHtml = order.dueDate
        ? `<span class="text-[11px] ${overdue ? 'font-bold text-[#C62828]' : 'font-medium text-[#6B5F63]'}">${overdue ? `Overdue: ${escapeHtml(order.dueDate)}` : `Delivery: ${escapeHtml(order.dueDate)}`}</span>`
        : '';

      const card = document.createElement('div');
      card.className = `p-3 rounded-xl border ${overdue ? 'border-[#C62828]/45' : 'border-[#E2D9D0]'} bg-[#FFFDF9] space-y-1.5 text-xs`;
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 min-w-0 flex-wrap">
            <span class="font-mono font-extrabold text-[13px] text-[#8B1527]">#${escapeHtml(order.memoNumber)}</span>
            <span class="text-[11px] text-[#6B5F63]">${escapeHtml(order.date || '')}</span>
            <span class="px-2 py-0.5 text-[10px] font-bold rounded-full ${badgeCls}">${escapeHtml(Domain.orderStatusLabel(st))}</span>
          </div>
          <span class="font-mono font-extrabold text-sm text-[#1F1A1C] shrink-0">${escapeHtml(formatInr(order.grandTotal || 0, false))}</span>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs font-semibold text-[#1F1A1C] truncate">${escapeHtml(partyLine)}</span>
          <div class="flex items-center gap-2 shrink-0">
            ${deliveryHtml}
            ${renderHistorySyncBadgeHtml(order)}
          </div>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[11px] text-[#6B5F63] truncate flex-1">${escapeHtml(itemsSummary)}</span>
          <span class="text-[11px] font-semibold ${bal > 0.009 ? 'text-[#C62828]' : 'text-[#1B6B3A]'} shrink-0">
            Adv ${escapeHtml(formatInr(adv, false))} • Bal ${escapeHtml(formatInr(bal, false))}
          </span>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-gray-100 text-[11px]">
          <div>
            ${st === 'PENDING'
              ? `<button type="button" class="btn-ord-deliver px-3 py-1 bg-[#1B6B3A] hover:bg-[#14522C] text-white rounded-full font-bold">Deliver →</button>`
              : `<span class="font-semibold ${st === 'DELIVERED' ? 'text-[#1B6B3A]' : 'text-[#6B5F63]'}">${st === 'DELIVERED' && order.linkedMemoId ? 'Billed' : escapeHtml(Domain.orderStatusLabel(st))}</span>`
            }
          </div>
          <div class="flex items-center gap-1">
            <button type="button" class="btn-ord-edit px-2 py-1 rounded hover:bg-[#FDF2F4] text-[#8B1527] font-bold" title="Edit Order" aria-label="Edit Order">✎ Edit</button>
            <button type="button" class="btn-ord-dup px-2 py-1 rounded hover:bg-gray-100 text-gray-700 font-semibold" title="Duplicate Order" aria-label="Duplicate Order">⧉</button>
            <button type="button" class="btn-ord-print px-2 py-1 rounded hover:bg-amber-50 text-amber-900 font-semibold" title="Print Order" aria-label="Print Order">🖨️</button>
            <button type="button" class="btn-ord-jpeg px-2 py-1 rounded hover:bg-[#E6F4EA] text-[#1B6B3A] font-bold" title="Send As JPEG" aria-label="Send As JPEG">JPG</button>
            <button type="button" class="btn-ord-pdf px-2 py-1 rounded hover:bg-[#FDF2F4] text-[#8B1527] font-bold" title="Send As PDF" aria-label="Send As PDF">PDF</button>
            <button type="button" class="btn-ord-del px-2 py-1 rounded hover:bg-red-50 text-[#C62828] font-semibold" title="Delete Order" aria-label="Delete Order">🗑️</button>
          </div>
        </div>
      `;

      card.querySelector('.btn-hist-resolve-conflict')?.addEventListener('click', (e) => {
        e.stopPropagation();
        openConflictResolveModal(order.id);
      });
      card.querySelector('.btn-ord-deliver')?.addEventListener('click', () => startDeliverOrder(order));
      card.querySelector('.btn-ord-edit').addEventListener('click', () => loadMemoIntoEditor(order));
      card.querySelector('.btn-ord-dup').addEventListener('click', () => duplicateMemoToEditor(order));
      card.querySelector('.btn-ord-print').addEventListener('click', () => guardUnconfirmedShare(order, () => printMemoDocument(order)));
      card.querySelector('.btn-ord-jpeg').addEventListener('click', () => guardUnconfirmedShare(order, () => exportBillJpegWithToast(order)));
      card.querySelector('.btn-ord-pdf').addEventListener('click', () => guardUnconfirmedShare(order, () => exportBillPdfWithToast(order)));
      card.querySelector('.btn-ord-del').addEventListener('click', () => confirmDeleteHistoryMemo(order));
      container.appendChild(card);
    });
  }

  function renderHistoryView() {
    const q = $('#historySearchInput')?.value || '';
    const filter = state.historyFilter || 'ALL';
    const orderFilter = state.orderFilter || 'ALL';
    const ddMmYyyy = isoDateToDdMmYyyy(state.historySelectedDate);

    if ($('#btnClearHistorySearch')) {
      $('#btnClearHistorySearch').classList.toggle('hidden', !q.trim());
    }
    ['historySalesDateChipRow', 'historyOrdersDateChipRow'].forEach(id => {
      const row = document.getElementById(id);
      if (row) row.classList.toggle('hidden', !ddMmYyyy);
    });
    if ($('#salesSelectedDateLabel')) $('#salesSelectedDateLabel').textContent = `Date: ${ddMmYyyy}`;
    if ($('#ordersSelectedDateLabel')) $('#ordersSelectedDateLabel').textContent = `Date: ${ddMmYyyy}`;

    renderHistoryFilterChipsUi();

    const cashMemos = DB.getAllCashMemos ? DB.getAllCashMemos() : [];
    const orders = DB.getAllOrders ? DB.getAllOrders() : [];
    const payments = DB.getAllPayments ? DB.getAllPayments() : [];
    const customers = DB.getAllCustomers ? DB.getAllCustomers() : [];
    const rollForwardTargets = getAcrossRollForwardTargets(cashMemos, customers);

    const stats = HistoryLogic
      ? HistoryLogic.computeDashboardStats(cashMemos, payments, rollForwardTargets)
      : { totalMemos: cashMemos.length, totalSales: 0, totalCollected: 0, totalPendingDues: 0 };
    const orderStats = HistoryLogic
      ? HistoryLogic.computeOrderStats(orders)
      : { totalOrders: orders.length, pendingCount: 0, advanceCollected: 0, pendingBalance: 0 };

    updateHistoryTabUi(stats, orderStats);
    updateHistoryPanelUi();

    if ($('#historyKpiTotalSales')) $('#historyKpiTotalSales').textContent = formatInr(stats.totalSales, false);
    if ($('#historyKpiCollected')) $('#historyKpiCollected').textContent = formatInr(stats.totalCollected, false);
    if ($('#historyKpiPendingDues')) $('#historyKpiPendingDues').textContent = formatInr(stats.totalPendingDues, false);

    if ($('#ordersKpiPendingCount')) $('#ordersKpiPendingCount').textContent = String(orderStats.pendingCount);
    if ($('#ordersKpiAdvance')) $('#ordersKpiAdvance').textContent = formatInr(orderStats.advanceCollected, false);
    if ($('#ordersKpiBalanceDue')) $('#ordersKpiBalanceDue').textContent = formatInr(orderStats.pendingBalance, false);

    const filteredMemos = HistoryLogic
      ? HistoryLogic.filterMemos(cashMemos, q, ddMmYyyy, filter, rollForwardTargets)
      : cashMemos;
    const filteredOrders = HistoryLogic
      ? HistoryLogic.filterOrders(orders, q, ddMmYyyy, orderFilter)
      : orders;

    renderSalesHistoryList(filteredMemos, ddMmYyyy, q, rollForwardTargets);
    renderOrdersHistoryList(filteredOrders);
  }

  // =========================================================================
  // Notes & To-Do Tasks View + Editors (Mirrors NotesScreen & NotesViewModel)
  // =========================================================================
  function updateNotesTabAndFilterUi(counts) {
    const isTodos = state.notesTab === 'todos';
    const tabNotes = $('#tabNotesGeneral');
    const tabTodos = $('#tabNotesTodos');
    if (tabNotes && counts) tabNotes.textContent = `General Notes (${counts.totalNotesCount})`;
    if (tabTodos && counts) tabTodos.textContent = `To-Do (${counts.pendingTodosCount})`;
    if (tabNotes && tabTodos) {
      tabNotes.className = !isTodos
        ? 'py-2.5 px-3 text-xs sm:text-sm font-bold text-[#8B1527] border-b-2 border-[#8B1527] transition-colors truncate'
        : 'py-2.5 px-3 text-xs sm:text-sm font-bold text-gray-500 border-b-2 border-transparent hover:text-[#8B1527] transition-colors truncate';
      tabTodos.className = isTodos
        ? 'py-2.5 px-3 text-xs sm:text-sm font-bold text-[#8B1527] border-b-2 border-[#8B1527] transition-colors truncate'
        : 'py-2.5 px-3 text-xs sm:text-sm font-bold text-gray-500 border-b-2 border-transparent hover:text-[#8B1527] transition-colors truncate';
    }
    $('#notesGeneralPane')?.classList.toggle('hidden', isTodos);
    $('#notesTodosPane')?.classList.toggle('hidden', !isTodos);

    const searchInp = $('#notesSearchInput');
    if (searchInp) {
      searchInp.placeholder = isTodos ? 'Search tasks or date...' : 'Search notes or customer...';
    }
    const fab = $('#btnNotesFab');
    if (fab) {
      const fabLabel = isTodos ? 'New Task' : 'New Note';
      fab.title = fabLabel;
      fab.setAttribute('aria-label', fabLabel);
    }

    const overdueBtn = $('#btnTodoFilterOverdue');
    if (overdueBtn && counts) {
      overdueBtn.textContent = counts.overdueTodosCount > 0 ? `Overdue (${counts.overdueTodosCount})` : 'Overdue';
    }
    document.querySelectorAll('.todo-filter-chip').forEach(btn => {
      const active = (btn.dataset.todoFilter || 'ALL') === (state.todoFilter || 'ALL');
      btn.className = active
        ? 'todo-filter-chip px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white'
        : 'todo-filter-chip px-3 py-1 rounded-full font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200';
    });
  }

  function renderNotesView() {
    const q = $('#notesSearchInput')?.value || '';
    if ($('#btnClearNotesSearch')) {
      $('#btnClearNotesSearch').classList.toggle('hidden', !q.trim());
    }

    const allNotes = DB.getAllNotes ? DB.getAllNotes() : [];
    const allTodos = DB.getAllTodos ? DB.getAllTodos() : [];
    const todayEpochDay = Domain.DateUtils.todayEpochDay();
    const counts = NotesLogic
      ? NotesLogic.computeNotesCounts(allNotes, allTodos, todayEpochDay)
      : { totalNotesCount: allNotes.length, pendingTodosCount: 0, overdueTodosCount: 0 };

    updateNotesTabAndFilterUi(counts);

    // Render General Notes
    const notesContainer = $('#notesListContainer');
    if (notesContainer) {
      notesContainer.innerHTML = '';
      const filteredNotes = NotesLogic ? NotesLogic.filterAndSortNotes(allNotes, q) : allNotes;
      if (filteredNotes.length === 0) {
        notesContainer.innerHTML = `
          <div class="bg-white rounded-xl border border-[#E2D9D0] p-10 text-center text-xs text-[#6B5F63]">
            No general notes yet. Tap + to create one.
          </div>
        `;
      } else {
        filteredNotes.forEach(note => {
          const isPinned = Boolean(note.isPinned);
          const card = document.createElement('div');
          card.className = isPinned
            ? 'p-3 rounded-xl border border-[#8B1527]/45 bg-[#FDF2F4]/40 cursor-pointer space-y-1.5 transition-colors hover:border-[#8B1527]'
            : 'p-3 rounded-xl border border-[#E2D9D0] bg-[#FFFDF9] cursor-pointer space-y-1.5 transition-colors hover:border-[#8B1527]/50';
          card.innerHTML = `
            <div class="flex items-start justify-between gap-2">
              <div class="font-bold text-sm text-[#1F1A1C] truncate flex-1">${escapeHtml(note.title || 'Untitled Note')}</div>
              <div class="flex items-center gap-1 shrink-0">
                <button type="button" class="btn-note-pin p-1.5 rounded-lg hover:bg-gray-100 text-xs ${isPinned ? 'text-[#8B1527] font-bold' : 'text-gray-400 opacity-70'}" title="${isPinned ? 'Unpin Note' : 'Pin Note'}" aria-label="${isPinned ? 'Unpin Note' : 'Pin Note'}">
                  📌
                </button>
                <button type="button" class="btn-note-del p-1.5 rounded-lg hover:bg-red-50 text-[#C62828] text-xs" title="Delete Note" aria-label="Delete Note">
                  🗑️
                </button>
              </div>
            </div>
            ${note.customerName ? `<div><span class="inline-block px-2 py-0.5 rounded-lg bg-[#E6F4EA] text-[#1B6B3A] text-[11px] font-semibold">${escapeHtml(note.customerName)}</span></div>` : ''}
            ${note.body ? `<div class="text-xs text-[#6B5F63] line-clamp-3 whitespace-pre-wrap">${escapeHtml(note.body)}</div>` : ''}
          `;

          card.addEventListener('click', () => openNoteEditorModal(note));
          card.querySelector('.btn-note-pin')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            await DB.togglePinNote(note.id);
            renderNotesView();
          });
          card.querySelector('.btn-note-del')?.addEventListener('click', (e) => {
            e.stopPropagation();
            showConfirmDialog({
              title: 'Delete Note?',
              message: `Remove "${note.title || 'Untitled Note'}"?`,
              okLabel: 'Delete',
              okClass: 'bg-[#C62828] text-white',
              onConfirm: async () => {
                await DB.deleteNote(note.id);
                renderNotesView();
                showToast('Note deleted', 'info');
              }
            });
          });
          notesContainer.appendChild(card);
        });
      }
    }

    // Render To-Do Tasks grouped into Android sections
    const todosContainer = $('#todosListContainer');
    if (todosContainer) {
      todosContainer.innerHTML = '';
      const sortedTodos = NotesLogic
        ? NotesLogic.filterAndSortTodos(allTodos, q, state.todoFilter || 'ALL', todayEpochDay)
        : allTodos;
      const sections = NotesLogic ? NotesLogic.bucketTodosForDisplay(sortedTodos, todayEpochDay) : [];

      if (sections.length === 0) {
        todosContainer.innerHTML = `
          <div class="bg-white rounded-xl border border-[#E2D9D0] p-10 text-center text-xs text-[#6B5F63]">
            No tasks match your filter. Tap + to add one.
          </div>
        `;
      } else {
        const toneTitleClass = {
          red: 'text-[#C62828]',
          green: 'text-[#1B6B3A]',
          amber: 'text-amber-800',
          maroon: 'text-[#8B1527]',
          muted: 'text-[#6B5F63]'
        };
        sections.forEach(section => {
          const hdr = document.createElement('div');
          hdr.className = `text-xs font-extrabold pt-1 ${toneTitleClass[section.tone] || 'text-[#6B5F63]'}`;
          hdr.textContent = `${section.title} (${section.tasks.length})`;
          todosContainer.appendChild(hdr);

          section.tasks.forEach(task => {
            const isOverdue = !task.isDone && Domain.DateUtils.isOverdue(task.dueDate, todayEpochDay);
            const pri = Domain.parseTodoPriority(task.priority);
            const priBadge = pri === 'HIGH'
              ? 'bg-[#FFF1F2] text-[#C62828]'
              : pri === 'LOW'
                ? 'bg-[#E6F4EA] text-[#1B6B3A]'
                : 'bg-amber-100 text-amber-900';
            const priLabel = pri === 'HIGH' ? 'High' : pri === 'LOW' ? 'Low' : 'Medium';

            const card = document.createElement('div');
            card.className = `p-2.5 rounded-xl border ${isOverdue ? 'border-[#C62828]/45' : 'border-[#E2D9D0]'} bg-[#FFFDF9] flex items-center gap-2.5 cursor-pointer hover:border-[#8B1527]/50 transition-colors`;
            card.innerHTML = `
              <input type="checkbox" class="todo-done-chk w-4 h-4 rounded text-[#1B6B3A] shrink-0 cursor-pointer" ${task.isDone ? 'checked' : ''} aria-label="Toggle task done" />
              <div class="min-w-0 flex-1 space-y-1">
                <div class="text-xs font-semibold ${task.isDone ? 'line-through text-[#6B5F63]' : 'text-[#1F1A1C]'} truncate">
                  ${escapeHtml(task.title)}
                </div>
                <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span class="px-1.5 py-0.5 rounded-lg text-[10px] font-bold ${priBadge}">${priLabel}</span>
                  ${task.dueDate ? `<span class="${isOverdue ? 'font-bold text-[#C62828]' : 'text-[#6B5F63]'}">${isOverdue ? `Overdue: ${escapeHtml(task.dueDate)}` : escapeHtml(task.dueDate)}</span>` : ''}
                  ${task.customerName ? `<span class="text-[#1B6B3A] font-medium truncate">• ${escapeHtml(task.customerName)}</span>` : ''}
                </div>
              </div>
              <button type="button" class="btn-todo-del p-1.5 rounded-lg hover:bg-red-50 text-[#C62828] text-xs shrink-0" title="Delete Task" aria-label="Delete Task">
                🗑️
              </button>
            `;

            card.addEventListener('click', () => openTodoEditorModal(task));
            card.querySelector('.todo-done-chk')?.addEventListener('click', async (e) => {
              e.stopPropagation();
              await DB.toggleTodoDone(task.id);
              renderNotesView();
            });
            card.querySelector('.btn-todo-del')?.addEventListener('click', (e) => {
              e.stopPropagation();
              showConfirmDialog({
                title: 'Delete Task?',
                message: `Remove "${task.title}"?`,
                okLabel: 'Delete',
                okClass: 'bg-[#C62828] text-white',
                onConfirm: async () => {
                  await DB.deleteTodo(task.id);
                  renderNotesView();
                  showToast('Task deleted', 'info');
                }
              });
            });

            todosContainer.appendChild(card);
          });
        });
      }
    }
  }

  function syncNoteEditorUi() {
    const d = state.noteEditorDraft;
    if (!d) return;
    $('#noteEditorTitleHeading').textContent = d.id ? 'Edit Note' : 'New Note';
    const pinBtn = $('#btnNoteTogglePin');
    if (pinBtn) {
      pinBtn.className = d.isPinned
        ? 'p-2 rounded-full border border-[#8B1527] bg-[#FDF2F4] text-[#8B1527] text-sm font-bold'
        : 'p-2 rounded-full border border-gray-300 bg-white hover:bg-gray-50 text-gray-400 text-sm opacity-75';
      pinBtn.title = d.isPinned ? 'Unpin' : 'Pin';
    }
    const clearCustBtn = $('#btnNoteClearCustomer');
    if (clearCustBtn) {
      clearCustBtn.classList.toggle('hidden', !String(d.customerName || '').trim());
    }
    const canSave = Boolean(String(d.title || '').trim() || String(d.body || '').trim());
    if ($('#btnSaveNoteEditor')) $('#btnSaveNoteEditor').disabled = !canSave;
    scheduleSaveNoteFormDraft();
  }

  function isNoteEditorDirty() {
    const d = state.noteEditorDraft;
    const b = state.noteEditorBaseline;
    if (!d || !b) return false;
    return d.title !== b.title || d.body !== b.body || d.customerName !== b.customerName || d.isPinned !== b.isPinned;
  }

  function openNoteEditorModal(note = null) {
    const draft = {
      id: note?.id || null,
      createdAt: note?.createdAt || null,
      title: String(note?.title || ''),
      body: String(note?.body || ''),
      customerId: String(note?.customerId || ''),
      customerName: String(note?.customerName || ''),
      isPinned: Boolean(note?.isPinned)
    };
    state.noteEditorDraft = { ...draft };
    state.noteEditorBaseline = { ...draft };
    $('#noteEditTitle').value = draft.title;
    $('#noteEditCustomerName').value = draft.customerName;
    $('#noteEditBody').value = draft.body;
    $('#noteCustomerSuggestions')?.classList.add('hidden');
    syncNoteEditorUi();
    openModal('noteEditorModal');
  }

  function closeNoteEditorWithGuard() {
    if (isNoteEditorDirty()) {
      showDiscardChangesDialog({
        onDiscard: () => {
          if (DraftStore) DraftStore.clear(DraftStore.KEYS.NOTE_FORM);
          state.noteEditorDraft = null;
          state.noteEditorBaseline = null;
          closeModal('noteEditorModal');
        }
      });
      return;
    }
    if (DraftStore) DraftStore.clear(DraftStore.KEYS.NOTE_FORM);
    state.noteEditorDraft = null;
    state.noteEditorBaseline = null;
    closeModal('noteEditorModal');
  }

  function renderNoteCustomerSuggestions() {
    const box = $('#noteCustomerSuggestions');
    const d = state.noteEditorDraft;
    if (!box || !d) return;
    const q = String(d.customerName || '').trim().toLowerCase();
    if (!q) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const matches = DB.getAllCustomers()
      .filter(c => String(c.name || '').toLowerCase().includes(q) || String(c.phoneNumber || '').toLowerCase().includes(q))
      .slice(0, 5);
    if (matches.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.innerHTML = '';
    matches.forEach(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-full px-3 py-2 text-left hover:bg-[#FDF2F4] flex items-center justify-between border-b last:border-b-0 border-gray-100';
      btn.innerHTML = `<span class="font-semibold text-[#1F1A1C]">${escapeHtml(c.name)}</span><span class="text-[11px] text-[#6B5F63]">${escapeHtml(c.phoneNumber || '')}</span>`;
      btn.addEventListener('click', () => {
        d.customerId = c.id;
        d.customerName = c.name;
        $('#noteEditCustomerName').value = c.name;
        box.classList.add('hidden');
        syncNoteEditorUi();
      });
      box.appendChild(btn);
    });
    box.classList.remove('hidden');
  }

  async function saveNoteFromModal() {
    const d = state.noteEditorDraft;
    if (!d) return;
    if (!String(d.title || '').trim() && !String(d.body || '').trim()) return;
    try {
      await DB.saveNote({
        id: d.id || undefined,
        createdAt: d.createdAt || Date.now(),
        title: String(d.title || '').trim(),
        body: String(d.body || '').replace(/\s+$/, ''),
        customerId: d.customerId || '',
        customerName: String(d.customerName || '').trim(),
        isPinned: Boolean(d.isPinned)
      });
      if (DraftStore) DraftStore.clear(DraftStore.KEYS.NOTE_FORM);
      state.noteEditorDraft = null;
      state.noteEditorBaseline = null;
      closeModal('noteEditorModal');
      renderNotesView();
      showToast('Note saved', 'success');
    } catch (e) {
      showToast(`Save failed: ${e.message}`, 'error');
    }
  }

  function syncTodoEditorUi() {
    const d = state.todoEditorDraft;
    if (!d) return;
    $('#todoEditorTitleHeading').textContent = d.id ? 'Edit Task' : 'New Task';
    document.querySelectorAll('.todo-priority-chip').forEach(btn => {
      const active = btn.dataset.priority === d.priority;
      btn.className = active
        ? 'todo-priority-chip py-1.5 rounded-full font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'todo-priority-chip py-1.5 rounded-full font-semibold border border-gray-300 bg-white text-gray-700 hover:bg-gray-50';
    });
    const disp = $('#todoDueDateDisplay');
    const clrBtn = $('#btnClearTodoDueDate');
    const picker = $('#todoDueDatePicker');
    if (disp) {
      const cleanDue = String(d.dueDate || '').trim();
      if (cleanDue) {
        disp.textContent = cleanDue;
        disp.className = 'text-xs font-semibold text-[#1F1A1C]';
      } else {
        disp.textContent = 'Tap to pick date';
        disp.className = 'text-xs text-[#6B5F63]';
      }
      if (clrBtn) clrBtn.classList.toggle('hidden', !cleanDue);
      if (picker) picker.value = ddMmYyyyToIsoDate(cleanDue);
    }
    if ($('#btnSaveTodoEditor')) {
      $('#btnSaveTodoEditor').disabled = !String(d.title || '').trim();
    }
    scheduleSaveTodoFormDraft();
  }

  function renderTodoCustomerSuggestions() {
    const box = $('#todoCustomerSuggestions');
    const d = state.todoEditorDraft;
    if (!box || !d) return;
    const q = String(d.customerName || '').trim().toLowerCase();
    if (!q) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    const matches = DB.getAllCustomers()
      .filter(c => String(c.name || '').toLowerCase().includes(q) || String(c.phoneNumber || '').toLowerCase().includes(q))
      .slice(0, 4);
    if (matches.length === 0) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.innerHTML = '';
    matches.forEach(c => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'w-full px-3 py-2 text-left hover:bg-[#FDF2F4] flex items-center justify-between border-b last:border-b-0 border-gray-100';
      btn.innerHTML = `<span class="font-medium text-[#1F1A1C]">${escapeHtml(c.name)}</span><span class="text-[11px] text-[#6B5F63]">${escapeHtml(c.phoneNumber || '')}</span>`;
      btn.addEventListener('click', () => {
        d.customerId = c.id;
        d.customerName = c.name;
        $('#todoEditCustomerName').value = c.name;
        box.classList.add('hidden');
        scheduleSaveTodoFormDraft();
      });
      box.appendChild(btn);
    });
    box.classList.remove('hidden');
  }

  function openTodoEditorModal(todo = null) {
    const draft = {
      id: todo?.id || null,
      createdAt: todo?.createdAt || null,
      isDone: Boolean(todo?.isDone),
      doneAt: Number(todo?.doneAt) || 0,
      title: String(todo?.title || ''),
      dueDate: String(todo?.dueDate || ''),
      priority: Domain.parseTodoPriority(todo?.priority),
      customerId: String(todo?.customerId || ''),
      customerName: String(todo?.customerName || '')
    };
    state.todoEditorDraft = draft;
    state.todoEditorBaseline = { ...draft };
    $('#todoEditTitle').value = draft.title;
    $('#todoEditCustomerName').value = draft.customerName;
    $('#todoCustomerSuggestions')?.classList.add('hidden');

    const quickWrap = $('#todoQuickRemindersWrap');
    const quickList = $('#todoQuickRemindersList');
    const pendingOrders = (DB.getAllOrders ? DB.getAllOrders() : [])
      .filter(o => Domain.parseOrderStatus(o.orderStatus) === 'PENDING')
      .slice(0, 8);
    if (quickWrap && quickList) {
      if (!draft.id && pendingOrders.length > 0) {
        quickWrap.classList.remove('hidden');
        quickList.innerHTML = '';
        pendingOrders.forEach(order => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'px-2.5 py-1 rounded-full border border-[#8B1527]/35 bg-[#FDF2F4] text-[#8B1527] text-[11px] font-semibold hover:bg-[#8B1527] hover:text-white transition-colors';
          chip.textContent = `#${order.memoNumber || ''} ${order.customerName || 'Order'}`;
          chip.addEventListener('click', () => {
            const rem = NotesLogic.buildOrderReminderFields(order);
            draft.title = rem.title;
            draft.dueDate = rem.dueDate;
            draft.priority = rem.priority;
            draft.customerName = rem.customerName;
            draft.customerId = '';
            $('#todoEditTitle').value = draft.title;
            $('#todoEditCustomerName').value = draft.customerName;
            syncTodoEditorUi();
          });
          quickList.appendChild(chip);
        });
      } else {
        quickWrap.classList.add('hidden');
        quickList.innerHTML = '';
      }
    }

    syncTodoEditorUi();
    openModal('todoEditorModal');
  }

  async function saveTodoFromModal() {
    const d = state.todoEditorDraft;
    if (!d || !String(d.title || '').trim()) return;
    try {
      await DB.saveTodo({
        id: d.id || undefined,
        createdAt: d.createdAt || Date.now(),
        title: String(d.title || '').trim(),
        dueDate: String(d.dueDate || '').trim(),
        priority: d.priority,
        customerId: d.customerId || '',
        customerName: String(d.customerName || '').trim(),
        isDone: Boolean(d.isDone),
        doneAt: Number(d.doneAt) || 0
      });
      if (DraftStore) DraftStore.clear(DraftStore.KEYS.TODO_FORM);
      state.todoEditorDraft = null;
      state.todoEditorBaseline = null;
      closeModal('todoEditorModal');
      renderNotesView();
      showToast('Task saved', 'success');
    } catch (e) {
      showToast(`Save failed: ${e.message}`, 'error');
    }
  }

  // =========================================================================
  // Settings Screen (Collapsible Sections, Draft Snapshot & Save/Discard Guard)
  // =========================================================================
  function captureSettingsSnapshot(profile = DB.getBusinessProfile(), apiKey = DB.getGeminiApiKey()) {
    return {
      shopNameHindi: String(profile.shopNameHindi || ''),
      shopNameEnglish: String(profile.shopNameEnglish || ''),
      tagline: String(profile.tagline || ''),
      phoneNumber: String(profile.phone !== undefined ? profile.phone : (profile.phoneNumber || '')),
      gstin: Domain.cleanGstin(profile.gstin),
      addressLine1: String(profile.addressLine1 || ''),
      addressLine2: String(profile.addressLine2 || ''),
      upiVpa: String(profile.upiVpa || ''),
      upiDefaultNote: String(profile.upiDefaultNote || ''),
      authorizedSignatory: String(profile.signerName || profile.authorizedSignatory || ''),
      nextMemoNumber: parseInt(profile.nextMemoNumber, 10) || 1001,
      enableTax: Boolean(profile.enableTax),
      taxPercentage: Number(profile.taxPercentage) || 0,
      termsAndFooter: String(profile.termsNote || profile.termsAndFooter || ''),
      billExportLayout: profile.billExportLayout === 'modern_receipt' ? 'modern_receipt' : 'classic_nursery',
      scanEngine: profile.scanEngine === 'other_ai' ? 'other_ai' : 'gemini',
      translationMode: profile.translationMode || 'english_with_hindi',
      rateNameStyle: profile.rateNameStyle || 'roman_with_hindi',
      geminiModel: String(profile.geminiModel || 'gemini-3.5-flash'),
      geminiApiKey: String(apiKey || '')
    };
  }

  function applySettingsDraftToDom(d) {
    if (!d) return;
    $('#cfgShopNameHindi').value = d.shopNameHindi;
    $('#cfgShopNameEnglish').value = d.shopNameEnglish;
    $('#cfgPhone').value = d.phoneNumber;
    $('#cfgGstin').value = d.gstin;
    $('#cfgNextMemoNum').value = d.nextMemoNumber;
    $('#cfgTerms').value = d.termsAndFooter;
    $('#cfgAddress1').value = d.addressLine1;
    $('#cfgAddress2').value = d.addressLine2;
    $('#cfgTagline').value = d.tagline;
    $('#cfgSignerName').value = d.authorizedSignatory;
    $('#cfgEnableTax').checked = Boolean(d.enableTax);
    $('#cfgTaxRate').value = d.taxPercentage > 0 ? formatEditable(d.taxPercentage) : '';
    $('#cfgUpiVpa').value = d.upiVpa;
    if ($('#cfgUpiDefaultNote')) $('#cfgUpiDefaultNote').value = d.upiDefaultNote || '';
    $('#cfgGeminiApiKey').value = d.geminiApiKey;
    $('#cfgGeminiModel').value = d.geminiModel;

    renderSettingsChipsAndValidation();
  }

  function readSettingsDomIntoDraft() {
    if (!state.settingsDraft) return;
    state.settingsDraft = {
      ...state.settingsDraft,
      shopNameHindi: String($('#cfgShopNameHindi')?.value || '').trim(),
      shopNameEnglish: String($('#cfgShopNameEnglish')?.value || '').trim(),
      phoneNumber: String($('#cfgPhone')?.value || '').trim(),
      gstin: Domain.cleanGstin($('#cfgGstin')?.value || ''),
      nextMemoNumber: parseInt($('#cfgNextMemoNum')?.value, 10) || 1001,
      termsAndFooter: String($('#cfgTerms')?.value || '').trim(),
      addressLine1: String($('#cfgAddress1')?.value || '').trim(),
      addressLine2: String($('#cfgAddress2')?.value || '').trim(),
      tagline: String($('#cfgTagline')?.value || '').trim(),
      authorizedSignatory: String($('#cfgSignerName')?.value || '').trim(),
      enableTax: Boolean($('#cfgEnableTax')?.checked),
      taxPercentage: parseFloat($('#cfgTaxRate')?.value) || 0,
      upiVpa: String($('#cfgUpiVpa')?.value || '').trim(),
      upiDefaultNote: $('#cfgUpiDefaultNote') ? String($('#cfgUpiDefaultNote').value || '').trim() : (state.settingsDraft.upiDefaultNote || ''),
      geminiApiKey: String($('#cfgGeminiApiKey')?.value || '').trim(),
      geminiModel: String($('#cfgGeminiModel')?.value || '').trim() || 'gemini-3.5-flash'
    };
    renderSettingsChipsAndValidation();
    updateSettingsSaveBar();
  }

  function renderSettingsFlashQuickChips(detected = null) {
    const box = $('#cfgDetectedModelsList');
    if (!box || !state.settingsDraft) return;
    const base = ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.0-flash'];
    const combined = Array.isArray(detected) && detected.length > 0
      ? [...detected, ...base]
      : [state.settingsDraft.geminiModel, ...base];
    const unique = [];
    combined.forEach(m => {
      const clean = String(m || '').trim();
      if (clean && !unique.includes(clean)) unique.push(clean);
    });
    const list = unique.slice(0, 4);
    box.innerHTML = '';
    list.forEach(m => {
      const active = m === state.settingsDraft.geminiModel;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = m;
      chip.className = active
        ? 'px-2.5 py-1 rounded-full bg-[#8B1527] text-white border border-[#8B1527] font-mono text-[11px] font-bold'
        : 'px-2.5 py-1 rounded-full bg-[#FDF2F4] text-[#8B1527] border border-[#8B1527]/30 font-mono text-[11px] font-bold hover:bg-[#8B1527] hover:text-white';
      chip.addEventListener('click', () => {
        if ($('#cfgGeminiModel')) $('#cfgGeminiModel').value = m;
        readSettingsDomIntoDraft();
      });
      box.appendChild(chip);
    });
  }

  function renderSettingsChipsAndValidation() {
    const d = state.settingsDraft;
    if (!d) return;

    const gstinErr = $('#cfgGstinError');
    if (gstinErr) {
      if (d.gstin && !Domain.isValidGstin(d.gstin)) gstinErr.classList.remove('hidden');
      else gstinErr.classList.add('hidden');
    }

    document.querySelectorAll('.cfg-layout-chip').forEach(btn => {
      const active = btn.dataset.layout === d.billExportLayout;
      btn.className = active
        ? 'cfg-layout-chip py-2 px-2.5 rounded-xl font-bold border border-[#8B1527] bg-[#8B1527] text-white text-center'
        : 'cfg-layout-chip py-2 px-2.5 rounded-xl font-semibold border border-gray-300 bg-white text-gray-700 text-center';
    });
    document.querySelectorAll('.cfg-engine-chip').forEach(btn => {
      const active = btn.dataset.engine === d.scanEngine;
      btn.className = active
        ? 'cfg-engine-chip px-3.5 py-1.5 bg-[#8B1527] text-white'
        : 'cfg-engine-chip px-3.5 py-1.5 bg-white text-gray-700';
    });
    document.querySelectorAll('.cfg-trans-chip').forEach(btn => {
      const active = btn.dataset.mode === d.translationMode;
      btn.className = active
        ? 'cfg-trans-chip px-3 py-1.5 rounded-full font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'cfg-trans-chip px-3 py-1.5 rounded-full font-semibold border border-gray-300 bg-white text-gray-700';
    });
    document.querySelectorAll('.cfg-style-chip').forEach(btn => {
      const active = btn.dataset.style === d.rateNameStyle;
      btn.className = active
        ? 'cfg-style-chip px-3 py-1.5 rounded-full font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'cfg-style-chip px-3 py-1.5 rounded-full font-semibold border border-gray-300 bg-white text-gray-700';
    });
    renderSettingsFlashQuickChips(state.availableFlashModels);
  }

  function isSettingsDirty() {
    if (!state.settingsBaseline || !state.settingsDraft) return false;
    return JSON.stringify(state.settingsBaseline) !== JSON.stringify(state.settingsDraft);
  }

  function updateSettingsSaveBar() {
    const bar = $('#settingsSaveBar');
    if (!bar) return;
    const dirty = isSettingsDirty();
    if (dirty) bar.classList.remove('hidden');
    else bar.classList.add('hidden');
    if (DraftStore && !state.isRestoringDrafts && state.currentView === 'settings' && state.settingsDraft) {
      if (dirty) {
        DraftStore.scheduleSave(DraftStore.KEYS.SETTINGS_FORM, state.settingsDraft);
      } else {
        DraftStore.clear(DraftStore.KEYS.SETTINGS_FORM);
        state.settingsDraftRestored = false;
      }
    }
    renderSettingsDraftRestoredChip();
  }

  // =========================================================================
  // Central Sync UI Helpers & Controllers
  // =========================================================================
  const SETTINGS_SECTION_BODIES = {
    appearance: 'secAppearanceBody',
    shop: 'secShopBody',
    upi: 'secUpiBody',
    centralSync: 'secCentralSyncBody',
    ai: 'secAiBody',
    server: 'secServerBody',
    backup: 'secBackupBody'
  };

  async function renderAppearanceSection() {
    if (!Appearance) return;
    const ap = Appearance.load();
    const activePercent = Appearance.effectiveScalePercent(ap, 1.0);
    const sliderScale = Appearance.initialSliderScale(ap, 1.0);
    const sliderPercent = Math.round(sliderScale * 100);
    const fontName = Appearance.resolvedFontName(ap);
    const isFollowBrowser = ap.scaleOverride === null || ap.scaleOverride === undefined;
    const isModified = ap.scaleOverride !== null || ap.fontId !== Appearance.FONTS.SYSTEM_DEFAULT_ID;

    if ($('#appearanceSecSummary')) {
      $('#appearanceSecSummary').textContent = `${activePercent}% • ${fontName}`;
    }
    if ($('#appearanceCustomSizeLabel')) {
      $('#appearanceCustomSizeLabel').textContent = `Custom Size: ${sliderPercent}%`;
    }
    if ($('#appearanceScaleModeNote')) {
      $('#appearanceScaleModeNote').textContent = isFollowBrowser ? `Follow Browser (${activePercent}%)` : 'Custom scale active on this browser';
    }
    if ($('#appearanceScaleSlider')) {
      $('#appearanceScaleSlider').value = sliderScale.toFixed(2);
    }
    if ($('#btnAppearanceFollowBrowser')) {
      $('#btnAppearanceFollowBrowser').className = isFollowBrowser
        ? 'px-2.5 py-1.5 rounded-full border border-[#8B1527] bg-[#8B1527] text-white text-[11px] font-bold min-h-[36px]'
        : 'px-2.5 py-1.5 rounded-full border border-gray-300 bg-white text-[11px] font-bold text-gray-700 hover:bg-gray-100 min-h-[36px]';
    }
    if ($('#btnAppearanceScaleDown')) {
      $('#btnAppearanceScaleDown').disabled = sliderScale <= Appearance.MIN_SCALE + 0.001;
    }
    if ($('#btnAppearanceScaleUp')) {
      $('#btnAppearanceScaleUp').disabled = sliderScale >= Appearance.MAX_SCALE - 0.001;
    }
    const fontSumEl = $('#appearanceFontSummary');
    if (fontSumEl) {
      fontSumEl.textContent = fontName;
      if (ap.fontId === Appearance.FONTS.CUSTOM_ID) {
        fontSumEl.style.fontFamily = "'UI_CustomFont', sans-serif";
      } else {
        const b = Appearance.findBundled(ap.fontId);
        fontSumEl.style.fontFamily = b && b.cssFamily ? b.cssFamily : '';
      }
    }
    if ($('#btnAppearanceResetDefault')) {
      $('#btnAppearanceResetDefault').disabled = !isModified;
    }
  }

  let fontPickerRenderSeq = 0;
  async function renderFontPickerList() {
    if (!Appearance) return;
    const seq = ++fontPickerRenderSeq;
    Appearance.ensureUiFontsStylesheetLoaded();
    const ap = Appearance.load();
    const q = String($('#fontPickerSearchInput')?.value || '').trim().toLowerCase();
    const filterKey = state.fontFilterKey || 'ALL';

    document.querySelectorAll('.font-filter-chip').forEach(btn => {
      const active = (btn.dataset.filter || 'ALL') === filterKey;
      btn.className = active
        ? 'font-filter-chip px-3 py-1 rounded-full font-bold bg-[#8B1527] text-white'
        : 'font-filter-chip px-3 py-1 rounded-full font-semibold bg-white text-gray-700 border border-gray-300';
    });

    const sampleEl = $('#fontPickerLiveSample');
    if (sampleEl) {
      if (ap.fontId === Appearance.FONTS.CUSTOM_ID) {
        sampleEl.style.fontFamily = "'UI_CustomFont', sans-serif";
      } else {
        const b = Appearance.findBundled(ap.fontId);
        sampleEl.style.fontFamily = b && b.cssFamily ? b.cssFamily : '';
      }
    }

    const listEl = $('#fontPickerIncludedList');
    const rows = Appearance.filterIncludedFonts(q, filterKey);
    if (listEl) {
      listEl.innerHTML = '';
      if (rows.length === 0) {
        listEl.innerHTML = '<div class="text-center text-xs text-[#6B5F63] py-6">No matching fonts found.</div>';
      } else {
        rows.forEach(info => {
          const selected = ap.fontId === info.id;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.dataset.fontId = info.id;
          btn.className = selected
            ? 'w-full text-left rounded-xl border border-[#8B1527] bg-[#FDF2F4]/60 px-3 py-2.5 flex items-center justify-between gap-2 transition-colors'
            : 'w-full text-left rounded-xl border border-[#E2D9D0] bg-[#FFFDF9] hover:border-[#8B1527]/40 px-3 py-2.5 flex items-center justify-between gap-2 transition-colors';
          const familyAttr = info.cssFamily ? `style="font-family: ${escapeHtml(info.cssFamily)}"` : '';
          btn.innerHTML = `
            <div class="min-w-0 flex-1 space-y-0.5">
              <div class="font-bold text-sm ${selected ? 'text-[#8B1527]' : 'text-[#1F1A1C]'} truncate" ${familyAttr}>${escapeHtml(info.family)}</div>
              <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B5F63]">
                <span>${escapeHtml(info.category)}</span>
                ${info.hasDevanagari ? '<span class="px-1.5 py-0.2 rounded bg-[#E6F4EA] text-[#1B6B3A] font-bold">Hindi</span>' : ''}
                <span>• ${escapeHtml(info.sizeLabel)} • ${escapeHtml(info.license)}</span>
              </div>
              <div class="text-[11px] text-[#1F1A1C]/80 truncate" ${familyAttr}>विशाल नर्सरी • Sample 123</div>
            </div>
            ${selected ? '<span class="text-[#8B1527] font-bold text-base shrink-0" aria-label="Selected">✓</span>' : ''}
          `;
          btn.addEventListener('click', async () => {
            await Appearance.selectFont(info.id);
            renderAppearanceSection();
            renderFontPickerList();
            syncStickyHeaderOffset();
          });
          listEl.appendChild(btn);
        });
      }
    }

    const customStatus = await Appearance.getCustomFontStatus();
    if (seq !== fontPickerRenderSeq) return;

    const customCard = $('#fontPickerCustomCard');
    const hasCustom = Boolean(customStatus.exists && customStatus.fileName);
    const customSelected = hasCustom && ap.fontId === Appearance.FONTS.CUSTOM_ID;
    const showCustom = (filterKey === 'ALL' || (filterKey === 'HINDI' && hasCustom && customStatus.hasDevanagari)) &&
      (!q || 'custom'.includes(q) || String(customStatus.fileName || '').toLowerCase().includes(q));
    if (customCard) {
      customCard.classList.toggle('hidden', !showCustom);
      customCard.classList.toggle('border-[#8B1527]', customSelected);
      customCard.classList.toggle('bg-[#FDF2F4]/60', customSelected);
      customCard.classList.toggle('border-[#E2D9D0]', !customSelected);
      customCard.classList.toggle('bg-[#FFFDF9]', !customSelected);
    }
    if ($('#fontPickerCustomSubtitle')) {
      $('#fontPickerCustomSubtitle').textContent = hasCustom
        ? customStatus.fileName
        : 'Import a .ttf, .otf, or .woff2 font file from storage';
    }
    $('#fontPickerCustomSelectedBadge')?.classList.toggle('hidden', !customSelected);
    $('#fontPickerCustomDevanagariWarn')?.classList.toggle('hidden', !(hasCustom && !customStatus.hasDevanagari));
    if ($('#btnPickCustomFont')) {
      $('#btnPickCustomFont').textContent = hasCustom ? 'Change File' : 'Choose File';
    }
    $('#btnRemoveCustomFont')?.classList.toggle('hidden', !hasCustom);
  }

  function openFontPickerModal() {
    if (!Appearance) return;
    state.fontFilterKey = 'ALL';
    if ($('#fontPickerSearchInput')) $('#fontPickerSearchInput').value = '';
    openModal('fontPickerModal');
    renderFontPickerList();
  }

  let takenNumberHintTimer = null;
  let wasFirstTimeModalOpen = false;
  let lastDryRunApplied = null;

  function renderSyncStatusChip() {
    const chip = $('#syncStatusChip');
    const dot = $('#syncStatusChipDot');
    const labelEl = $('#syncStatusChipLabel');
    if (!chip || !labelEl) return;

    const ui = state.syncUiState;
    const spec = SyncUiHelpers ? SyncUiHelpers.resolveChipSpec(ui) : { visible: false };
    if (!SyncController || !spec.visible) {
      chip.classList.add('hidden');
      return;
    }

    chip.classList.remove('hidden');
    labelEl.textContent = spec.label || 'Synced';
    if (dot) {
      dot.textContent = spec.kind === 'ATTENTION' ? '⚠' : (spec.kind === 'SYNCING' ? '⏳' : '☁');
    }
    const toneClasses = {
      green: 'bg-emerald-500/25 hover:bg-emerald-500/35 text-white border-emerald-200/40',
      amber: 'bg-amber-400/25 hover:bg-amber-400/35 text-white border-amber-200/50',
      red: 'bg-red-500/35 hover:bg-red-500/45 text-white border-red-200/60',
      neutral: 'bg-white/15 hover:bg-white/25 text-white border-white/25'
    };
    const toneCls = toneClasses[spec.tone] || toneClasses.neutral;
    chip.className = `inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors max-w-[150px] truncate ${toneCls}`;
  }

  function renderCentralSyncSettingsSection() {
    const ui = state.syncUiState || (SyncUiHelpers ? SyncUiHelpers.createDefaultCentralSyncUiState() : {});
    if ($('#centralSyncSecSummary') && SyncUiHelpers) {
      $('#centralSyncSecSummary').textContent = SyncUiHelpers.resolveSectionSummary(ui);
    }
    if ($('#chkCentralSyncEnabled')) {
      $('#chkCentralSyncEnabled').checked = Boolean(ui.syncEnabled);
    }
    if ($('#cfgFirebaseProjectBadge')) {
      $('#cfgFirebaseProjectBadge').textContent = ui.hasFirebaseConfig
        ? `Project: ${ui.firebaseProjectId} (saved in this browser only)`
        : 'Not configured (saved in this browser only)';
    }
    const cfgInput = $('#cfgFirebaseConfigInput');
    if (cfgInput && document.activeElement !== cfgInput && !cfgInput.value.trim() && ui.firebaseConfig) {
      cfgInput.value = JSON.stringify(ui.firebaseConfig, null, 2);
    }

    const acctSec = $('#centralSyncAccountSection');
    if (acctSec) acctSec.classList.toggle('hidden', !ui.syncEnabled);

    const isSignedIn = ui.auth?.kind === 'SIGNED_IN';
    if ($('#centralSyncSignedOutBox')) $('#centralSyncSignedOutBox').classList.toggle('hidden', isSignedIn);
    if ($('#centralSyncSignedInBox')) $('#centralSyncSignedInBox').classList.toggle('hidden', !isSignedIn);

    const errEl = $('#syncSignInError');
    if (errEl) {
      errEl.textContent = ui.signInError || '';
      errEl.classList.toggle('hidden', !ui.signInError);
    }
    const btnSignIn = $('#btnCentralSyncSignIn');
    if (btnSignIn) {
      btnSignIn.disabled = Boolean(ui.isSigningIn);
      btnSignIn.textContent = ui.isSigningIn ? 'Signing In…' : 'Sign In & Connect';
    }

    if (isSignedIn) {
      if ($('#syncSignedInEmail')) $('#syncSignedInEmail').textContent = ui.auth.email || '';
      if ($('#syncPlainStatusLine') && SyncUiHelpers) {
        $('#syncPlainStatusLine').textContent = SyncUiHelpers.resolvePlainStatusLine(ui);
      }
      if ($('#syncLastSyncedLabel') && SyncUiHelpers) {
        $('#syncLastSyncedLabel').textContent = SyncUiHelpers.formatSyncTimestamp(ui.lastSyncAt);
      }
      if ($('#syncPendingCountLabel')) {
        $('#syncPendingCountLabel').textContent = String(ui.pendingCount || 0);
      }
      const btnNow = $('#btnCentralSyncNow');
      if (btnNow) {
        btnNow.disabled = Boolean(ui.isManualSyncing || ui.connection === 'OFFLINE');
        btnNow.textContent = ui.isManualSyncing ? 'Syncing…' : 'Sync Now';
      }
    }

    const conflicts = Array.isArray(ui.conflicts) ? ui.conflicts : [];
    const banner = $('#centralSyncConflictsBanner');
    if (banner) {
      banner.classList.toggle('hidden', !(ui.syncEnabled && conflicts.length > 0));
      if ($('#centralSyncConflictsSummary') && conflicts.length > 0) {
        $('#centralSyncConflictsSummary').textContent =
          `${conflicts.length} duplicate bill ${conflicts.length === 1 ? 'number needs' : 'numbers need'} attention`;
      }
    }
  }

  function formatSyncCountsLines(counts) {
    if (!counts) return '';
    return [
      `Bills & Orders: ${Number(counts.bills) || 0}`,
      `Customers: ${Number(counts.customers) || 0}`,
      `Plant Rates: ${Number(counts.plantRates) || 0}`,
      `Payments: ${Number(counts.payments) || 0}`,
      `Notes: ${Number(counts.notes) || 0}`,
      `Tasks: ${Number(counts.todos) || 0}`
    ].map(line => `<div>${escapeHtml(line)}</div>`).join('');
  }

  function renderFirstTimeSyncModal() {
    const modal = $('#firstTimeSyncModal');
    if (!modal) return;
    const ui = state.syncUiState;
    const shouldShow = Boolean(ui?.showFirstTimeModal);
    modal.classList.toggle('hidden', !shouldShow);
    if (!shouldShow) {
      wasFirstTimeModalOpen = false;
      lastDryRunApplied = null;
      return;
    }

    if (!wasFirstTimeModalOpen) {
      wasFirstTimeModalOpen = true;
      lastDryRunApplied = null;
      if ($('#firstTimeSyncResult')) $('#firstTimeSyncResult').classList.add('hidden');
    }

    const statusEl = $('#firstTimeDryRunStatus');
    const countsBox = $('#firstTimeCountsBox');
    if (ui.isLoadingDryRun) {
      if (statusEl) statusEl.textContent = 'Checking how many records exist on this device and in the cloud…';
      if (countsBox) countsBox.classList.add('hidden');
    } else if (ui.dryRun) {
      if (statusEl) statusEl.textContent = 'Compare record counts below and choose how to connect this device:';
      if (countsBox) countsBox.classList.remove('hidden');
      if ($('#firstTimeLocalCounts')) $('#firstTimeLocalCounts').innerHTML = formatSyncCountsLines(ui.dryRun.localCounts);
      if ($('#firstTimeCloudCounts')) $('#firstTimeCloudCounts').innerHTML = formatSyncCountsLines(ui.dryRun.remoteCounts);

      const remoteTotal = (ui.dryRun.remoteCounts?.bills || 0) + (ui.dryRun.remoteCounts?.customers || 0);
      const warnEl = $('#firstTimeUploadWarning');
      if (warnEl) {
        if (remoteTotal > 0) {
          warnEl.textContent = 'Cloud already contains shared records. Uploading may overwrite or collide unless you choose Download & merge.';
          warnEl.classList.remove('hidden');
        } else {
          warnEl.classList.add('hidden');
        }
      }
      if (lastDryRunApplied !== ui.dryRun) {
        lastDryRunApplied = ui.dryRun;
        if (remoteTotal === 0 && $('#radioFirstTimeUpload')) {
          $('#radioFirstTimeUpload').checked = true;
        } else if ($('#radioFirstTimeJoin')) {
          $('#radioFirstTimeJoin').checked = true;
        }
      }
    }

    const errText = ui.dryRunError || ui.firstTimeError || '';
    const errEl = $('#firstTimeSyncError');
    if (errEl) {
      errEl.textContent = errText;
      errEl.classList.toggle('hidden', !errText);
    }

    const btnConfirm = $('#btnConfirmFirstTimeSync');
    if (btnConfirm) {
      btnConfirm.disabled = Boolean(ui.isLoadingDryRun || ui.isRunningFirstTime || !ui.dryRun);
      btnConfirm.textContent = ui.isRunningFirstTime ? 'Starting Sync…' : 'Confirm & Start Sync';
    }
  }

  function renderSyncConflictsModal() {
    const modal = $('#syncConflictsModal');
    const listEl = $('#syncConflictsList');
    if (!modal || !listEl || modal.classList.contains('hidden')) return;

    const conflicts = state.syncUiState?.conflicts || [];
    if (conflicts.length === 0) {
      closeModal('syncConflictsModal');
      return;
    }

    listEl.innerHTML = '';
    conflicts.forEach(c => {
      const seriesLabel = c.series === 'order' ? 'Order' : 'Memo';
      const otherNote = c.otherCustomerName || c.otherDate
        ? `Matches ${c.otherCustomerName || 'another bill'} (${c.otherDate || ''})`
        : 'Another device claimed this number first.';
      const card = document.createElement('div');
      card.className = 'p-3 rounded-xl border border-red-200 bg-[#FFFDF9] space-y-2';
      card.innerHTML = `
        <div class="flex items-center justify-between gap-2">
          <div class="font-bold text-[#8B1527]">${escapeHtml(seriesLabel)} #${escapeHtml(c.memoNumber)}</div>
          <div class="font-mono font-bold text-[#1F1A1C]">${escapeHtml(formatInr(c.grandTotal || 0, false))}</div>
        </div>
        <div class="text-[11px] text-[#1F1A1C]">${escapeHtml(c.customerName || 'Walk-in Customer')} • ${escapeHtml(c.date || '')}</div>
        <div class="text-[11px] text-[#C62828] font-medium">${escapeHtml(otherNote)}</div>
        <div class="flex items-center justify-end gap-2 pt-1">
          <button type="button" class="btn-conflict-keep px-2.5 py-1 rounded-lg border border-gray-300 bg-white hover:bg-gray-50 text-gray-700 font-semibold text-[11px]">Keep As Is</button>
          <button type="button" class="btn-conflict-choose px-3 py-1 rounded-lg bg-[#8B1527] hover:bg-[#5E0B19] text-white font-bold text-[11px]">Choose New Number</button>
        </div>
      `;
      card.querySelector('.btn-conflict-keep').addEventListener('click', () => {
        SyncController?.keepConflictAsIs(c.billId);
        renderHistoryView();
      });
      card.querySelector('.btn-conflict-choose').addEventListener('click', () => {
        closeModal('syncConflictsModal');
        openConflictResolveModal(c.billId);
      });
      listEl.appendChild(card);
    });
  }

  function openConflictResolveModal(billId) {
    const conflicts = state.syncUiState?.conflicts || [];
    const conflict = conflicts.find(c => String(c.billId) === String(billId));
    const memo = DB.getMemoById(billId);
    if (!conflict && !memo) return;

    state.pendingResolveConflictId = String(billId);
    const numStr = conflict ? conflict.memoNumber : String(memo.memoNumber || '');
    const isOrder = conflict ? conflict.series === 'order' : Domain.parseMemoType(memo.memoType) === 'ORDER';
    const liveNext = isOrder ? (state.syncUiState?.liveNextOrderNumber || 101) : (state.syncUiState?.liveNextMemoNumber || 1001);
    const suggested = conflict?.suggestedNumber || Math.max(liveNext, (Number(numStr) || 0) + 1);

    if ($('#syncDupResolveDesc')) {
      $('#syncDupResolveDesc').textContent =
        `${isOrder ? 'Order' : 'Memo'} #${numStr} for ${conflict?.customerName || memo?.customerName || 'Walk-in'} collided with another device. Enter a free number below:`;
    }
    if ($('#syncDupResolveNumberInput')) $('#syncDupResolveNumberInput').value = String(suggested);
    const sugBtn = $('#btnUseSuggestedDupNumber');
    if (sugBtn) {
      sugBtn.textContent = `Use suggested next free: #${suggested}`;
      sugBtn.dataset.suggested = String(suggested);
      sugBtn.classList.remove('hidden');
    }
    if ($('#syncDupResolveError')) $('#syncDupResolveError').classList.add('hidden');
    openModal('syncDuplicateResolveModal');
  }

  function updateEditorNumberSyncRow() {
    const row = $('#editorNumberSyncRow');
    if (!row) return;
    const syncOn = Boolean(SyncController && SyncController.isEnabled());
    row.classList.toggle('hidden', !syncOn);
    if (!syncOn) return;

    const ui = state.syncUiState || SyncController.getUiState();
    const isOrder = state.memoType === 'ORDER';
    const liveNext = isOrder ? (Number(ui?.liveNextOrderNumber) || 101) : (Number(ui?.liveNextMemoNumber) || 1001);
    const snapBtn = $('#btnSnapToLiveNumber');
    if (snapBtn) {
      const showSnap = !state.currentMemoId && state.numberTouchedByUser && String(state.memoNumber || '').trim() !== String(liveNext);
      snapBtn.classList.toggle('hidden', !showSnap);
      if (showSnap) {
        snapBtn.textContent = `↻ Next free: #${liveNext} - live`;
        snapBtn.dataset.liveNum = String(liveNext);
      }
    }

    const offlineBadge = $('#editorOfflineUnconfirmedBadge');
    if (offlineBadge) {
      const unconfirmed = Boolean(state.currentMemoId && SyncController.isUnconfirmedBill(state.currentMemoId));
      offlineBadge.classList.toggle('hidden', !unconfirmed);
    }

    if (!state.numberTouchedByUser && $('#editorTakenNumberHint')) {
      $('#editorTakenNumberHint').classList.add('hidden');
    }
  }

  function scheduleCheckTakenNumberHint() {
    if (takenNumberHintTimer) clearTimeout(takenNumberHintTimer);
    const hintEl = $('#editorTakenNumberHint');
    if (!SyncController || !SyncController.isEnabled()) {
      if (hintEl) hintEl.classList.add('hidden');
      return;
    }
    const rawNum = String($('#editorMemoNumber')?.value || state.memoNumber || '').trim();
    const parsedNum = SyncModels ? SyncModels.parseNumericMemoNumber(rawNum) : (Number(rawNum.replace(/\D+/g, '')) || null);
    if (!parsedNum) {
      if (hintEl) hintEl.classList.add('hidden');
      return;
    }
    const series = state.memoType === 'ORDER' ? 'order' : 'cash';
    const excludeId = state.currentMemoId || null;

    takenNumberHintTimer = setTimeout(async () => {
      const owner = await SyncController.lookupConflictingBillOwner(series, parsedNum, excludeId);
      const currentRaw = String($('#editorMemoNumber')?.value || '').trim();
      if (currentRaw !== rawNum) return;
      if (!hintEl) return;
      if (!owner) {
        hintEl.classList.add('hidden');
        return;
      }
      const who = owner.customerName || 'another bill';
      const when = owner.date ? ` (${owner.date})` : '';
      hintEl.textContent = `#${parsedNum} is already used by ${who}${when}`;
      hintEl.classList.remove('hidden');
    }, 220);
  }

  function renderRemoteEditorBanner() {
    const banner = $('#remoteMemoChangedBanner');
    if (!banner) return;
    const ev = state.remoteEditorBanner;
    const active = Boolean(
      SyncController &&
      SyncController.isEnabled() &&
      ev &&
      state.currentMemoId &&
      String(ev.billId) === String(state.currentMemoId)
    );
    banner.classList.toggle('hidden', !active);
    if (!active) return;

    const isDeleted = ev.kind === 'DELETED';
    if ($('#remoteMemoBannerText')) {
      $('#remoteMemoBannerText').textContent = isDeleted
        ? 'This memo was deleted on another device.'
        : 'This memo was changed on another device.';
    }
    if ($('#btnRemoteBannerLoad')) {
      $('#btnRemoteBannerLoad').classList.toggle('hidden', isDeleted);
    }
    if ($('#btnRemoteBannerKeepMine')) {
      $('#btnRemoteBannerKeepMine').textContent = isDeleted ? 'Keep My Copy' : 'Keep Mine';
    }
  }

  function guardUnconfirmedShare(memo, onProceed) {
    if (!SyncController || !SyncController.isEnabled() || !memo?.id || !SyncController.isUnconfirmedBill(memo.id)) {
      onProceed();
      return;
    }
    state.pendingOfflineShareAction = onProceed;
    if ($('#syncOfflineShareMessage')) {
      $('#syncOfflineShareMessage').textContent =
        `Bill #${memo.memoNumber || ''} was saved offline and its number is not confirmed across devices yet. Sync online first or share anyway?`;
    }
    openModal('syncOfflineShareModal');
  }

  function handleSyncUiChange(nextUi) {
    state.syncUiState = nextUi;
    renderSyncStatusChip();
    renderCentralSyncSettingsSection();
    renderFirstTimeSyncModal();
    renderSyncConflictsModal();

    if (SyncController?.isEnabled() && !state.currentMemoId && !state.numberTouchedByUser) {
      const prevNum = state.memoNumber;
      syncLiveNumberForNewDraft();
      if (state.memoNumber !== prevNum && $('#editorMemoNumber')) {
        $('#editorMemoNumber').value = state.memoNumber;
        updateEditorHeader();
        renderSlipPreview();
      }
    } else {
      updateEditorNumberSyncRow();
    }

    if (state.currentView === 'history') {
      renderHistoryView();
    }
  }

  function handleRemoteBillEvent(ev) {
    if (!ev || !ev.billId) return;
    if (state.currentMemoId && String(ev.billId) === String(state.currentMemoId)) {
      if (ev.kind === 'UPDATED' || ev.kind === 'DELETED') {
        state.remoteEditorBanner = ev;
        renderRemoteEditorBanner();
      }
    }
  }

  function handleSyncDataChanged() {
    updateLedgerTabCounts();
    updateNavbarShopInfo();
    if (state.currentView === 'history') renderHistoryView();
    else if (state.currentView === 'ledger' && state.ledgerTab === 'customers') renderCustomerList();
    else if (state.currentView === 'ledger' && state.ledgerTab === 'rates') renderRatesList();
    else if (state.currentView === 'notes') renderNotesView();
    refreshOpenCustomerProfileIfAny();
  }

  function setSettingsSectionOpen(secKey, open) {
    const body = document.getElementById(SETTINGS_SECTION_BODIES[secKey]);
    const toggle = document.querySelector(`.settings-sec-toggle[data-sec="${secKey}"]`);
    const chev = toggle?.querySelector('.settings-sec-chevron');
    if (!body) return;
    if (open) {
      body.classList.remove('hidden');
      if (chev) chev.textContent = '▾';
    } else {
      body.classList.add('hidden');
      if (chev) chev.textContent = '▸';
    }
  }

  async function refreshSettingsServerInfo() {
    const countsEl = $('#cfgServerCounts');
    const urlsEl = $('#cfgServerUrlsList');
    const badgeEl = $('#cfgServerStatusBadge');
    const conn = DB.getConnectionStatus();
    if (badgeEl) {
      badgeEl.textContent = conn.isBackendOnline ? 'Server connected' : 'Offline - browser only';
      badgeEl.className = conn.isBackendOnline
        ? 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#E6F4EA] text-[#1B6B3A]'
        : 'px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800';
    }
    try {
      const res = await fetch('/api/server-info', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const info = await res.json();
      if (countsEl) {
        countsEl.textContent = `Bills: ${info.billsCount} • Customers: ${info.customersCount} • Plant Rates: ${info.ratesCount}`;
      }
      if (urlsEl) {
        const urls = [...(info.lanUrls || []), info.hostUrl].filter(Boolean);
        urlsEl.innerHTML = urls.map(u => `
          <div class="flex items-center justify-between gap-2 bg-gray-50 border border-gray-200 rounded-lg px-2.5 py-1.5">
            <span class="truncate text-gray-800">${escapeHtml(u)}</span>
            <button type="button" data-url="${escapeHtml(u)}" class="btn-copy-server-url px-2 py-0.5 bg-[#FDF2F4] text-[#8B1527] rounded font-bold shrink-0">Copy</button>
          </div>
        `).join('') || '<div class="text-gray-500">Local server only</div>';
        urlsEl.querySelectorAll('.btn-copy-server-url').forEach(btn => {
          btn.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(btn.dataset.url);
              showToast('Copied server URL', 'success');
            } catch (_e) {}
          });
        });
      }
    } catch (_e) {
      if (countsEl) {
        countsEl.textContent = `Bills: ${DB.getAllMemos().length} • Customers: ${DB.getAllCustomers().length} • Plant Rates: ${DB.getAllRates().length}`;
      }
    }
  }

  function openSettingsView(focusSection = 'shop') {
    Object.keys(SETTINGS_SECTION_BODIES).forEach(k => setSettingsSectionOpen(k, k === focusSection));
    state.settingsBaseline = captureSettingsSnapshot();
    state.settingsDraft = { ...state.settingsBaseline };
    const restored = DraftStore ? DraftStore.read(DraftStore.KEYS.SETTINGS_FORM) : null;
    if (restored && typeof restored === 'object') {
      const safe = DraftStore.sanitizeSettingsDraft(restored);
      state.settingsDraft = { ...state.settingsBaseline, ...safe, geminiApiKey: state.settingsBaseline.geminiApiKey };
      state.settingsDraftRestored = isSettingsDirty();
      if (!state.settingsDraftRestored) {
        DraftStore.clear(DraftStore.KEYS.SETTINGS_FORM);
      }
    } else {
      state.settingsDraftRestored = false;
    }
    const prevRestoring = state.isRestoringDrafts;
    state.isRestoringDrafts = true;
    try {
      applySettingsDraftToDom(state.settingsDraft);
      updateSettingsSaveBar();
    } finally {
      state.isRestoringDrafts = prevRestoring;
    }
    renderSettingsDraftRestoredChip();
    renderAppearanceSection();
    refreshSettingsServerInfo();
    renderCentralSyncSettingsSection();
  }

  function discardSettingsDraft() {
    if (!state.settingsBaseline) return;
    if (DraftStore) DraftStore.clear(DraftStore.KEYS.SETTINGS_FORM);
    state.settingsDraftRestored = false;
    state.settingsDraft = { ...state.settingsBaseline };
    applySettingsDraftToDom(state.settingsDraft);
    updateSettingsSaveBar();
    renderSettingsDraftRestoredChip();
    showToast('Discarded unsaved settings', 'info');
  }

  async function saveSettingsFromView() {
    readSettingsDomIntoDraft();
    const d = state.settingsDraft;
    if (!d) return false;
    if (d.gstin && !Domain.isValidGstin(d.gstin)) {
      setSettingsSectionOpen('shop', true);
      showToast('GSTIN must be blank or 15 alphanumeric characters', 'error');
      return false;
    }

    const p = DB.getBusinessProfile();
    const { geminiApiKey, ...serverFields } = d;
    const updated = await DB.saveBusinessProfile({
      ...p,
      ...serverFields,
      phone: serverFields.phoneNumber,
      signerName: serverFields.authorizedSignatory,
      termsNote: serverFields.termsAndFooter,
      defaultTaxPercentage: serverFields.taxPercentage
    });
    DB.setGeminiApiKey(geminiApiKey);

    if (DraftStore) DraftStore.clear(DraftStore.KEYS.SETTINGS_FORM);
    state.settingsDraftRestored = false;
    state.settingsBaseline = captureSettingsSnapshot(updated, geminiApiKey);
    state.settingsDraft = { ...state.settingsBaseline };
    updateSettingsSaveBar();
    renderSettingsDraftRestoredChip();
    syncSlipThemeFromProfile();
    updateNavbarShopInfo();
    if (!state.currentMemoId) {
      state.memoNumber = state.memoType === 'ORDER'
        ? String(updated.nextOrderNumber || state.memoNumber)
        : String(updated.nextMemoNumber || state.memoNumber);
      syncInputsFromState();
    }
    recalculateTotalsAndRender();
    showToast('Settings saved', 'success');
    return true;
  }

  function attemptLeaveSettings(onProceed) {
    if (state.currentView === 'settings' && isSettingsDirty()) {
      state.pendingSettingsExitAction = onProceed;
      openModal('unsavedSettingsModal');
      return;
    }
    onProceed();
  }

  // =========================================================================
  // Slip Preview (Classic & Modern - NO hardcoded dummy fallbacks)
  // =========================================================================
  function buildCurrentMemoSnapshot(calcInput = null) {
    const isOrder = state.memoType === 'ORDER';
    const calc = calcInput || getCalculation();
    const validItems = state.items
      .filter(it => String(it.description || '').trim() !== '' || (Number(it.rate) || 0) > 0)
      .map(it => {
        const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
        const r = Number(it.rate) || 0;
        return {
          description: String(it.description || '').trim(),
          quantity: q,
          rate: r,
          amount: Domain.round2(q * r)
        };
      });

    return {
      memoType: isOrder ? 'ORDER' : 'CASH',
      orderStatus: isOrder ? Domain.parseOrderStatus(state.orderStatus) : '',
      linkedMemoId: isOrder ? String(state.linkedMemoId || '') : '',
      memoNumber: $('#editorMemoNumber')?.value || state.memoNumber || '',
      date: $('#editorDate')?.value || state.date || getTodayFormatted(),
      dueDate: isOrder ? String(state.dueDate || '').trim() : '',
      customerName: $('#editorCustomerName')?.value || state.customerName || '',
      customerMobile: $('#editorCustomerMobile')?.value || state.customerMobile || '',
      customerAddress: $('#editorCustomerAddress')?.value || state.customerAddress || '',
      items: validItems,
      subtotal: calc.subtotal,
      discount: Number(state.discount) || 0,
      discountType: state.discountType,
      taxPercentage: Number(state.taxPercentage) || 0,
      taxAmount: calc.taxAmount,
      previousDues: isOrder ? 0 : (Number(state.previousDues) || 0),
      grandTotal: calc.grandTotal,
      paidAmount: calc.effectivePaid,
      balanceDue: calc.balanceDue,
      paymentMethod: (isOrder && String(state.paymentMethod || '').toLowerCase() === 'credit') ? 'Cash' : (state.paymentMethod || 'Cash'),
      paymentStatusNote: isOrder
        ? String(state.dueNote || '').trim()
        : (calc.balanceDue > 0.009 ? (String(state.dueNote || '').trim() || 'Carry Forward') : 'Fully Paid'),
      notes: String(state.notes || '').trim(),
      isWholesale: Boolean(state.isWholesale)
    };
  }

  function getActiveLayoutKey() {
    return state.slipTheme === 'modern' ? 'modern_receipt' : 'classic_nursery';
  }

  function getBillProfileForRenderer() {
    const p = DB.getBusinessProfile() || {};
    return {
      ...p,
      phone: p.phone || p.phoneNumber || '',
      signerName: p.signerName || p.authorizedSignatory || '',
      termsNote: p.termsNote || p.termsAndFooter || ''
    };
  }

  function billContext(memo) {
    return {
      memo: memo || buildCurrentMemoSnapshot(),
      profile: getBillProfileForRenderer(),
      layout: getActiveLayoutKey()
    };
  }

  async function exportBillJpegWithToast(memo) {
    try {
      const c = billContext(memo);
      const pages = await window.CashmemoBillRenderer.exportBillAsJpegs(c.memo, c.profile, c.layout);
      showToast(`Exported ${pages.length} JPEG ${pages.length === 1 ? 'page' : 'pages'}`, 'success');
      return pages;
    } catch (e) {
      showToast(`JPEG export failed: ${e.message}`, 'error');
      return [];
    }
  }

  async function exportBillPdfWithToast(memo) {
    try {
      const c = billContext(memo);
      const res = await window.CashmemoBillRenderer.exportBillAsPdf(c.memo, c.profile, c.layout);
      showToast(`Exported ${res.pagesCount}-page PDF`, 'success');
      return res;
    } catch (e) {
      showToast(`PDF export failed: ${e.message}`, 'error');
      return null;
    }
  }

  function mountPrintSheet(memo, profile, layout) {
    unmountPrintSheet();
    const R = window.CashmemoBillRenderer;
    const sheet = document.createElement('div');
    sheet.id = 'billPrintSheet';
    R.renderBillCanvases(memo, profile, layout, { width: R.LOGICAL_W, height: R.LOGICAL_H }).forEach((p) => {
      p.canvas.className = 'bill-print-page';
      sheet.appendChild(p.canvas);
    });
    document.body.appendChild(sheet);
    document.body.classList.add('printing-bill');
  }

  function unmountPrintSheet() {
    const old = document.getElementById('billPrintSheet');
    if (old) old.remove();
    document.body.classList.remove('printing-bill');
  }

  async function printMemoDocument(memo) {
    try {
      await window.CashmemoBillRenderer.ensureFontsLoaded();
      const c = billContext(memo);
      mountPrintSheet(c.memo, c.profile, c.layout);
      window.print();
    } catch (e) {
      unmountPrintSheet();
      showToast(`Print failed: ${e.message}`, 'error');
    }
  }

  window.addEventListener('beforeprint', () => {
    if (document.body.classList.contains('printing-bill')) return;
    const review = $('#viewReview');
    if (!review || review.classList.contains('hidden')) return;
    mountPrintSheet(buildCurrentMemoSnapshot(), getBillProfileForRenderer(), getActiveLayoutKey());
  });
  window.addEventListener('afterprint', unmountPrintSheet);

  function updateUpiQrModalView() {
    const profile = DB.getBusinessProfile();
    const rawAmt = String($('#upiQrAmountInput')?.value || '').trim();
    const amt = rawAmt === '' ? 0 : Math.max(0, Number(rawAmt) || 0);
    const noteEl = $('#upiQrNoteInput');
    const note = noteEl
      ? (String(noteEl.value || '').trim() || state.upiQrNote || profile.upiDefaultNote || 'Nursery Bill')
      : (state.upiQrNote || profile.upiDefaultNote || 'Nursery Bill');
    const uri = Domain.buildUpiUri(
      profile.upiVpa,
      profile.shopNameEnglish || profile.shopNameHindi || 'Nursery',
      amt,
      note
    );
    $('#upiQrVpaLabel').textContent = profile.upiVpa || '';
    $('#upiQrStatusText').textContent = amt > 0.009
      ? `Fixed amount: ₹ ${window.CashmemoBillRenderer.formatIndianNumber(amt)} (${note})`
      : 'Permanent QR (customer enters amount in UPI app)';

    const box = $('#upiQrBox');
    if (box && window.QRCode && uri) {
      box.innerHTML = '';
      new window.QRCode(box, {
        text: uri,
        width: 220,
        height: 220,
        colorDark: '#1F1A1C',
        colorLight: '#FFFFFF',
        correctLevel: window.QRCode.CorrectLevel.M
      });
    }
  }

  function openUpiQrModal(defaultAmount, note = '') {
    const profile = DB.getBusinessProfile();
    if (!Domain.isValidUpiVpa(profile.upiVpa)) {
      showToast('Set a valid UPI ID in Settings first', 'error');
      return;
    }
    const resolvedNote = String(note || '').trim() || String(profile.upiDefaultNote || '').trim() || 'Nursery Payment';
    state.upiQrNote = resolvedNote;
    if ($('#upiQrNoteInput')) $('#upiQrNoteInput').value = resolvedNote;
    $('#upiQrAmountInput').value = defaultAmount > 0.009 ? formatEditable(defaultAmount) : '';
    updateUpiQrModalView();
    openModal('upiQrModal');
  }

  let slipPreviewTimer = 0;
  function renderSlipPreview(calcInput = null) {
    const container = $('#slipPreviewContainer');
    if (!container || !window.CashmemoBillRenderer) return;
    clearTimeout(slipPreviewTimer);
    slipPreviewTimer = setTimeout(() => {
      const snapshot = buildCurrentMemoSnapshot(calcInput);
      window.CashmemoBillRenderer.renderBillIntoElement(
        container,
        snapshot,
        getBillProfileForRenderer(),
        getActiveLayoutKey()
      );
    }, 60);
  }

  // =========================================================================
  // Scan & AI Paste Flow (Bills & Plant Rates)
  // =========================================================================
  function renderScanView() {
    const profile = DB.getBusinessProfile();
    const isGemini = (profile.scanEngine || 'gemini') !== 'other_ai';
    const gBtn = $('#btnScanEngineGemini');
    const oBtn = $('#btnScanEngineOther');
    if (gBtn && oBtn) {
      gBtn.className = isGemini
        ? 'px-3.5 py-1.5 bg-[#8B1527] text-white transition-colors'
        : 'px-3.5 py-1.5 bg-white text-gray-700 hover:bg-gray-50 transition-colors';
      oBtn.className = !isGemini
        ? 'px-3.5 py-1.5 bg-[#8B1527] text-white transition-colors'
        : 'px-3.5 py-1.5 bg-white text-gray-700 hover:bg-gray-50 transition-colors';
    }

    const mode = profile.translationMode || 'english_with_hindi';
    document.querySelectorAll('.scan-trans-chip').forEach(btn => {
      const active = btn.dataset.mode === mode;
      btn.className = active
        ? 'scan-trans-chip px-2.5 py-1 rounded-full font-bold border border-[#8B1527] bg-[#8B1527] text-white'
        : 'scan-trans-chip px-2.5 py-1 rounded-full font-semibold border border-gray-300 bg-white text-gray-700 hover:border-[#8B1527]/50';
    });

    const hasKey = Boolean(DB.getGeminiApiKey().trim());
    const model = profile.geminiModel || 'gemini-3.5-flash';
    const keyBtn = $('#btnScanKeyConfig');
    if (keyBtn) {
      keyBtn.textContent = hasKey ? `✨ Gemini AI • ${model}` : '🔑 Set Free Gemini API Key';
      keyBtn.className = hasKey
        ? 'px-3 py-1.5 rounded-full border border-[#1B6B3A]/40 bg-[#E6F4EA] text-[#1B6B3A] text-xs font-bold'
        : 'px-3 py-1.5 rounded-full border border-[#8B1527]/30 bg-[#FDF2F4] text-[#8B1527] text-xs font-bold';
    }
    const keyHint = $('#scanKeyStatusHint');
    if (keyHint) {
      keyHint.textContent = hasKey
        ? `Gemini key saved in this browser (${model})`
        : 'No Gemini key saved yet (stored in localStorage only)';
    }

    renderRateEngineControls();
  }

  function showScanStatus(message, tone = 'info') {
    const el = $('#scanStatusBanner');
    if (!el) return;
    if (!message) {
      el.classList.add('hidden');
      return;
    }
    const styles = {
      info: 'p-3 rounded-xl border border-blue-200 bg-blue-50 text-blue-900 text-xs font-semibold',
      success: 'p-3 rounded-xl border border-[#1B6B3A]/30 bg-[#E6F4EA] text-[#1B6B3A] text-xs font-semibold',
      error: 'p-3 rounded-xl border border-[#C62828]/30 bg-[#FFF1F2] text-[#C62828] text-xs font-semibold'
    };
    el.className = styles[tone] || styles.info;
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function renderGeminiKeyModalChips(detected = null) {
    const listEl = $('#geminiKeyModalModelsList');
    const modelInp = $('#geminiKeyModalModel');
    if (!listEl || !modelInp) return;
    const current = String(modelInp.value || '').trim() || 'gemini-3.5-flash';
    const base = ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];
    const combined = Array.isArray(detected) && detected.length > 0 ? [...detected, ...base] : [current, ...base];
    const unique = [];
    combined.forEach(m => {
      const clean = String(m || '').trim();
      if (clean && !unique.includes(clean)) unique.push(clean);
    });
    listEl.innerHTML = '';
    unique.slice(0, 5).forEach(m => {
      const active = m === current;
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.textContent = m;
      chip.className = active
        ? 'px-2.5 py-1 rounded-full bg-[#8B1527] text-white border border-[#8B1527] font-mono text-[11px] font-bold'
        : 'px-2.5 py-1 rounded-full bg-[#FDF2F4] text-[#8B1527] border border-[#8B1527]/30 font-mono text-[11px] font-bold';
      chip.addEventListener('click', () => {
        modelInp.value = m;
        renderGeminiKeyModalChips(detected);
      });
      listEl.appendChild(chip);
    });
  }

  function openGeminiKeyModal() {
    const profile = DB.getBusinessProfile();
    const inp = $('#geminiKeyModalInput');
    if (inp) {
      inp.value = DB.getGeminiApiKey();
      inp.type = 'password';
    }
    if ($('#btnToggleGeminiKeyVis')) $('#btnToggleGeminiKeyVis').textContent = 'Show';
    if ($('#geminiKeyModalModel')) {
      $('#geminiKeyModalModel').value = profile.geminiModel || 'gemini-3.5-flash';
      renderGeminiKeyModalChips(state.availableFlashModels);
    }
    openModal('geminiKeyModal');
    setTimeout(() => $('#geminiKeyModalInput')?.focus(), 40);
  }

  function updateMemoPasteModalUi() {
    const profile = DB.getBusinessProfile();
    const mode = profile.translationMode || 'english_with_hindi';
    document.querySelectorAll('.paste-trans-chip').forEach(btn => {
      const active = btn.dataset.mode === mode;
      btn.className = active
        ? 'paste-trans-chip px-2 py-1 rounded-full font-bold border border-[#8B1527] bg-[#8B1527] text-white text-[11px]'
        : 'paste-trans-chip px-2 py-1 rounded-full font-semibold border border-gray-300 bg-white text-gray-700 text-[11px]';
    });
    if (window.CashmemoAiParser) {
      $('#memoPromptPreviewText').textContent = window.CashmemoAiParser.AiPrompts.getMemoPrompt(mode);
    }

    const imgWrap = $('#memoPasteImgThumbWrap');
    const imgEl = $('#memoPasteImgThumb');
    if (imgWrap && imgEl) {
      if (state.scanImagePreviewUrl) {
        imgEl.src = state.scanImagePreviewUrl;
        imgWrap.classList.remove('hidden');
      } else {
        imgWrap.classList.add('hidden');
      }
    }

    const raw = $('#memoPasteTextarea')?.value || '';
    const parsed = window.CashmemoAiParser ? window.CashmemoAiParser.parseMemoText(raw) : null;
    const count = parsed && Array.isArray(parsed.items) ? parsed.items.length : 0;
    const countEl = $('#memoPasteLiveCount');
    if (countEl) {
      countEl.textContent = count === 1 ? '1 item found' : `${count} items found`;
      countEl.className = count > 0
        ? 'px-2 py-0.5 rounded-full bg-[#E6F4EA] text-[#1B6B3A] font-bold text-[11px]'
        : 'px-2 py-0.5 rounded-full bg-gray-100 text-gray-600 font-bold text-[11px]';
    }
    const revBtn = $('#btnReviewParsedMemo');
    if (revBtn) revBtn.disabled = !parsed || (count === 0 && !parsed.customerName);
    scheduleSaveScannerDialogDraft();
  }

  function openMemoPasteModal() {
    updateMemoPasteModalUi();
    openModal('aiPasteMemoModal');
    scheduleSaveScannerDialogDraft();
    setTimeout(() => $('#memoPasteTextarea')?.focus(), 40);
  }

  function renderAiScanReviewItemsList() {
    const box = $('#aiRevItemsList');
    if (!box || !state.aiReviewDraft) return;
    box.innerHTML = '';

    (state.aiReviewDraft.items || []).forEach((it, idx) => {
      const uncertain = Boolean(it.uncertain) || (Number(it.rate) || 0) <= 0;
      const row = document.createElement('div');
      row.className = `bg-white border rounded-xl p-2.5 flex flex-wrap items-center gap-2 text-xs ${uncertain ? 'border-amber-400 bg-amber-50/30' : 'border-[#E2D9D0]'}`;
      row.innerHTML = `
        <span class="font-mono font-bold text-gray-500">#${idx + 1}</span>
        <input type="text" data-idx="${idx}" class="airev-desc flex-1 min-w-[140px] border border-gray-300 rounded-lg px-2 py-1 font-semibold" value="${escapeHtml(it.description)}" />
        <input type="number" step="any" min="0" data-idx="${idx}" class="airev-qty w-16 border border-gray-300 rounded-lg px-2 py-1 text-center font-mono" value="${escapeHtml(it.quantity)}" />
        <input type="number" step="any" min="0" data-idx="${idx}" class="airev-rate w-20 border border-gray-300 rounded-lg px-2 py-1 text-right font-mono font-bold" value="${escapeHtml(it.rate)}" />
        ${uncertain ? '<span class="text-[10px] font-bold text-amber-800">? Check</span>' : ''}
        <button type="button" data-idx="${idx}" class="airev-del px-2 py-1 text-[#C62828] font-bold">✕</button>
      `;
      box.appendChild(row);
    });

    box.querySelectorAll('.airev-desc').forEach(inp => {
      inp.addEventListener('input', e => {
        state.aiReviewDraft.items[Number(e.target.dataset.idx)].description = e.target.value;
        scheduleSaveScannerDialogDraft();
      });
    });
    box.querySelectorAll('.airev-qty').forEach(inp => {
      inp.addEventListener('input', e => {
        state.aiReviewDraft.items[Number(e.target.dataset.idx)].quantity = Math.max(0, Number(e.target.value) || 0);
        scheduleSaveScannerDialogDraft();
      });
    });
    box.querySelectorAll('.airev-rate').forEach(inp => {
      inp.addEventListener('input', e => {
        const idx = Number(e.target.dataset.idx);
        state.aiReviewDraft.items[idx].rate = Math.max(0, Number(e.target.value) || 0);
        state.aiReviewDraft.items[idx].uncertain = false;
        scheduleSaveScannerDialogDraft();
      });
    });
    box.querySelectorAll('.airev-del').forEach(btn => {
      btn.addEventListener('click', e => {
        state.aiReviewDraft.items.splice(Number(e.target.dataset.idx), 1);
        renderAiScanReviewItemsList();
        scheduleSaveScannerDialogDraft();
      });
    });
  }

  function openAiScanReviewModal(parsed) {
    state.aiReviewDraft = {
      customerName: parsed.customerName || '',
      customerMobile: parsed.customerMobile || '',
      customerAddress: parsed.customerAddress || '',
      date: parsed.date || getTodayFormatted(),
      memoNumber: parsed.memoNumber || '',
      discount: Number(parsed.discount) || 0,
      taxPercentage: Number(parsed.taxPercentage) || 0,
      previousDues: Number(parsed.previousDues) || 0,
      paidAmount: parsed.paidAmount,
      items: (parsed.items || []).map(it => ({ ...it }))
    };
    $('#aiRevCustName').value = state.aiReviewDraft.customerName;
    $('#aiRevCustMobile').value = state.aiReviewDraft.customerMobile;
    $('#aiRevCustAddress').value = state.aiReviewDraft.customerAddress;
    $('#aiRevDate').value = state.aiReviewDraft.date;
    $('#aiRevMemoNum').value = state.aiReviewDraft.memoNumber;
    $('#aiRevDiscount').value = state.aiReviewDraft.discount > 0 ? formatEditable(state.aiReviewDraft.discount) : '';
    $('#aiRevPrevDues').value = state.aiReviewDraft.previousDues > 0 ? formatEditable(state.aiReviewDraft.previousDues) : '';
    renderAiScanReviewItemsList();
    openModal('aiScanReviewModal');
    scheduleSaveScannerDialogDraft();
  }

  function applyAiScanReviewToBill() {
    if (!state.aiReviewDraft) return;
    const profile = DB.getBusinessProfile();
    const rates = DB.getAllRates();

    state.currentMemoId = null;
    state.createdAt = null;
    state.memoType = 'CASH';
    state.orderStatus = 'PENDING';
    state.dueDate = '';
    state.linkedOrderId = '';
    state.memoNumber = String($('#aiRevMemoNum').value || '').trim() || String(profile.nextMemoNumber || 1001);
    state.date = String($('#aiRevDate').value || '').trim() || getTodayFormatted();
    state.customerName = String($('#aiRevCustName').value || '').trim();
    state.customerMobile = String($('#aiRevCustMobile').value || '').trim();
    state.customerAddress = String($('#aiRevCustAddress').value || '').trim();
    state.discount = Math.max(0, Number($('#aiRevDiscount').value) || 0);
    state.discountType = 'amount';
    if (Number(state.aiReviewDraft.taxPercentage) > 0) {
      state.taxPercentage = Number(state.aiReviewDraft.taxPercentage);
    }
    state.previousDues = Math.max(0, Number($('#aiRevPrevDues').value) || 0);
    state.userOverrodeTier = false;
    state.lastAutoAppliedTierKey = '';
    state.isReorderMode = false;

    const extracted = (state.aiReviewDraft.items || []).map(it => {
      const desc = String(it.description || '').trim();
      const q = Number(it.quantity) || 1;
      const r = Number(it.rate) || 0;
      const match = rates.find(rt => Domain.PlantNameMatcher.matches(rt.name, desc));
      const base = createEmptyItem();
      return {
        ...base,
        description: desc,
        quantity: q,
        rate: r,
        amount: Domain.round2(q * r),
        linkedRateId: match ? match.id : null,
        isCustomPrice: match ? (Math.abs(r - resolveTierPrice(match, state.isWholesale)) > 0.009) : false
      };
    }).filter(it => it.description);

    state.items = extracted.length > 0 ? extracted : [createEmptyItem()];
    state.activeItemId = state.items[0] ? state.items[0].id : null;

    const paidRaw = String(state.aiReviewDraft.paidAmount ?? '').trim();
    if (paidRaw !== '' && Number.isFinite(Number(paidRaw)) && Number(paidRaw) > 0) {
      state.hasCustomPayment = true;
      state.paidAmount = Math.max(0, Number(paidRaw));
    } else {
      state.hasCustomPayment = false;
      state.paidAmount = 0;
    }

    if (DraftStore) DraftStore.clear(DraftStore.KEYS.SCANNER_DIALOG);
    state.aiReviewDraft = null;
    closeModal('aiScanReviewModal');
    closeModal('aiPasteMemoModal');
    switchView('review');
    syncInputsFromState();
    renderItemsTable();
    recalculateTotalsAndRender();
    maybeAutoApplyRememberedTier(state.customerName || state.customerMobile);
    showToast(`Loaded ${state.items.length} scanned items into editor`, 'success');
  }

  async function handleBillImageFile(file) {
    if (!file || !window.CashmemoGeminiService) return;
    try {
      showScanStatus('Preparing image...', 'info');
      const { base64, mimeType, previewDataUrl } = await window.CashmemoGeminiService.compressImageFileToBase64(file);
      state.scanImagePreviewUrl = previewDataUrl;
      const prevBox = $('#scanPreviewBox');
      const prevImg = $('#scanPreviewImg');
      if (prevBox && prevImg) {
        prevImg.src = previewDataUrl;
        prevBox.classList.remove('hidden');
      }

      const profile = DB.getBusinessProfile();
      if ((profile.scanEngine || 'gemini') === 'other_ai') {
        showScanStatus('Copy the prompt, run it in your AI app with this image, then paste the result.', 'info');
        openMemoPasteModal();
        return;
      }

      const apiKey = DB.getGeminiApiKey();
      if (!apiKey) {
        showScanStatus('No Gemini API key set. Enter your key or switch to Other AI.', 'error');
        openGeminiKeyModal();
        return;
      }

      showScanStatus('Scanning bill with Gemini...', 'info');
      const prompt = window.CashmemoAiParser.AiPrompts.getMemoPrompt(profile.translationMode || 'english_with_hindi');
      const res = await window.CashmemoGeminiService.scanImageWithFallback({
        apiKey,
        preferredModel: profile.geminiModel || 'gemini-3.5-flash',
        prompt,
        base64,
        mimeType,
        expectJson: true,
        onFallbackModel: async (fallbackModel) => {
          await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), geminiModel: fallbackModel });
        }
      });

      const parsed = window.CashmemoAiParser.parseMemoText(res.text);
      if (!parsed || (!parsed.items.length && !parsed.customerName)) {
        showScanStatus('Gemini responded, but no bill items could be parsed. Opening Paste/Review...', 'error');
        $('#memoPasteTextarea').value = res.text;
        openMemoPasteModal();
        return;
      }
      showScanStatus(`Extracted ${parsed.items.length} items using ${res.modelUsed}`, 'success');
      openAiScanReviewModal(parsed);
    } catch (err) {
      showScanStatus(err.message || 'Scan failed', 'error');
      showToast(err.message || 'Scan failed', 'error');
    }
  }

  async function handleRateImageFile(file) {
    if (!file || !window.CashmemoGeminiService) return;
    const profile = DB.getBusinessProfile();
    if ((profile.scanEngine || 'gemini') === 'other_ai') {
      openRatePasteModal();
      return;
    }
    const apiKey = DB.getGeminiApiKey();
    if (!apiKey) {
      showToast('Set your Gemini API key first (or switch to Other AI)', 'error');
      openGeminiKeyModal();
      return;
    }

    try {
      showToast('Scanning plant rate list with Gemini...', 'info');
      const { base64, mimeType, previewDataUrl } = await window.CashmemoGeminiService.compressImageFileToBase64(file);
      const prompt = window.CashmemoAiParser.AiPrompts.getRateListPrompt(profile.rateNameStyle || 'roman_with_hindi');
      const res = await window.CashmemoGeminiService.scanImageWithFallback({
        apiKey,
        preferredModel: profile.geminiModel || 'gemini-3.5-flash',
        prompt,
        base64,
        mimeType,
        expectJson: false,
        onFallbackModel: async (fallbackModel) => {
          await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), geminiModel: fallbackModel });
        }
      });
      const parsed = window.CashmemoAiParser.parseRateList(res.text);
      if (parsed.length === 0) {
        $('#ratePasteTextarea').value = res.text;
        openRatePasteModal();
        showToast('Review raw text from Gemini', 'info');
        return;
      }
      openRateImportReviewModal(parsed, { source: 'scan', imageUrl: previewDataUrl });
    } catch (err) {
      showToast(err.message || 'Rate scan failed', 'error');
    }
  }

  // =========================================================================
  // Wire UI Event Listeners
  // =========================================================================
  function bindEvents() {
    // Navbar view navigation
    $('#btnNavReview')?.addEventListener('click', () => switchView('review'));
    $('#btnNavLedger')?.addEventListener('click', () => switchView('ledger', state.ledgerTab));
    $('#btnNavScan')?.addEventListener('click', () => switchView('scan'));
    $('#tabLedgerCustomers')?.addEventListener('click', () => switchLedgerTab('customers'));
    $('#tabLedgerRates')?.addEventListener('click', () => switchLedgerTab('rates'));

    $('#btnNewMemo')?.addEventListener('click', handleNewMemoClick);
    $('#btnClearHeaderDraft')?.addEventListener('click', handleNewMemoClick);
    $('#btnClearAndStartNew')?.addEventListener('click', handleNewMemoClick);
    $('#btnSaveMemo')?.addEventListener('click', () => handleSaveMemo(false));
    $('#btnPrintMemo')?.addEventListener('click', () => handleSaveMemo(true));

    $('#btnOpenHistory')?.addEventListener('click', openHistoryView);
    $('#btnNavNotes')?.addEventListener('click', () => switchView('notes'));
    $('#btnOpenSettings')?.addEventListener('click', () => switchView('settings'));
    $('#btnSettingsBack')?.addEventListener('click', () => attemptLeaveSettings(() => switchView('review')));
    $('#btnOpenBackup')?.addEventListener('click', () => openModal('backupModal'));
    $('#btnOpenShortcuts')?.addEventListener('click', () => openModal('shortcutsModal'));

    // Modal close buttons
    document.querySelectorAll('.btn-close-modal').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const modal = e.target.closest('.modal-backdrop, .drawer-backdrop');
        if (modal) attemptCloseModalWithDraftGuard(modal.id);
      });
    });

    // Shared Discard Changes dialog & inline Draft Restored chips
    $('#btnDiscardKeepEditing')?.addEventListener('click', () => closeDiscardChangesDialog(false));
    $('#btnDiscardConfirm')?.addEventListener('click', () => closeDiscardChangesDialog(true));
    $('#btnDiscardEditorDraft')?.addEventListener('click', () => {
      if (DraftStore) DraftStore.clear(DraftStore.KEYS.EDITOR);
      resetBlankMemo();
      showToast('Draft discarded', 'info');
    });
    $('#btnDiscardSettingsDraft')?.addEventListener('click', discardSettingsDraft);

    // Confirm dialog
    $('#btnConfirmCancel')?.addEventListener('click', () => closeConfirmDialog(true));
    $('#btnConfirmOk')?.addEventListener('click', async () => {
      const cb = confirmCallback;
      closeConfirmDialog(false);
      if (typeof cb === 'function') await cb();
    });

    // Review editor header & customer inputs
    $('#btnDocTypeCash')?.addEventListener('click', () => handleToggleMemoType('CASH'));
    $('#btnDocTypeOrder')?.addEventListener('click', () => handleToggleMemoType('ORDER'));

    $('#editorDueDatePicker')?.addEventListener('change', (e) => {
      state.dueDate = isoDateToDdMmYyyy(e.target.value || '');
      updateEditorHeader();
      renderSlipPreview();
      scheduleSaveEditorDraft();
    });
    $('#btnClearDueDate')?.addEventListener('click', () => {
      state.dueDate = '';
      if ($('#editorDueDatePicker')) $('#editorDueDatePicker').value = '';
      updateEditorHeader();
      renderSlipPreview();
      scheduleSaveEditorDraft();
    });
    document.querySelectorAll('.order-status-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (state.memoType !== 'ORDER') return;
        state.orderStatus = Domain.parseOrderStatus(btn.dataset.status);
        updateOrderStatusChipsUi();
        scheduleSaveEditorDraft();
      });
    });

    $('#editorMemoNumber')?.addEventListener('input', (e) => {
      state.memoNumber = e.target.value;
      state.numberTouchedByUser = true;
      updateEditorHeader();
      renderSlipPreview();
      scheduleCheckTakenNumberHint();
      scheduleSaveEditorDraft();
    });
    $('#btnSnapToLiveNumber')?.addEventListener('click', () => {
      state.numberTouchedByUser = false;
      syncLiveNumberForNewDraft();
      if ($('#editorMemoNumber')) $('#editorMemoNumber').value = state.memoNumber;
      if ($('#editorTakenNumberHint')) $('#editorTakenNumberHint').classList.add('hidden');
      updateEditorHeader();
      renderSlipPreview();
    });
    $('#btnRemoteBannerKeepMine')?.addEventListener('click', () => {
      state.remoteEditorBanner = null;
      renderRemoteEditorBanner();
    });
    $('#btnRemoteBannerLoad')?.addEventListener('click', () => {
      const bid = state.remoteEditorBanner?.billId;
      state.remoteEditorBanner = null;
      const latest = bid ? DB.getMemoById(bid) : null;
      if (latest) {
        loadMemoIntoEditor(latest);
      } else {
        renderRemoteEditorBanner();
      }
    });
    $('#editorDate')?.addEventListener('input', (e) => {
      state.date = e.target.value;
      renderSlipPreview();
      scheduleSaveEditorDraft();
    });

    $('#btnTierRetail')?.addEventListener('click', () => applyWholesaleToggle(false, true));
    $('#btnTierWholesale')?.addEventListener('click', () => applyWholesaleToggle(true, true));
    $('#btnApplyLastTier')?.addEventListener('click', () => {
      const target = $('#customerLastTierBanner')?.dataset.lastTier === '1';
      applyWholesaleToggle(target, false);
      state.userOverrodeTier = false;
      updateTierUi();
      showToast(`Switched to ${target ? 'Wholesale' : 'Retail'} (from last bill)`, 'info');
    });

    $('#editorCustomerName')?.addEventListener('input', (e) => {
      autoCapitalizeWordsPreserveCaret(e.target);
      state.customerName = e.target.value;
      renderCustomerSuggestions();
      recalculateTotalsAndRender();
      updateTierUi();
    });
    $('#editorCustomerName')?.addEventListener('blur', () => {
      setTimeout(() => {
        hideCustomerSuggestions();
        maybeAutoApplyRememberedTier(state.customerName);
      }, 160);
    });

    $('#editorCustomerMobile')?.addEventListener('input', (e) => {
      state.customerMobile = e.target.value;
      if (state.customerMobile.trim().length > 0) {
        hideCustomerSuggestions();
      } else {
        renderCustomerSuggestions();
      }
      recalculateTotalsAndRender();
      if (state.customerMobile.trim().length >= 6) {
        maybeAutoApplyRememberedTier(state.customerName || state.customerMobile);
      } else {
        updateTierUi();
      }
    });

    $('#editorCustomerAddress')?.addEventListener('input', (e) => {
      autoCapitalizeWordsPreserveCaret(e.target);
      state.customerAddress = e.target.value;
      renderSlipPreview();
      scheduleSaveEditorDraft();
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

    // Reorder Rows Toggle & Add Row
    $('#btnToggleReorderRows')?.addEventListener('click', () => {
      if (state.items.length <= 1) return;
      state.isReorderMode = !state.isReorderMode;
      renderItemsTable();
    });
    $('#btnAddRow')?.addEventListener('click', () => addRow(true));

    // Totals & Settlement inputs
    $('#editorDiscount')?.addEventListener('input', (e) => {
      state.discount = e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0);
      recalculateTotalsAndRender();
    });
    $('#btnDiscountTypeAmount')?.addEventListener('click', () => {
      state.discountType = 'amount';
      updateDiscountTypeUi();
      recalculateTotalsAndRender();
    });
    $('#btnDiscountTypePercent')?.addEventListener('click', () => {
      state.discountType = '%';
      updateDiscountTypeUi();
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
    document.querySelectorAll('.pay-method-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.paymentMethod = btn.dataset.method || 'Cash';
        updatePaymentMethodUi();
        renderSlipPreview();
        scheduleSaveEditorDraft();
      });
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
      autoCapitalizeSentencePreserveCaret(e.target);
      state.dueNote = e.target.value;
      renderSlipPreview();
      scheduleSaveEditorDraft();
    });

    // Bottom Bar & Share Sheet
    $('#btnBottomScrollToTotal')?.addEventListener('click', () => {
      $('#totalsSettlementCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#btnBottomSave')?.addEventListener('click', () => handleSaveMemo(false));
    $('#btnBottomShare')?.addEventListener('click', () => {
      const calc = getCalculation();
      const qrAmt = Domain.resolveBillQrAmount(calc.effectivePaid, calc.totalPayable, calc.balanceDue);
      const docPrefix = state.memoType === 'ORDER' ? 'Order' : 'Memo';
      $('#shareSheetTitle').textContent = `Share & Print ${docPrefix} #${state.memoNumber || ''}`;
      if ($('#sharePrintMemoLabel')) {
        $('#sharePrintMemoLabel').textContent = state.memoType === 'ORDER' ? '🖨️ Print Order' : '🖨️ Print Memo';
      }
      $('#shareUpiAmountHint').textContent = qrAmt > 0 ? formatInr(qrAmt, false) : '';
      const classicBtn = $('#shareLayoutClassic');
      const modernBtn = $('#shareLayoutModern');
      if (classicBtn && modernBtn) {
        classicBtn.className = state.slipTheme === 'traditional'
          ? 'py-2 px-3 rounded-xl font-bold border border-[#8B1527] bg-[#8B1527] text-white'
          : 'py-2 px-3 rounded-xl font-semibold border border-gray-300 bg-white text-gray-700';
        modernBtn.className = state.slipTheme === 'modern'
          ? 'py-2 px-3 rounded-xl font-bold border border-[#8B1527] bg-[#8B1527] text-white'
          : 'py-2 px-3 rounded-xl font-semibold border border-gray-300 bg-white text-gray-700';
      }
      openModal('shareSheetModal');
    });
    $('#shareLayoutClassic')?.addEventListener('click', () => {
      $('#themeSelectTraditional')?.click();
      $('#shareLayoutClassic').className = 'py-2 px-3 rounded-xl font-bold border border-[#8B1527] bg-[#8B1527] text-white';
      $('#shareLayoutModern').className = 'py-2 px-3 rounded-xl font-semibold border border-gray-300 bg-white text-gray-700';
    });
    $('#shareLayoutModern')?.addEventListener('click', () => {
      $('#themeSelectModern')?.click();
      $('#shareLayoutClassic').className = 'py-2 px-3 rounded-xl font-semibold border border-gray-300 bg-white text-gray-700';
      $('#shareLayoutModern').className = 'py-2 px-3 rounded-xl font-bold border border-[#8B1527] bg-[#8B1527] text-white';
    });
    const withEditorShareGuard = (fn) => {
      const snap = { ...buildCurrentMemoSnapshot(), id: state.currentMemoId };
      guardUnconfirmedShare(snap, () => fn(snap));
    };
    $('#btnSharePrintMemo')?.addEventListener('click', () => {
      closeModal('shareSheetModal');
      withEditorShareGuard((snap) => printMemoDocument(snap));
    });
    $('#btnShareAsJpeg')?.addEventListener('click', () => {
      closeModal('shareSheetModal');
      withEditorShareGuard((snap) => exportBillJpegWithToast(snap));
    });
    $('#btnShareAsPdf')?.addEventListener('click', () => {
      closeModal('shareSheetModal');
      withEditorShareGuard((snap) => exportBillPdfWithToast(snap));
    });
    $('#btnShareTextSummary')?.addEventListener('click', () => {
      closeModal('shareSheetModal');
      withEditorShareGuard((snap) => shareBillTextSummary(snap));
    });
    $('#btnShareUpiQr')?.addEventListener('click', () => {
      const calc = getCalculation();
      const qrAmt = Domain.resolveBillQrAmount(calc.effectivePaid, calc.totalPayable, calc.balanceDue);
      const docPrefix = state.memoType === 'ORDER' ? 'Order' : 'Memo';
      const profile = DB.getBusinessProfile();
      const note = String(profile.upiDefaultNote || '').trim() || `${docPrefix} #${state.memoNumber || ''}`;
      closeModal('shareSheetModal');
      openUpiQrModal(qrAmt, note);
    });

    // UPI QR Modal controls
    $('#upiQrAmountInput')?.addEventListener('input', updateUpiQrModalView);
    $('#upiQrNoteInput')?.addEventListener('input', updateUpiQrModalView);
    $('#btnUpiQrClearAmt')?.addEventListener('click', () => {
      $('#upiQrAmountInput').value = '';
      updateUpiQrModalView();
    });
    $('#btnUpiQrToggleFull')?.addEventListener('click', () => {
      const card = $('#upiQrCard');
      if (card) card.classList.toggle('max-w-2xl');
    });
    $('#btnUpiQrSavePng')?.addEventListener('click', () => {
      const canvas = document.querySelector('#upiQrBox canvas');
      if (!canvas) {
        showToast('QR image not ready', 'error');
        return;
      }
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `UPI_QR_${(state.upiQrNote || 'Nursery').replace(/[^A-Za-z0-9_-]/g, '_')}.png`;
      a.click();
      showToast('Saved QR image', 'success');
    });

    // Scan & AI Paste listeners
    $('#btnScanKeyConfig')?.addEventListener('click', openGeminiKeyModal);
    $('#btnScanBlankMemo')?.addEventListener('click', () => {
      resetBlankMemo({ memoType: 'CASH' });
      switchView('review');
    });
    $('#btnToggleGeminiKeyVis')?.addEventListener('click', () => {
      const inp = $('#geminiKeyModalInput');
      const btn = $('#btnToggleGeminiKeyVis');
      if (!inp || !btn) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
    });
    $('#btnCheckGeminiKeyModal')?.addEventListener('click', async () => {
      const key = String($('#geminiKeyModalInput')?.value || '').trim();
      if (!key) {
        showToast('Enter your Gemini API key first', 'error');
        return;
      }
      try {
        showToast('Checking Flash models...', 'info');
        const models = await window.CashmemoGeminiService.listFlashModels(key);
        state.availableFlashModels = models;
        if (models.length > 0 && $('#geminiKeyModalModel') && !models.includes($('#geminiKeyModalModel').value.trim())) {
          $('#geminiKeyModalModel').value = models[0];
        }
        renderGeminiKeyModalChips(models);
        showToast(`Verified: ${models.length} Flash model(s) ready`, 'success');
      } catch (err) {
        showToast(err.message || 'Check failed', 'error');
      }
    });
    $('#btnSaveGeminiKeyModal')?.addEventListener('click', async () => {
      const key = String($('#geminiKeyModalInput')?.value || '').trim();
      const model = String($('#geminiKeyModalModel')?.value || '').trim() || 'gemini-3.5-flash';
      DB.setGeminiApiKey(key);
      await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), geminiModel: model });
      closeModal('geminiKeyModal');
      renderScanView();
      if (state.currentView === 'settings' && state.settingsDraft) {
        state.settingsDraft.geminiApiKey = key;
        state.settingsDraft.geminiModel = model;
        state.settingsBaseline = captureSettingsSnapshot();
        applySettingsDraftToDom(state.settingsDraft);
      }
      showToast('Gemini configuration saved', 'success');
    });
    $('#btnScanEngineGemini')?.addEventListener('click', async () => {
      await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), scanEngine: 'gemini' });
      renderScanView();
    });
    $('#btnScanEngineOther')?.addEventListener('click', async () => {
      await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), scanEngine: 'other_ai' });
      renderScanView();
    });
    document.querySelectorAll('.scan-trans-chip, .paste-trans-chip').forEach(btn => {
      btn.addEventListener('click', async () => {
        await DB.saveBusinessProfile({ ...DB.getBusinessProfile(), translationMode: btn.dataset.mode });
        renderScanView();
        updateMemoPasteModalUi();
      });
    });
    $('#btnScanCamera')?.addEventListener('click', () => {
      const inp = $('#scanFileInput');
      if (inp) { inp.setAttribute('capture', 'environment'); inp.click(); }
    });
    $('#btnScanGallery')?.addEventListener('click', () => {
      const inp = $('#scanFileInput');
      if (inp) { inp.removeAttribute('capture'); inp.click(); }
    });
    $('#scanFileInput')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) handleBillImageFile(file);
    });
    $('#btnOpenMemoPasteSheet')?.addEventListener('click', openMemoPasteModal);
    $('#btnCopyMemoPrompt')?.addEventListener('click', async () => {
      const text = $('#memoPromptPreviewText')?.textContent || '';
      try {
        await navigator.clipboard.writeText(text);
        showToast('Copied AI bill prompt', 'success');
      } catch (_e) {
        showToast('Prompt ready in Preview box', 'info');
      }
    });
    $('#memoPasteTextarea')?.addEventListener('input', updateMemoPasteModalUi);
    $('#btnClearMemoPaste')?.addEventListener('click', () => {
      $('#memoPasteTextarea').value = '';
      updateMemoPasteModalUi();
    });
    $('#btnReviewParsedMemo')?.addEventListener('click', () => {
      const parsed = window.CashmemoAiParser.parseMemoText($('#memoPasteTextarea').value);
      if (parsed) {
        closeModal('aiPasteMemoModal');
        openAiScanReviewModal(parsed);
      }
    });
    $('#btnApplyAiReviewToEditor')?.addEventListener('click', applyAiScanReviewToBill);
    [
      ['#aiRevCustName', 'customerName', 'str'],
      ['#aiRevCustMobile', 'customerMobile', 'str'],
      ['#aiRevCustAddress', 'customerAddress', 'str'],
      ['#aiRevDate', 'date', 'str'],
      ['#aiRevMemoNum', 'memoNumber', 'str'],
      ['#aiRevDiscount', 'discount', 'num'],
      ['#aiRevPrevDues', 'previousDues', 'num']
    ].forEach(([sel, field, kind]) => {
      $(sel)?.addEventListener('input', (e) => {
        if (!state.aiReviewDraft) return;
        state.aiReviewDraft[field] = kind === 'num' ? Math.max(0, Number(e.target.value) || 0) : e.target.value;
        scheduleSaveScannerDialogDraft();
      });
    });

    // Browser Back button navigation (returns from Ledger/History/Scan/Notes to Review preserving draft)
    window.addEventListener('popstate', (e) => {
      if (closeTopModal()) {
        return;
      }
      const st = e.state || {};
      if (st.view === 'ledger') {
        switchView('ledger', st.ledgerTab || 'customers', { fromPopstate: true });
      } else if (st.view === 'history') {
        switchView('history', state.ledgerTab, { fromPopstate: true });
      } else if (st.view === 'notes') {
        switchView('notes', state.ledgerTab, { fromPopstate: true });
      } else if (st.view === 'scan') {
        switchView('scan', state.ledgerTab, { fromPopstate: true });
      } else if (st.view === 'settings') {
        switchView('settings', state.ledgerTab, { fromPopstate: true });
      } else if (state.currentView !== 'review') {
        switchView('review', state.ledgerTab, { fromPopstate: true });
      }
    });

    // Notes & To-Do view + modals
    $('#tabNotesGeneral')?.addEventListener('click', () => {
      state.notesTab = 'notes';
      renderNotesView();
      scheduleSaveNavDraft();
    });
    $('#tabNotesTodos')?.addEventListener('click', () => {
      state.notesTab = 'todos';
      renderNotesView();
      scheduleSaveNavDraft();
    });
    const notesPagerEl = $('#notesPagerContainer');
    if (notesPagerEl) {
      let touchStartX = null;
      let touchStartY = null;
      notesPagerEl.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
        }
      }, { passive: true });
      notesPagerEl.addEventListener('touchend', (e) => {
        if (touchStartX === null || !e.changedTouches || e.changedTouches.length === 0) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        touchStartX = null;
        touchStartY = null;
        if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          const nextTab = dx < 0 ? 'todos' : 'notes';
          if (state.notesTab !== nextTab) {
            state.notesTab = nextTab;
            renderNotesView();
            scheduleSaveNavDraft();
          }
        }
      }, { passive: true });
    }
    $('#notesSearchInput')?.addEventListener('input', renderNotesView);
    $('#btnClearNotesSearch')?.addEventListener('click', () => {
      if ($('#notesSearchInput')) $('#notesSearchInput').value = '';
      renderNotesView();
    });
    document.querySelectorAll('.todo-filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.todoFilter = btn.dataset.todoFilter || 'ALL';
        renderNotesView();
      });
    });
    $('#btnNotesFab')?.addEventListener('click', () => {
      if (state.notesTab === 'todos') {
        openTodoEditorModal(null);
      } else {
        openNoteEditorModal(null);
      }
    });

    // Note Editor modal listeners
    $('#btnCloseNoteEditor')?.addEventListener('click', closeNoteEditorWithGuard);
    $('#btnNoteAppendDate')?.addEventListener('click', () => {
      const d = state.noteEditorDraft;
      if (!d) return;
      const bodyEl = $('#noteEditBody');
      const next = NotesLogic
        ? NotesLogic.formatAppendDateLine(d.body, getTodayFormatted())
        : `${d.body ? d.body + '\n' : ''}${getTodayFormatted()} — `;
      d.body = next;
      if (bodyEl) {
        bodyEl.value = next;
        bodyEl.focus();
      }
      syncNoteEditorUi();
    });
    $('#btnNoteTogglePin')?.addEventListener('click', () => {
      if (!state.noteEditorDraft) return;
      state.noteEditorDraft.isPinned = !state.noteEditorDraft.isPinned;
      syncNoteEditorUi();
    });
    $('#noteEditTitle')?.addEventListener('input', (e) => {
      autoCapitalizeSentencePreserveCaret(e.target);
      if (state.noteEditorDraft) {
        state.noteEditorDraft.title = e.target.value;
        syncNoteEditorUi();
      }
    });
    $('#noteEditCustomerName')?.addEventListener('input', (e) => {
      autoCapitalizeWordsPreserveCaret(e.target);
      if (state.noteEditorDraft) {
        state.noteEditorDraft.customerName = e.target.value;
        state.noteEditorDraft.customerId = '';
        renderNoteCustomerSuggestions();
        syncNoteEditorUi();
      }
    });
    $('#btnNoteClearCustomer')?.addEventListener('click', () => {
      if (!state.noteEditorDraft) return;
      state.noteEditorDraft.customerName = '';
      state.noteEditorDraft.customerId = '';
      $('#noteEditCustomerName').value = '';
      $('#noteCustomerSuggestions')?.classList.add('hidden');
      syncNoteEditorUi();
    });
    $('#noteEditBody')?.addEventListener('input', (e) => {
      if (state.noteEditorDraft) {
        state.noteEditorDraft.body = e.target.value;
        syncNoteEditorUi();
      }
    });
    $('#btnSaveNoteEditor')?.addEventListener('click', saveNoteFromModal);

    // To-Do Task Editor modal listeners
    $('#todoEditTitle')?.addEventListener('input', (e) => {
      autoCapitalizeSentencePreserveCaret(e.target);
      if (state.todoEditorDraft) {
        state.todoEditorDraft.title = e.target.value;
        syncTodoEditorUi();
      }
    });
    document.querySelectorAll('.todo-priority-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.todoEditorDraft) return;
        state.todoEditorDraft.priority = Domain.parseTodoPriority(btn.dataset.priority);
        syncTodoEditorUi();
      });
    });
    $('#todoDueDatePicker')?.addEventListener('change', (e) => {
      if (!state.todoEditorDraft) return;
      state.todoEditorDraft.dueDate = isoDateToDdMmYyyy(e.target.value || '');
      syncTodoEditorUi();
    });
    $('#btnClearTodoDueDate')?.addEventListener('click', () => {
      if (!state.todoEditorDraft) return;
      state.todoEditorDraft.dueDate = '';
      if ($('#todoDueDatePicker')) $('#todoDueDatePicker').value = '';
      syncTodoEditorUi();
    });
    $('#todoEditCustomerName')?.addEventListener('input', (e) => {
      autoCapitalizeWordsPreserveCaret(e.target);
      if (state.todoEditorDraft) {
        state.todoEditorDraft.customerName = e.target.value;
        state.todoEditorDraft.customerId = '';
        renderTodoCustomerSuggestions();
        scheduleSaveTodoFormDraft();
      }
    });
    $('#btnSaveTodoEditor')?.addEventListener('click', saveTodoFromModal);

    // Theme selector & preview print
    $('#btnPrintPreview')?.addEventListener('click', () => {
      printMemoDocument(buildCurrentMemoSnapshot());
    });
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
    $('#btnCustomersFiltersToggle')?.addEventListener('click', () => {
      state.customersPanelExpanded = !state.customersPanelExpanded;
      if (PanelsLogic) PanelsLogic.writePanelExpanded(PanelsLogic.PANEL_KEYS.CUSTOMERS_FILTERS, state.customersPanelExpanded);
      updateCustomersPanelUi();
    });
    $('#btnAddCustomerProfile')?.addEventListener('click', () => openCustomerFormModal(null));
    $('#customerSearchInput')?.addEventListener('input', renderCustomerList);
    document.querySelectorAll('.cust-filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.customerFilterMode = btn.dataset.filter || 'ALL';
        renderCustomerList();
      });
    });
    $('#custFormName')?.addEventListener('input', (e) => {
      $('#btnSaveCustomerForm').disabled = !String(e.target.value || '').trim();
      scheduleSaveCustomerFormDraft();
    });
    $('#custFormPhone')?.addEventListener('input', scheduleSaveCustomerFormDraft);
    $('#custFormAddress')?.addEventListener('input', scheduleSaveCustomerFormDraft);
    $('#btnSaveCustomerForm')?.addEventListener('click', submitCustomerForm);

    // Customer Profile modal buttons, Photo flows, & Per-Bill Payment
    $('#btnCloseCustomerProfile')?.addEventListener('click', () => {
      if (state.billPayDialog?.isSubmitting || state.isSavingProfilePhoto) return;
      closeCustomerProfileAndClearDrafts();
    });
    $('#btnProfileAvatar')?.addEventListener('click', () => {
      openCustomerPhotoSheet(state.activeProfileCustomerId);
    });
    $('#btnProfileAvatarCameraBadge')?.addEventListener('click', () => {
      openCustomerPhotoSheet(state.activeProfileCustomerId);
    });
    $('#btnProfileEditCustomer')?.addEventListener('click', () => {
      const cust = DB.getAllCustomers().find(c => c.id === state.activeProfileCustomerId);
      if (cust) openCustomerFormModal(cust);
    });
    $('#btnProfileRecalculate')?.addEventListener('click', async () => {
      if (!state.activeProfileCustomerId) return;
      try {
        await DB.recalculateCustomerFromBills(state.activeProfileCustomerId);
        renderCustomerList();
        refreshCustomerLedgerIndicator();
        openCustomerProfileModal(state.activeProfileCustomerId, false);
        showToast('Customer balance recalculated from bills', 'success');
      } catch (e) {
        showToast(`Recalculation failed: ${e?.message || 'Unknown error'}`, 'error');
      }
    });
    $('#btnProfilePaymentsToggle')?.addEventListener('click', () => {
      state.profilePaymentsExpanded = !state.profilePaymentsExpanded;
      const cust = DB.getAllCustomers().find(c => String(c.id) === String(state.activeProfileCustomerId));
      if (cust) {
        renderProfilePaymentsSection(cust, getBillsForCustomer(cust));
      }
    });
    $('#btnProfileNewBill')?.addEventListener('click', () => {
      const cust = DB.getAllCustomers().find(c => c.id === state.activeProfileCustomerId);
      if (cust) createNewBillForCustomer(cust);
    });

    // Customer Photo sheet, file inputs, & preview modal
    $('#btnClosePhotoSheet')?.addEventListener('click', () => closeModal('customerPhotoSheetModal'));
    $('#customerPhotoSheetModal')?.addEventListener('click', (e) => {
      if (e.target === $('#customerPhotoSheetModal')) closeModal('customerPhotoSheetModal');
    });
    $('#btnPhotoTake')?.addEventListener('click', () => {
      $('#custPhotoCameraInput')?.click();
    });
    $('#btnPhotoGallery')?.addEventListener('click', () => {
      $('#custPhotoGalleryInput')?.click();
    });
    $('#btnPhotoRemove')?.addEventListener('click', () => {
      const cust = DB.getAllCustomers().find(c => String(c.id) === String(state.activeProfileCustomerId));
      if (cust) openRemoveCustomerPhotoConfirm(cust);
    });
    $('#custPhotoCameraInput')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) handleCustomerPhotoFilePicked(file);
    });
    $('#custPhotoGalleryInput')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) handleCustomerPhotoFilePicked(file);
    });
    const cancelPhotoPreview = () => {
      if (state.isSavingProfilePhoto) return;
      closeModal('customerPhotoPreviewModal');
      clearPendingPhotoDraft();
    };
    $('#btnClosePhotoPreview')?.addEventListener('click', cancelPhotoPreview);
    $('#btnPhotoPreviewCancel')?.addEventListener('click', cancelPhotoPreview);
    $('#customerPhotoPreviewModal')?.addEventListener('click', (e) => {
      if (e.target === $('#customerPhotoPreviewModal')) cancelPhotoPreview();
    });
    $('#btnPhotoChooseAnother')?.addEventListener('click', () => {
      if (state.isSavingProfilePhoto) return;
      const cid = state.pendingCustomerPhoto?.customerId || state.activeProfileCustomerId;
      closeModal('customerPhotoPreviewModal');
      clearPendingPhotoDraft();
      openCustomerPhotoSheet(cid);
    });
    $('#btnConfirmUsePhoto')?.addEventListener('click', confirmUseCustomerPhoto);

    // Per-Bill Mark As Paid dialog
    const cancelBillPay = () => {
      if (state.billPayDialog?.isSubmitting) return;
      closeModal('billPaymentModal');
      state.billPayDialog = null;
      clearBillPaymentDraft();
    };
    $('#btnCloseBillPayModal')?.addEventListener('click', cancelBillPay);
    $('#btnCancelBillPay')?.addEventListener('click', cancelBillPay);
    $('#billPaymentModal')?.addEventListener('click', (e) => {
      if (e.target === $('#billPaymentModal')) cancelBillPay();
    });
    $('#billPayAmountInput')?.addEventListener('input', (e) => {
      const raw = e.target.value;
      const filtered = CustomerUtils ? CustomerUtils.filterTwoDecimalAmountInput(raw) : raw;
      if (filtered !== raw) {
        const pos = e.target.selectionStart;
        e.target.value = filtered;
        if (typeof pos === 'number') {
          const nextPos = Math.max(0, Math.min(filtered.length, pos - (raw.length - filtered.length)));
          try { e.target.setSelectionRange(nextPos, nextPos); } catch (_err) {}
        }
      }
      if (state.billPayDialog) {
        state.billPayDialog.amountText = filtered;
        renderBillPaymentDialogUi();
        scheduleSaveBillPaymentDraft();
      }
    });
    $('#btnConfirmBillPay')?.addEventListener('click', submitBillPaymentDialog);

    // Ledger -> Plant Rates Tab, CRUD Dialog, Export CSV/JSON & Paste/Import Review
    $('#btnPlantRatesToolsToggle')?.addEventListener('click', () => {
      state.ratesPanelExpanded = !state.ratesPanelExpanded;
      if (PanelsLogic) PanelsLogic.writePanelExpanded(PanelsLogic.PANEL_KEYS.PLANT_RATES_TOOLS, state.ratesPanelExpanded);
      updatePlantRatesPanelUi();
    });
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
      if (file) handleRateImageFile(file);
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
        openRateImportReviewModal(parsed, { source: 'file' });
      } catch (err) {
        showToast(`Failed reading rate file: ${err.message}`, 'error');
      }
    });

    // Plant Rate Dialog
    $('#rateFormName')?.addEventListener('input', () => {
      updatePlantRateDialogValidation();
      scheduleSavePlantRateFormDraft();
    });
    $('#rateFormCategory')?.addEventListener('input', scheduleSavePlantRateFormDraft);
    $('#rateFormRetail')?.addEventListener('input', () => {
      updatePlantRateDialogValidation();
      scheduleSavePlantRateFormDraft();
    });
    $('#rateFormWholesale')?.addEventListener('input', () => {
      updatePlantRateDialogValidation();
      scheduleSavePlantRateFormDraft();
    });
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
          if (DraftStore) DraftStore.clear(DraftStore.KEYS.PLANT_RATE_FORM);
          closeModal('plantRateDialogModal');
          state.editingRateId = null;
          state.plantRateFormBaseline = null;
          renderRatesList();
          showToast('Deleted plant rate', 'info');
        }
      });
    });

    // Paste AI modal & Review modal
    $('#ratePasteTextarea')?.addEventListener('input', scheduleSaveRateImportDialogDraft);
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
      openRateImportReviewModal(parsed, { source: 'paste' });
    });

    $('#btnToggleRateReviewPhoto')?.addEventListener('click', () => {
      state.rateReviewShowPhoto = !state.rateReviewShowPhoto;
      renderRateReviewPhotoStrip();
    });
    document.querySelectorAll('input[name="rateImportPolicy"]').forEach(radio => {
      radio.addEventListener('change', (e) => {
        const chosen = e.target.value;
        if (chosen === 'REPLACE_ALL') {
          syncRateReviewPolicyUi();
          const count = DB.getAllRates().length;
          showConfirmDialog({
            title: 'Replace All Plant Rates?',
            message: `This will permanently delete all ${count} existing plant rates and replace them with the imported list. Are you sure?`,
            okLabel: 'Confirm Replace All',
            onConfirm: () => {
              state.rateReviewPolicy = 'REPLACE_ALL';
              syncRateReviewPolicyUi();
              updateRateImportReviewSummary();
            }
          });
          return;
        }
        state.rateReviewPolicy = chosen;
        updateRateImportReviewSummary();
      });
    });
    $('#btnRateReviewSelectAll')?.addEventListener('click', () => {
      state.rateReviewItems.forEach(it => {
        const hasName = String(it.name || '').trim().length > 0;
        const hasPrice = (Number(it.retailPrice) || 0) > 0 || (Number(it.wholesalePrice) || 0) > 0;
        if (hasName && hasPrice) it.selected = true;
      });
      renderRateImportReviewList();
    });
    $('#btnRateReviewSelectNone')?.addEventListener('click', () => {
      state.rateReviewItems.forEach(it => { it.selected = false; });
      renderRateImportReviewList();
    });
    $('#btnRateReviewSwapWR')?.addEventListener('click', () => {
      const LedgerLogic = window.CashmemoLedgerLogic;
      state.rateReviewItems = LedgerLogic
        ? LedgerLogic.swapWholesaleRetailRows(state.rateReviewItems)
        : state.rateReviewItems.map(it => ({ ...it, retailPrice: it.wholesalePrice, wholesalePrice: it.retailPrice }));
      renderRateImportReviewList();
    });
    $('#btnConfirmRateImport')?.addEventListener('click', confirmRateImportReview);

    // History view tabs, swipe pager, filters & exports
    $('#btnHistoryFiltersToggle')?.addEventListener('click', () => {
      state.historyFiltersExpanded = !state.historyFiltersExpanded;
      if (PanelsLogic) PanelsLogic.writePanelExpanded(PanelsLogic.PANEL_KEYS.HISTORY_FILTERS, state.historyFiltersExpanded);
      updateHistoryPanelUi();
    });
    $('#tabHistorySales')?.addEventListener('click', () => {
      state.historyTab = 'sales';
      renderHistoryView();
      scheduleSaveNavDraft();
    });
    $('#tabHistoryOrders')?.addEventListener('click', () => {
      state.historyTab = 'orders';
      renderHistoryView();
      scheduleSaveNavDraft();
    });
    const pagerEl = $('#historyPagerContainer');
    if (pagerEl) {
      let touchStartX = null;
      let touchStartY = null;
      pagerEl.addEventListener('touchstart', (e) => {
        if (e.touches && e.touches.length === 1) {
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
        }
      }, { passive: true });
      pagerEl.addEventListener('touchend', (e) => {
        if (touchStartX === null || !e.changedTouches || e.changedTouches.length === 0) return;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;
        touchStartX = null;
        touchStartY = null;
        if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          const nextTab = dx < 0 ? 'orders' : 'sales';
          if (state.historyTab !== nextTab) {
            state.historyTab = nextTab;
            renderHistoryView();
            scheduleSaveNavDraft();
          }
        }
      }, { passive: true });
    }

    $('#historySearchInput')?.addEventListener('input', renderHistoryView);
    $('#btnClearHistorySearch')?.addEventListener('click', () => {
      if ($('#historySearchInput')) $('#historySearchInput').value = '';
      renderHistoryView();
    });
    $('#historyDateInput')?.addEventListener('change', (e) => {
      state.historySelectedDate = e.target.value || '';
      renderHistoryView();
    });
    const clearSelectedHistoryDate = () => {
      state.historySelectedDate = '';
      if ($('#historyDateInput')) $('#historyDateInput').value = '';
      renderHistoryView();
    };
    $('#btnClearSalesDateChip')?.addEventListener('click', clearSelectedHistoryDate);
    $('#btnClearOrdersDateChip')?.addEventListener('click', clearSelectedHistoryDate);
    const openHistoryDatePicker = () => {
      const inp = $('#historyDateInput');
      if (inp) {
        if (typeof inp.showPicker === 'function') {
          try { inp.showPicker(); return; } catch (_e) {}
        }
        inp.focus();
        inp.click();
      }
    };
    $('#btnChangeSalesDate')?.addEventListener('click', openHistoryDatePicker);
    $('#btnChangeOrdersDate')?.addEventListener('click', openHistoryDatePicker);

    document.querySelectorAll('.history-filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.historyFilter = btn.dataset.filter || 'ALL';
        renderHistoryView();
      });
    });
    document.querySelectorAll('.order-filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.orderFilter = btn.dataset.orderFilter || 'ALL';
        renderHistoryView();
      });
    });
    $('#btnExportHistoryCsv')?.addEventListener('click', () => {
      const cashOnly = DB.getAllCashMemos ? DB.getAllCashMemos() : DB.getAllMemos().filter(m => Domain.parseMemoType(m.memoType) !== 'ORDER');
      const customers = DB.getAllCustomers ? DB.getAllCustomers() : [];
      const targets = getAcrossRollForwardTargets(cashOnly, customers);
      const csv = window.CashmemoAiParser.exportMemosCsv(cashOnly, targets);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cashmemos_${getTodayFormatted().replace(/\//g, '-')}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Exported Bills CSV', 'success');
    });
    $('#btnExportHistoryBackupJson')?.addEventListener('click', () => {
      $('#btnDownloadBackup')?.click();
    });

    // Settings Screen (Collapsible Sections + Draft Save/Discard + Replace Guard)
    document.querySelectorAll('.settings-sec-toggle').forEach(btn => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.sec;
        const body = document.getElementById(SETTINGS_SECTION_BODIES[key]);
        if (body) setSettingsSectionOpen(key, body.classList.contains('hidden'));
      });
    });

    // Device-local Appearance controls & Font Picker Modal
    $('#appearanceScaleSlider')?.addEventListener('input', async (e) => {
      if (!Appearance) return;
      await Appearance.setCustomScale(parseFloat(e.target.value));
      renderAppearanceSection();
      syncStickyHeaderOffset();
    });
    $('#btnAppearanceScaleDown')?.addEventListener('click', async () => {
      if (!Appearance) return;
      const ap = Appearance.load();
      const curSlider = Appearance.initialSliderScale(ap, 1.0);
      await Appearance.setCustomScale(Appearance.stepCustomScale(curSlider, -1));
      renderAppearanceSection();
      syncStickyHeaderOffset();
    });
    $('#btnAppearanceScaleUp')?.addEventListener('click', async () => {
      if (!Appearance) return;
      const ap = Appearance.load();
      const curSlider = Appearance.initialSliderScale(ap, 1.0);
      await Appearance.setCustomScale(Appearance.stepCustomScale(curSlider, +1));
      renderAppearanceSection();
      syncStickyHeaderOffset();
    });
    $('#btnAppearanceFollowBrowser')?.addEventListener('click', async () => {
      if (!Appearance) return;
      await Appearance.setFollowBrowserScale();
      renderAppearanceSection();
      syncStickyHeaderOffset();
    });
    $('#btnOpenFontPicker')?.addEventListener('click', openFontPickerModal);
    $('#btnAppearanceResetDefault')?.addEventListener('click', async () => {
      if (!Appearance) return;
      await Appearance.resetToDefault();
      renderAppearanceSection();
      syncStickyHeaderOffset();
      showToast('Appearance reset to default', 'info');
    });
    $('#fontPickerSearchInput')?.addEventListener('input', renderFontPickerList);
    document.querySelectorAll('.font-filter-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        state.fontFilterKey = btn.dataset.filter || 'ALL';
        renderFontPickerList();
      });
    });
    $('#fontPickerCustomCard')?.addEventListener('click', async (e) => {
      if (e.target.closest('#btnPickCustomFont') || e.target.closest('#btnRemoveCustomFont')) return;
      if (!Appearance) return;
      const res = await Appearance.selectFont(Appearance.FONTS.CUSTOM_ID);
      if (res.needsFilePick) {
        $('#customFontFileInput')?.click();
      } else {
        renderAppearanceSection();
        renderFontPickerList();
        syncStickyHeaderOffset();
      }
    });
    $('#btnPickCustomFont')?.addEventListener('click', () => $('#customFontFileInput')?.click());
    $('#customFontFileInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || !Appearance) return;
      const res = await Appearance.importCustomFontFile(file);
      if (!res.ok) {
        showToast(res.error || 'Could not load that font file.', 'error');
        return;
      }
      renderAppearanceSection();
      renderFontPickerList();
      syncStickyHeaderOffset();
      showToast(`Applied custom font "${file.name}"`, 'success');
    });
    $('#btnRemoveCustomFont')?.addEventListener('click', async () => {
      if (!Appearance) return;
      await Appearance.removeCustomFont();
      renderAppearanceSection();
      renderFontPickerList();
      syncStickyHeaderOffset();
      showToast('Custom font removed', 'info');
    });

    // Central Sync (Firebase) Navbar Chip, Settings Controls & Modals
    $('#syncStatusChip')?.addEventListener('click', () => {
      switchView('settings');
      if (state.currentView === 'settings') {
        setSettingsSectionOpen('shop', false);
        setSettingsSectionOpen('centralSync', true);
        $('#secCentralSyncBody')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    $('#chkCentralSyncEnabled')?.addEventListener('change', async (e) => {
      if (!SyncController) return;
      await SyncController.setEnabled(Boolean(e.target.checked));
      if (!state.currentMemoId && !state.numberTouchedByUser) {
        syncLiveNumberForNewDraft();
        if ($('#editorMemoNumber')) $('#editorMemoNumber').value = state.memoNumber;
        updateEditorHeader();
        renderSlipPreview();
      }
    });

    $('#btnToggleFirebaseConfig')?.addEventListener('click', () => {
      $('#firebaseConfigBox')?.classList.toggle('hidden');
    });

    $('#btnSaveFirebaseConfig')?.addEventListener('click', async () => {
      if (!SyncController) return;
      const raw = String($('#cfgFirebaseConfigInput')?.value || '').trim();
      const errEl = $('#cfgFirebaseConfigError');
      const res = await SyncController.saveFirebaseConfig(raw);
      if (!res.ok) {
        if (errEl) {
          errEl.textContent = res.error || 'Invalid Firebase Web App Config.';
          errEl.classList.remove('hidden');
        }
        return;
      }
      if (errEl) errEl.classList.add('hidden');
      $('#firebaseConfigBox')?.classList.add('hidden');
      showToast(`Firebase project ${res.config.projectId} saved`, 'success');
    });

    $('#btnClearFirebaseConfig')?.addEventListener('click', () => {
      showConfirmDialog({
        title: 'Clear Firebase Config?',
        message: 'Turns off Central Sync and removes Firebase config from this browser. All your local bills, customers, rates & notes remain untouched.',
        okLabel: 'Clear Config',
        okClass: 'bg-red-700 text-white',
        onConfirm: async () => {
          await SyncController?.clearFirebaseConfig();
          if ($('#cfgFirebaseConfigInput')) $('#cfgFirebaseConfigInput').value = '';
          showToast('Cleared Firebase config (local data kept)', 'info');
        }
      });
    });

    $('#btnToggleSyncPassword')?.addEventListener('click', () => {
      const inp = $('#syncSignInPassword');
      const btn = $('#btnToggleSyncPassword');
      if (!inp || !btn) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
    });

    $('#btnCentralSyncSignIn')?.addEventListener('click', async () => {
      if (!SyncController) return;
      const email = String($('#syncSignInEmail')?.value || '').trim();
      const pw = String($('#syncSignInPassword')?.value || '');
      const res = await SyncController.signIn(email, pw);
      if (res.ok) {
        if ($('#syncSignInPassword')) $('#syncSignInPassword').value = '';
        showToast(`Signed in as ${res.email}`, 'success');
      }
    });

    $('#btnCentralSyncSignOut')?.addEventListener('click', async () => {
      await SyncController?.signOut();
      showToast('Signed out of Central Sync', 'info');
    });

    $('#btnCentralSyncNow')?.addEventListener('click', async () => {
      if (!SyncController) return;
      const res = await SyncController.syncNow();
      if (res.ok) {
        showToast(res.appliedCount > 0 ? `Synced (${res.appliedCount} remote updates)` : 'Up to date', 'success');
      } else {
        showToast(res.error || 'Sync failed', 'error');
      }
    });

    $('#btnOpenFirstTimeSetup')?.addEventListener('click', () => {
      SyncController?.openFirstTimeSetup();
    });

    $('#btnCloseFirstTimeModal')?.addEventListener('click', () => SyncController?.closeFirstTimeSetup());
    $('#btnCancelFirstTimeSync')?.addEventListener('click', () => SyncController?.closeFirstTimeSetup());
    $('#btnConfirmFirstTimeSync')?.addEventListener('click', async () => {
      if (!SyncController) return;
      const selected = document.querySelector('input[name="firstTimeSyncMode"]:checked')?.value || 'JOIN';
      const res = await SyncController.runFirstTimeSetup(selected);
      if (res.ok) {
        SyncController.closeFirstTimeSetup();
        handleSyncDataChanged();
        showToast(res.summary?.message || 'Central sync connected!', 'success');
      }
    });

    $('#btnViewSyncConflicts')?.addEventListener('click', () => {
      openModal('syncConflictsModal');
      renderSyncConflictsModal();
    });

    $('#btnUseSuggestedDupNumber')?.addEventListener('click', () => {
      const sug = $('#btnUseSuggestedDupNumber')?.dataset.suggested;
      if (sug && $('#syncDupResolveNumberInput')) {
        $('#syncDupResolveNumberInput').value = sug;
      }
    });

    $('#btnConfirmDupResolve')?.addEventListener('click', async () => {
      if (!SyncController || !state.pendingResolveConflictId) return;
      const raw = String($('#syncDupResolveNumberInput')?.value || '').trim();
      const parsedNum = SyncModels ? SyncModels.parseNumericMemoNumber(raw) : (Number(raw.replace(/\D+/g, '')) || null);
      const errEl = $('#syncDupResolveError');
      if (!parsedNum) {
        if (errEl) {
          errEl.textContent = 'Enter a positive whole number.';
          errEl.classList.remove('hidden');
        }
        return;
      }
      const res = await SyncController.resolveConflict(state.pendingResolveConflictId, parsedNum);
      if (res.kind === 'TAKEN') {
        if (errEl) {
          errEl.textContent = `#${res.requested} is also taken. Suggested next free: #${res.suggestion}`;
          errEl.classList.remove('hidden');
        }
        if ($('#btnUseSuggestedDupNumber')) {
          $('#btnUseSuggestedDupNumber').textContent = `Use suggested next free: #${res.suggestion}`;
          $('#btnUseSuggestedDupNumber').dataset.suggested = String(res.suggestion);
        }
        return;
      }
      if (res.kind === 'FAILED') {
        if (errEl) {
          errEl.textContent = res.reason || 'Could not update bill number.';
          errEl.classList.remove('hidden');
        }
        return;
      }
      state.pendingResolveConflictId = null;
      closeModal('syncDuplicateResolveModal');
      renderHistoryView();
      showToast(
        res.kind === 'OFFLINE'
          ? `Updated locally as provisional #${res.number}`
          : `Resolved & saved as #${res.number}`,
        'success'
      );
    });

    $('#btnTakenUseNext')?.addEventListener('click', async () => {
      const payload = state.pendingTakenPayload;
      const deliveringId = state.pendingTakenDeliveringId;
      const andPrint = state.pendingTakenAndPrint;
      state.pendingTakenResult = null;
      state.pendingTakenPayload = null;
      closeModal('syncTakenNumberModal');
      if (!payload || !SyncController) return;
      await claimAndSaveWithSync(payload, deliveringId, andPrint, getCalculation(), { type: 'AUTO' });
    });

    $('#btnOfflineShareAnyway')?.addEventListener('click', () => {
      const fn = state.pendingOfflineShareAction;
      state.pendingOfflineShareAction = null;
      closeModal('syncOfflineShareModal');
      if (typeof fn === 'function') fn();
    });

    document.querySelectorAll('.cfg-draft-input, .cfg-draft-check').forEach(el => {
      el.addEventListener('input', readSettingsDomIntoDraft);
      el.addEventListener('change', readSettingsDomIntoDraft);
    });
    document.querySelectorAll('.cfg-layout-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.settingsDraft) return;
        state.settingsDraft.billExportLayout = btn.dataset.layout;
        renderSettingsChipsAndValidation();
        updateSettingsSaveBar();
      });
    });
    document.querySelectorAll('.cfg-engine-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.settingsDraft) return;
        state.settingsDraft.scanEngine = btn.dataset.engine;
        renderSettingsChipsAndValidation();
        updateSettingsSaveBar();
      });
    });
    document.querySelectorAll('.cfg-trans-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.settingsDraft) return;
        state.settingsDraft.translationMode = btn.dataset.mode;
        renderSettingsChipsAndValidation();
        updateSettingsSaveBar();
      });
    });
    document.querySelectorAll('.cfg-style-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!state.settingsDraft) return;
        state.settingsDraft.rateNameStyle = btn.dataset.style;
        renderSettingsChipsAndValidation();
        updateSettingsSaveBar();
      });
    });

    $('#btnSettingsOpenQr')?.addEventListener('click', () => {
      const vpa = String($('#cfgUpiVpa')?.value || '').trim();
      if (!Domain.isValidUpiVpa(vpa)) {
        showToast('Enter a valid UPI ID (e.g. name@bank) first', 'error');
        return;
      }
      const note = String($('#cfgUpiDefaultNote')?.value || '').trim();
      openUpiQrModal(0, note || 'Nursery Payment');
    });

    $('#btnSettingsDetectModels')?.addEventListener('click', async () => {
      const key = String($('#cfgGeminiApiKey')?.value || DB.getGeminiApiKey() || '').trim();
      if (!key) {
        showToast('Enter your Gemini API key above first', 'error');
        return;
      }
      try {
        showToast('Detecting Flash models from Gemini...', 'info');
        const models = await window.CashmemoGeminiService.listFlashModels(key);
        state.availableFlashModels = models;
        renderSettingsFlashQuickChips(models);
        showToast(`Detected ${models.length} Flash model(s)`, 'success');
      } catch (err) {
        showToast(err.message || 'Model detection failed', 'error');
      }
    });

    $('#btnSettingsSave')?.addEventListener('click', saveSettingsFromView);
    $('#btnSettingsDiscard')?.addEventListener('click', discardSettingsDraft);

    $('#btnUnsavedKeepEditing')?.addEventListener('click', () => {
      state.pendingSettingsExitAction = null;
      closeModal('unsavedSettingsModal');
    });
    $('#btnUnsavedDiscard')?.addEventListener('click', () => {
      closeModal('unsavedSettingsModal');
      discardSettingsDraft();
      const act = state.pendingSettingsExitAction;
      state.pendingSettingsExitAction = null;
      if (typeof act === 'function') act();
    });
    $('#btnUnsavedSave')?.addEventListener('click', async () => {
      const ok = await saveSettingsFromView();
      if (!ok) return;
      closeModal('unsavedSettingsModal');
      const act = state.pendingSettingsExitAction;
      state.pendingSettingsExitAction = null;
      if (typeof act === 'function') act();
    });

    $('#btnSettingsExportJson')?.addEventListener('click', () => $('#btnDownloadBackup')?.click());
    $('#settingsBackupMergeInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const res = await DB.importFullBackup(await file.text(), 'merge');
        if (res && res.success) {
          refreshSettingsServerInfo();
          updateNavbarShopInfo();
          updateLedgerTabCounts();
          showToast('Backup merged successfully', 'success');
        } else {
          showToast(res?.error || 'Restore failed', 'error');
        }
      } catch (err) {
        showToast(`Invalid backup file: ${err.message}`, 'error');
      }
    });

    $('#settingsBackupReplaceInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        DB.validateBackupJson(text);
        state.pendingReplaceBackupJson = text;
        $('#replaceConfirmInput').value = '';
        $('#btnConfirmReplaceOk').disabled = true;
        openModal('replaceConfirmModal');
      } catch (err) {
        showToast(err.message || 'Invalid backup file', 'error');
      }
    });
    $('#replaceConfirmInput')?.addEventListener('input', (e) => {
      $('#btnConfirmReplaceOk').disabled = String(e.target.value || '').trim() !== 'REPLACE';
    });
    $('#btnConfirmReplaceOk')?.addEventListener('click', async () => {
      if (String($('#replaceConfirmInput').value || '').trim() !== 'REPLACE') return;
      const jsonText = state.pendingReplaceBackupJson;
      state.pendingReplaceBackupJson = '';
      closeModal('replaceConfirmModal');
      const res = await DB.importFullBackup(jsonText, 'replace');
      if (res && res.success) {
        openSettingsView();
        updateNavbarShopInfo();
        updateLedgerTabCounts();
        resetBlankMemo();
        showToast('Backup replaced (snapshot saved first)', 'success');
      } else {
        showToast(res?.error || 'Replace failed', 'error');
      }
    });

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
          refreshSettingsServerInfo();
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
          refreshOpenCustomerProfileIfAny();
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
      if (!e.target.closest('.cust-overflow-menu') && !e.target.closest('.btn-cust-more')) {
        closeAllCustomerOverflowMenus();
      }
    });

    // Keyboard shortcuts
    if (window.KeyboardShortcuts) {
      window.KeyboardShortcuts.init({
        onEscape: () => {
          hideAllRateSuggestions();
          hideCustomerSuggestions();
          if (closeTopModal()) return;
          if (state.currentView === 'settings') {
            attemptLeaveSettings(() => switchView('review'));
          }
        },
        onSaveAndPrint: () => handleSaveMemo(true),
        onSaveOnly: () => handleSaveMemo(false),
        onNewRow: () => {
          if (state.currentView === 'review') addRow(true);
        },
        onToggleHistory: () => switchView('history'),
        onToggleCustomers: () => switchView('ledger', 'customers'),
        onToggleRates: () => switchView('ledger', 'rates'),
        onMoveRowUp: () => {
          if (state.currentView === 'review') moveActiveRowBy(-1);
        },
        onMoveRowDown: () => {
          if (state.currentView === 'review') moveActiveRowBy(1);
        }
      });
    }
  }

  // =========================================================================
  // Boot
  // =========================================================================
  function syncSlipThemeFromProfile() {
    const profile = DB.getBusinessProfile();
    state.slipTheme = profile.billExportLayout === 'modern_receipt' ? 'modern' : 'traditional';
    const tradBtn = $('#themeSelectTraditional');
    const modBtn = $('#themeSelectModern');
    if (tradBtn && modBtn) {
      tradBtn.className = state.slipTheme === 'traditional'
        ? 'px-2.5 py-1 text-xs font-bold rounded-l-md bg-[#8B1527] text-white transition-colors'
        : 'px-2.5 py-1 text-xs font-semibold rounded-l-md bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors';
      modBtn.className = state.slipTheme === 'modern'
        ? 'px-2.5 py-1 text-xs font-bold rounded-r-md bg-[#8B1527] text-white transition-colors'
        : 'px-2.5 py-1 text-xs font-semibold rounded-r-md bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors';
    }
  }

  function syncStickyHeaderOffset() {
    const nav = $('#appNavbar');
    if (!nav) return;
    const topPx = (nav.offsetHeight + 4) + 'px';
    ['reviewStickyHeader', 'historyStickyHeader', 'notesStickyHeader'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.top = topPx;
    });
  }

  function restoreDraftsOnStartup() {
    if (!DraftStore) return false;
    DraftStore.purgeExpiredAndCorrupt();

    const nav = DraftStore.read(DraftStore.KEYS.NAVIGATION);
    const ed = DraftStore.read(DraftStore.KEYS.EDITOR);
    const sc = DraftStore.read(DraftStore.KEYS.SCANNER_DIALOG);
    const rt = DraftStore.read(DraftStore.KEYS.RATE_IMPORT_DIALOG);
    const custForm = DraftStore.read(DraftStore.KEYS.CUSTOMER_FORM);
    const rateForm = DraftStore.read(DraftStore.KEYS.PLANT_RATE_FORM);
    if (typeof DraftStore.readSettleDue === 'function') {
      DraftStore.readSettleDue();
    } else {
      DraftStore.clear('settle_due');
    }
    const billPayDraft = DraftStore.read(getBillPaymentDraftKey());
    if (billPayDraft && !DB.getAllCustomers().find(c => String(c.id) === String(billPayDraft.customerId))) {
      clearBillPaymentDraft();
    }
    const pendingPhotoDraft = DraftStore.read(getPendingPhotoDraftKey());
    if (pendingPhotoDraft && !DB.getAllCustomers().find(c => String(c.id) === String(pendingPhotoDraft.customerId))) {
      clearPendingPhotoDraft();
    }
    const noteForm = DraftStore.read(DraftStore.KEYS.NOTE_FORM);
    const todoForm = DraftStore.read(DraftStore.KEYS.TODO_FORM);

    let restoredEditor = false;
    state.isRestoringDrafts = true;
    try {
      if (nav) {
        if (nav.historyTab === 'sales' || nav.historyTab === 'orders') state.historyTab = nav.historyTab;
        if (nav.ledgerTab === 'customers' || nav.ledgerTab === 'rates') state.ledgerTab = nav.ledgerTab;
        if (nav.notesTab === 'notes' || nav.notesTab === 'todos') state.notesTab = nav.notesTab;
      }

      if (ed && DraftStore.hasEditorUserContent(ed, getDefaultEditorTaxBaseline())) {
        const restoredEd = { ...ed };
        if (restoredEd.currentMemoId && !DB.getMemoById(restoredEd.currentMemoId)) {
          restoredEd.currentMemoId = null;
          restoredEd.createdAt = null;
          restoredEd.numberTouchedByUser = true;
        }
        applyDraftObjectToState(restoredEd);
        state.numberTouchedByUser = Boolean(restoredEd.numberTouchedByUser);
        state.editorDraftRestored = true;
        syncLiveNumberForNewDraft();
        syncInputsFromState();
        renderItemsTable();
        recalculateTotalsAndRender();
        restoredEditor = true;
      } else if (ed) {
        DraftStore.clear(DraftStore.KEYS.EDITOR);
      }

      const validViews = new Set(['review', 'ledger', 'scan', 'history', 'notes', 'settings']);
      const targetView = nav && validViews.has(nav.activeView) ? nav.activeView : 'review';
      if (targetView !== 'review') {
        switchView(targetView, state.ledgerTab, { bypassSettingsGuard: true });
      }
      if (nav && nav.activeView === 'ledger' && nav.selectedCustomerId) {
        const profCust = DB.getAllCustomers().find(c => String(c.id) === String(nav.selectedCustomerId));
        if (profCust) openCustomerProfileModal(profCust.id, false);
      }

      if (custForm && (String(custForm.name || '').trim() || String(custForm.phone || '').trim() || String(custForm.address || '').trim() || custForm.editingCustomerId)) {
        const origCust = custForm.editingCustomerId
          ? DB.getAllCustomers().find(c => String(c.id) === String(custForm.editingCustomerId)) || null
          : null;
        openCustomerFormModal(origCust);
        if ($('#custFormName')) $('#custFormName').value = String(custForm.name || '');
        if ($('#custFormPhone')) $('#custFormPhone').value = String(custForm.phone || '');
        if ($('#custFormAddress')) $('#custFormAddress').value = String(custForm.address || '');
        if ($('#btnSaveCustomerForm')) {
          $('#btnSaveCustomerForm').disabled = !String($('#custFormName')?.value || '').trim();
        }
      } else if (rateForm && (String(rateForm.name || '').trim() || String(rateForm.category || '').trim() || String(rateForm.retailPrice || '').trim() || String(rateForm.wholesalePrice || '').trim() || rateForm.editingRateId)) {
        const origRate = rateForm.editingRateId
          ? DB.getAllRates().find(r => String(r.id) === String(rateForm.editingRateId)) || null
          : null;
        openPlantRateDialog(origRate);
        if ($('#rateFormName')) $('#rateFormName').value = String(rateForm.name || '');
        if ($('#rateFormCategory')) $('#rateFormCategory').value = String(rateForm.category || '');
        if ($('#rateFormRetail')) $('#rateFormRetail').value = String(rateForm.retailPrice || '');
        if ($('#rateFormWholesale')) $('#rateFormWholesale').value = String(rateForm.wholesalePrice || '');
        updatePlantRateDialogValidation();
      } else if (noteForm && (String(noteForm.title || '').trim() || String(noteForm.body || '').trim() || String(noteForm.customerName || '').trim() || noteForm.id)) {
        const origNote = noteForm.id && DB.getAllNotes
          ? DB.getAllNotes().find(n => String(n.id) === String(noteForm.id)) || null
          : null;
        openNoteEditorModal(origNote);
        if (state.noteEditorDraft) {
          state.noteEditorDraft.title = String(noteForm.title || '');
          state.noteEditorDraft.body = String(noteForm.body || '');
          state.noteEditorDraft.customerId = String(noteForm.customerId || '');
          state.noteEditorDraft.customerName = String(noteForm.customerName || '');
          state.noteEditorDraft.isPinned = Boolean(noteForm.isPinned);
        }
        if ($('#noteEditTitle')) $('#noteEditTitle').value = String(noteForm.title || '');
        if ($('#noteEditCustomerName')) $('#noteEditCustomerName').value = String(noteForm.customerName || '');
        if ($('#noteEditBody')) $('#noteEditBody').value = String(noteForm.body || '');
        syncNoteEditorUi();
      } else if (todoForm && (String(todoForm.title || '').trim() || String(todoForm.dueDate || '').trim() || String(todoForm.customerName || '').trim() || todoForm.id)) {
        const origTodo = todoForm.id && DB.getAllTodos
          ? DB.getAllTodos().find(t => String(t.id) === String(todoForm.id)) || null
          : null;
        openTodoEditorModal(origTodo);
        if (state.todoEditorDraft) {
          state.todoEditorDraft.title = String(todoForm.title || '');
          state.todoEditorDraft.dueDate = String(todoForm.dueDate || '');
          state.todoEditorDraft.priority = Domain.parseTodoPriority(todoForm.priority);
          state.todoEditorDraft.customerId = String(todoForm.customerId || '');
          state.todoEditorDraft.customerName = String(todoForm.customerName || '');
        }
        if ($('#todoEditTitle')) $('#todoEditTitle').value = String(todoForm.title || '');
        if ($('#todoEditCustomerName')) $('#todoEditCustomerName').value = String(todoForm.customerName || '');
        syncTodoEditorUi();
      } else if (sc && (sc.pendingAiReview || sc.isAiPasteOpen || String(sc.aiPasteText || '').trim())) {
        if (sc.pendingAiReview) {
          openAiScanReviewModal(sc.pendingAiReview);
        } else {
          openMemoPasteModal();
          if ($('#memoPasteTextarea')) $('#memoPasteTextarea').value = String(sc.aiPasteText || '');
          updateMemoPasteModalUi();
        }
      } else if (rt && ((Array.isArray(rt.pendingRows) && rt.pendingRows.length > 0) || rt.isPasteOpen || String(rt.pasteText || '').trim())) {
        if (Array.isArray(rt.pendingRows) && rt.pendingRows.length > 0) {
          openRateImportReviewModal(rt.pendingRows, { source: rt.source || 'file' });
          if (rt.policy) {
            state.rateReviewPolicy = rt.policy;
            syncRateReviewPolicyUi();
            updateRateImportReviewSummary();
          }
        } else {
          openRatePasteModal();
          if ($('#ratePasteTextarea')) $('#ratePasteTextarea').value = String(rt.pasteText || '');
        }
      }
    } finally {
      state.isRestoringDrafts = false;
    }

    renderEditorDraftRestoredChip();
    return restoredEditor;
  }

  async function bootstrap() {
    try {
      window.history.replaceState({ view: 'review', ledgerTab: 'customers' }, '', '#review');
    } catch (_e) {}
    if (Appearance) {
      await Appearance.applyToDocument();
    }
    if (PanelsLogic) {
      state.customersPanelExpanded = PanelsLogic.readPanelExpanded(PanelsLogic.PANEL_KEYS.CUSTOMERS_FILTERS);
      state.ratesPanelExpanded = PanelsLogic.readPanelExpanded(PanelsLogic.PANEL_KEYS.PLANT_RATES_TOOLS);
      state.historyFiltersExpanded = PanelsLogic.readPanelExpanded(PanelsLogic.PANEL_KEYS.HISTORY_FILTERS);
    }
    updateCustomersPanelUi();
    updatePlantRatesPanelUi();
    updateHistoryPanelUi();
    DB.onConnectionStatusChange(updateConnectionChip);
    bindEvents();
    const flushAllDrafts = () => {
      if (DraftStore) DraftStore.flushAll();
    };
    window.addEventListener('pagehide', flushAllDrafts);
    window.addEventListener('beforeunload', flushAllDrafts);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushAllDrafts();
    });
    syncStickyHeaderOffset();
    window.addEventListener('resize', syncStickyHeaderOffset);
    if (typeof ResizeObserver !== 'undefined' && $('#appNavbar')) {
      new ResizeObserver(syncStickyHeaderOffset).observe($('#appNavbar'));
    }
    syncSlipThemeFromProfile();
    state.isRestoringDrafts = true;
    try {
      resetBlankMemo();
    } finally {
      state.isRestoringDrafts = false;
    }
    const conn = await DB.initDatabase();
    updateConnectionChip(conn);
    if (SyncController) {
      SyncController.subscribeUi(handleSyncUiChange);
      SyncController.subscribeRemoteBillEvents(handleRemoteBillEvent);
      SyncController.subscribeDataChanged(handleSyncDataChanged);
      SyncController.initialize();
      state.syncUiState = SyncController.getUiState();
      renderSyncStatusChip();
      renderCentralSyncSettingsSection();
    }
    syncStickyHeaderOffset();
    syncSlipThemeFromProfile();
    updateNavbarShopInfo();
    updateLedgerTabCounts();
    const restoredEditor = restoreDraftsOnStartup();
    if (!restoredEditor && !state.currentMemoId && !hasUnsavedDraftContent()) {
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
