/**
 * DraftStore — Device-local persistent store for all in-progress UI drafts,
 * dialog states, and navigation state.
 * Mirrors data/local/DraftStore.kt verbatim; zero DOM dependencies (UMD).
 */
(function (root) {
  'use strict';

  const PREFIX = 'cashmemo.draft.';
  const DEBOUNCE_MS = 500;
  const EXPIRY_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
  const FUTURE_SKEW_MS = 7 * 24 * 60 * 60 * 1000; // 7 days clock skew tolerance

  const KEYS = Object.freeze({
    NAVIGATION: 'navigation',
    EDITOR: 'editor',
    CUSTOMER_FORM: 'customer_form',
    PLANT_RATE_FORM: 'plant_rate_form',
    SETTLE_DUE: 'settle_due',
    CUSTOMER_PHOTO_PENDING: 'customer_photo_pending',
    BILL_PAYMENT_CONFIRM: 'bill_payment_confirm',
    NOTE_FORM: 'note_form',
    TODO_FORM: 'todo_form',
    SCANNER_DIALOG: 'scanner_dialog',
    RATE_IMPORT_DIALOG: 'rate_import_dialog',
    SETTINGS_FORM: 'settings_form'
  });

  const SECRET_SETTING_FIELDS = new Set([
    'geminiApiKey',
    'firebaseConfig',
    'apiKey',
    'password',
    'secret'
  ]);

  function sanitizeSettingsDraft(draft) {
    if (!draft || typeof draft !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(draft)) {
      if (SECRET_SETTING_FIELDS.has(k)) continue;
      if (/api.?key|password|secret|token/i.test(k)) continue;
      out[k] = v;
    }
    return out;
  }

  function hasEditorUserContent(ed, baselineTax = 0) {
    if (!ed || typeof ed !== 'object') return false;
    if (ed.currentMemoId || ed.deliveringOrderId) return true;
    if (String(ed.customerName || '').trim()) return true;
    if (String(ed.customerMobile || '').trim()) return true;
    if (String(ed.customerAddress || '').trim()) return true;
    if (String(ed.dueDate || '').trim()) return true;
    if (Array.isArray(ed.items) && ed.items.some(it => {
      const desc = String(it?.description || '').trim();
      const rate = Number(it?.rate) || 0;
      const qty = it?.quantity !== undefined ? Number(it.quantity) : Number(it?.qty);
      return Boolean(desc) || rate > 0 || (Number.isFinite(qty) && qty !== 1);
    })) return true;
    if ((Number(ed.discount) || 0) > 0) return true;
    const taxVal = Number(ed.taxPercentage) || 0;
    if (Math.abs(taxVal - (Number(baselineTax) || 0)) > 0.001) return true;
    if ((Number(ed.previousDues) || 0) > 0) return true;
    if ((Number(ed.paidAmount) || 0) > 0) return true;
    if (Boolean(ed.hasCustomPayment)) return true;
    if (String(ed.notes || '').trim()) return true;
    if (Boolean(ed.numberTouchedByUser)) return true;
    if (String(ed.memoType || 'CASH').toUpperCase() === 'ORDER') return true;
    if (Boolean(ed.isWholesale)) return true;
    return false;
  }

  function defaultStorage() {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (_e) {
      return null;
    }
  }

  function createDraftStore({ storage = defaultStorage(), clockMs = () => Date.now(), debounceMs = DEBOUNCE_MS } = {}) {
    const timers = new Map();
    const pendingWrites = new Map();
    const keyEpochs = new Map();

    function storageKey(key) {
      return PREFIX + String(key);
    }

    function getEpoch(key) {
      return keyEpochs.get(key) || 0;
    }

    function bumpEpoch(key) {
      const next = getEpoch(key) + 1;
      keyEpochs.set(key, next);
      return next;
    }

    function writeSync(key, payload, expectedEpoch = null) {
      if (expectedEpoch !== null && getEpoch(key) !== expectedEpoch) return false;
      if (key === KEYS.SETTLE_DUE || key === 'settle_due') {
        if (storage) {
          try { storage.removeItem(storageKey(KEYS.SETTLE_DUE)); } catch (_e) {}
        }
        return false;
      }
      if (!storage) return false;
      try {
        if (key === KEYS.CUSTOMER_PHOTO_PENDING) {
          const cid = String(payload?.customerId || '').trim();
          const b64 = String(payload?.previewBase64 || '').trim();
          const rem = Boolean(payload?.showRemoveConfirm);
          if (!cid || (!b64 && !rem)) {
            storage.removeItem(storageKey(key));
            return false;
          }
          const cleanPhoto = {
            customerId: cid,
            previewBase64: b64,
            showRemoveConfirm: rem,
            savedAtMs: clockMs()
          };
          storage.setItem(storageKey(key), JSON.stringify(cleanPhoto));
          return true;
        }
        const cleanPayload = key === KEYS.SETTINGS_FORM
          ? sanitizeSettingsDraft(payload)
          : { ...(payload || {}) };
        cleanPayload.savedAtMs = clockMs();
        const serialized = JSON.stringify(cleanPayload);
        storage.setItem(storageKey(key), serialized);
        return true;
      } catch (_e) {
        return false;
      }
    }

    function cancelPending(key) {
      bumpEpoch(key);
      const t = timers.get(key);
      if (t !== undefined) {
        clearTimeout(t);
        timers.delete(key);
      }
      pendingWrites.delete(key);
    }

    function scheduleSave(key, payload) {
      const epoch = getEpoch(key);
      const snapshot = key === KEYS.SETTINGS_FORM
        ? sanitizeSettingsDraft(payload)
        : (payload && typeof payload === 'object' ? { ...payload } : {});

      const action = () => writeSync(key, snapshot, epoch);
      pendingWrites.set(key, action);

      const prevTimer = timers.get(key);
      if (prevTimer !== undefined) {
        clearTimeout(prevTimer);
      }
      const timer = setTimeout(() => {
        timers.delete(key);
        const queued = pendingWrites.get(key);
        pendingWrites.delete(key);
        if (queued) queued();
      }, debounceMs);
      timers.set(key, timer);
    }

    function saveNow(key, payload) {
      cancelPending(key);
      const epoch = getEpoch(key);
      return writeSync(key, payload, epoch);
    }

    function clear(key) {
      cancelPending(key);
      if (!storage) return;
      try {
        storage.removeItem(storageKey(key));
      } catch (_e) {}
    }

    function read(key) {
      if (key === KEYS.SETTLE_DUE || key === 'settle_due') {
        if (storage) {
          try { storage.removeItem(storageKey(KEYS.SETTLE_DUE)); } catch (_rem) {}
        }
        return null;
      }
      if (!storage) return null;
      let raw;
      try {
        raw = storage.getItem(storageKey(key));
      } catch (_e) {
        return null;
      }
      if (!raw) return null;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (_e) {
        try { storage.removeItem(storageKey(key)); } catch (_rem) {}
        return null;
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        try { storage.removeItem(storageKey(key)); } catch (_rem) {}
        return null;
      }
      const savedAtMs = Number(parsed.savedAtMs) || 0;
      const ageMs = clockMs() - savedAtMs;
      if (savedAtMs <= 0 || ageMs > EXPIRY_MS || ageMs < -FUTURE_SKEW_MS) {
        try { storage.removeItem(storageKey(key)); } catch (_rem) {}
        return null;
      }
      if (key === KEYS.CUSTOMER_PHOTO_PENDING) {
        const cid = String(parsed.customerId || '').trim();
        const b64 = String(parsed.previewBase64 || '').trim();
        const rem = Boolean(parsed.showRemoveConfirm);
        if (!cid || (!b64 && !rem)) {
          try { storage.removeItem(storageKey(key)); } catch (_rem) {}
          return null;
        }
        return {
          customerId: cid,
          previewBase64: b64,
          showRemoveConfirm: rem,
          savedAtMs
        };
      }
      if (key === KEYS.BILL_PAYMENT_CONFIRM) {
        const cid = String(parsed.customerId || '').trim();
        const bid = String(parsed.billId || '').trim();
        const pid = String(parsed.pendingPaymentId || '').trim();
        if (!cid || !bid || !pid) {
          try { storage.removeItem(storageKey(key)); } catch (_rem) {}
          return null;
        }
        return {
          customerId: cid,
          billId: bid,
          billNumber: String(parsed.billNumber || ''),
          amountText: parsed.amountText !== undefined && parsed.amountText !== null ? String(parsed.amountText) : '',
          pendingPaymentId: pid,
          savedAtMs
        };
      }
      return parsed;
    }

    function readSettleDue() {
      clear(KEYS.SETTLE_DUE);
      return null;
    }

    function flushAll() {
      const entries = Array.from(pendingWrites.entries());
      pendingWrites.clear();
      for (const [key, timer] of timers.entries()) {
        clearTimeout(timer);
        timers.delete(key);
      }
      for (const [, action] of entries) {
        try { action(); } catch (_e) {}
      }
    }

    function purgeExpiredAndCorrupt() {
      for (const key of Object.values(KEYS)) {
        if (key === KEYS.SETTLE_DUE) {
          clear(key);
        } else {
          read(key);
        }
      }
    }

    return {
      KEYS,
      PREFIX,
      DEBOUNCE_MS,
      EXPIRY_MS,
      FUTURE_SKEW_MS,
      scheduleSave,
      saveNow,
      read,
      readSettleDue,
      clear,
      flushAll,
      purgeExpiredAndCorrupt
    };
  }

  const defaultInstance = createDraftStore();

  const exported = {
    PREFIX,
    DEBOUNCE_MS,
    EXPIRY_MS,
    FUTURE_SKEW_MS,
    KEYS,
    hasEditorUserContent,
    sanitizeSettingsDraft,
    createDraftStore,
    scheduleSave: (...args) => defaultInstance.scheduleSave(...args),
    saveNow: (...args) => defaultInstance.saveNow(...args),
    read: (...args) => defaultInstance.read(...args),
    readSettleDue: () => defaultInstance.readSettleDue(),
    clear: (...args) => defaultInstance.clear(...args),
    flushAll: (...args) => defaultInstance.flushAll(...args),
    purgeExpiredAndCorrupt: (...args) => defaultInstance.purgeExpiredAndCorrupt(...args)
  };

  root.CashmemoDraftStore = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
