/**
 * CashmemoDB - Persistent Server-Side & Local Storage Hybrid Layer
 * Mirrors Android CashmemoRepository & NotesRepository behavior (v7 backup + payments + orders + notes/todos).
 */

(function (window) {
  'use strict';

  const Domain = window.CashmemoDomain;
  let startupRepairLogged = false;

  function repairInconsistentLocal({ logOnce = false } = {}) {
    const L = window.CashmemoLedger;
    if (!L || typeof L.reconcileInconsistentCustomers !== 'function') return [];
    const { customers, changedIds } = L.reconcileInconsistentCustomers(cachedCustomers, cachedBills, cachedPayments);
    if (changedIds.length > 0) {
      cachedCustomers = customers;
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      if (!logOnce || !startupRepairLogged) {
        startupRepairLogged = true;
        console.log(`[repair] ${changedIds.length} customers`, changedIds);
      }
    }
    return changedIds;
  }

  let cachedSettings = null;
  let cachedBills = [];
  let cachedCustomers = [];
  let cachedRates = [];
  let cachedPayments = [];
  let cachedNotes = [];
  let cachedTodos = [];
  let cachedPhotos = {};
  let cachedPhotoMetas = {};
  const photoDataUrlLru = new Map();
  const photoInFlight = new Map();
  const MAX_PHOTO_LRU_SIZE = 64;
  let isBackendOnline = false;
  let lastBackendError = null;
  let onStatusChangeCallback = null;
  let syncHooks = null;

  const STORAGE_KEYS = {
    BUSINESS_PROFILE: 'cashmemo_business_profile_v2',
    MEMOS: 'cashmemo_memos_v2',
    CUSTOMERS: 'cashmemo_customers_v2',
    RATES: 'cashmemo_rates_v2',
    PAYMENTS: 'cashmemo_payments_v2',
    NOTES: 'cashmemo_notes_v2',
    TODOS: 'cashmemo_todos_v2',
    CUSTOMER_PHOTOS: 'cashmemo.customerPhotos',
    GEMINI_API_KEY: 'cashmemo_gemini_api_key_local'
  };

  function stripPhotoField(cust) {
    if (!cust || typeof cust !== 'object') return cust;
    if (!Object.prototype.hasOwnProperty.call(cust, 'photoBase64')) return cust;
    const copy = { ...cust };
    delete copy.photoBase64;
    return copy;
  }

  function decodeValidPhoto(rawB64) {
    const P = window.CashmemoPhoto;
    if (!P || !rawB64 || typeof rawB64 !== 'string') return null;
    const bytes = P.decodeValidSyncedPhotoBytes(rawB64);
    if (!bytes) return null;
    return { bytes, photoBase64: P.encodeBase64(bytes) };
  }

  function mimeTypeForImageBytes(bytes) {
    if (bytes && bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    if (bytes && bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      return 'image/webp';
    }
    return 'image/jpeg';
  }

  function setLruPhotoDataUrl(cacheKey, dataUrl) {
    if (!cacheKey || !dataUrl) return;
    if (photoDataUrlLru.has(cacheKey)) photoDataUrlLru.delete(cacheKey);
    while (photoDataUrlLru.size >= MAX_PHOTO_LRU_SIZE) {
      const oldestKey = photoDataUrlLru.keys().next().value;
      if (oldestKey === undefined) break;
      photoDataUrlLru.delete(oldestKey);
    }
    photoDataUrlLru.set(cacheKey, dataUrl);
  }

  function invalidateCustomerLru(customerId) {
    const prefix = `${String(customerId)}:`;
    for (const k of Array.from(photoDataUrlLru.keys())) {
      if (k.startsWith(prefix)) photoDataUrlLru.delete(k);
    }
  }

  function sanitizeLocalPhotosMap(rawMap) {
    const out = {};
    if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
    for (const [cid, entry] of Object.entries(rawMap)) {
      if (!entry || typeof entry !== 'object') continue;
      const valid = decodeValidPhoto(entry.photoBase64);
      if (valid) {
        out[String(cid)] = {
          photoBase64: valid.photoBase64,
          updatedAt: Number(entry.updatedAt) || 0
        };
      }
    }
    return out;
  }

  function rebuildPhotoMetasFromLocal() {
    const metas = {};
    for (const [cid, entry] of Object.entries(cachedPhotos || {})) {
      if (entry && entry.photoBase64) {
        metas[cid] = Number(entry.updatedAt) || 0;
      }
    }
    cachedPhotoMetas = metas;
  }

  function getLocal(key, fallback = null) {
    try {
      const val = localStorage.getItem(key);
      return val ? JSON.parse(val) : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function setLocal(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (_) {}
  }

  function getGeminiApiKey() {
    try {
      return localStorage.getItem(STORAGE_KEYS.GEMINI_API_KEY) || '';
    } catch (_) {
      return '';
    }
  }

  function setGeminiApiKey(key) {
    try {
      const clean = String(key || '').trim();
      if (clean) localStorage.setItem(STORAGE_KEYS.GEMINI_API_KEY, clean);
      else localStorage.removeItem(STORAGE_KEYS.GEMINI_API_KEY);
    } catch (_) {}
  }

  function registerSyncHooks(hooks) {
    syncHooks = hooks || null;
  }

  function emitHook(fnName, ...args) {
    if (syncHooks && typeof syncHooks[fnName] === 'function') {
      try {
        syncHooks[fnName](...args);
      } catch (_) {}
    }
  }

  function normalizeSettingsLocal(raw) {
    const defaults = window.SampleData.DEFAULT_BUSINESS_PROFILE;
    const merged = { ...defaults, ...(raw || {}) };
    delete merged.geminiApiKey;
    delete merged.firebaseConfig;
    merged.gstin = Domain.cleanGstin(merged.gstin);
    merged.currencySymbol = String(merged.currencySymbol || '').trim() || '₹';
    merged.nextMemoNumber = Math.max(1, parseInt(merged.nextMemoNumber, 10) || 1001);
    merged.nextOrderNumber = Math.max(1, parseInt(merged.nextOrderNumber, 10) || 101);
    merged.defaultTaxPercentage = Number(merged.defaultTaxPercentage) || 0;
    merged.enableTax = Boolean(merged.enableTax);
    merged.upiVpa = String(merged.upiVpa || '').trim();
    merged.upiDefaultNote = String(merged.upiDefaultNote || '').trim();
    merged.phone = String(merged.phone || '').trim();
    merged.email = String(merged.email || '').trim();
    merged.termsNote = String(merged.termsNote || '').trim() || defaults.termsNote;
    merged.signerName = String(merged.signerName || '').trim() || defaults.signerName;
    merged.geminiModel = String(merged.geminiModel || '').trim() || defaults.geminiModel;

    if (!['classic_nursery', 'modern_receipt'].includes(merged.billExportLayout)) {
      merged.billExportLayout = merged.printTheme === 'modern' ? 'modern_receipt' : 'classic_nursery';
    }
    merged.printTheme = merged.billExportLayout === 'modern_receipt' ? 'modern' : 'traditional';
    if (!['gemini', 'other_ai'].includes(merged.scanEngine)) merged.scanEngine = 'gemini';
    if (!['english_with_hindi', 'english_only', 'original'].includes(merged.translationMode)) {
      merged.translationMode = 'english_with_hindi';
    }
    if (!['roman_with_hindi', 'english_with_hindi', 'as_written'].includes(merged.rateNameStyle)) {
      merged.rateNameStyle = 'roman_with_hindi';
    }
    return merged;
  }

  function setConnectionStatus(online, errMsg = null) {
    isBackendOnline = Boolean(online);
    lastBackendError = errMsg;
    if (typeof onStatusChangeCallback === 'function') {
      onStatusChangeCallback({ isBackendOnline, lastBackendError });
    }
  }

  function onConnectionStatusChange(cb) {
    onStatusChangeCallback = cb;
  }

  function getConnectionStatus() {
    return { isBackendOnline, lastBackendError };
  }

  function persistAllLocal() {
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    setLocal(STORAGE_KEYS.RATES, cachedRates);
    setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
    setLocal(STORAGE_KEYS.NOTES, cachedNotes);
    setLocal(STORAGE_KEYS.TODOS, cachedTodos);
    setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
  }

  async function initDatabase() {
    try {
      const res = await fetch('/api/settings', { cache: 'no-cache' });
      if (res.ok) {
        const rawSettings = await res.json();
        cachedSettings = normalizeSettingsLocal(rawSettings);
        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);

        const [billsRes, custRes, ratesRes, payRes, notesRes, todosRes, photosRes] = await Promise.all([
          fetch('/api/bills', { cache: 'no-cache' }),
          fetch('/api/customers?includePhotos=0', { cache: 'no-cache' }),
          fetch('/api/rates', { cache: 'no-cache' }),
          fetch('/api/payments', { cache: 'no-cache' }),
          fetch('/api/notes', { cache: 'no-cache' }),
          fetch('/api/todos', { cache: 'no-cache' }),
          fetch('/api/customer-photos', { cache: 'no-cache' }).catch(() => null)
        ]);
        if (billsRes.ok) {
          cachedBills = (await billsRes.json()).map(b => ({ ...Domain.stripDerivedBillFields(b), isSynced: true }));
          setLocal(STORAGE_KEYS.MEMOS, cachedBills);
        }
        if (custRes.ok) {
          cachedCustomers = ((await custRes.json()) || []).map(stripPhotoField);
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        if (ratesRes.ok) {
          cachedRates = await ratesRes.json();
          setLocal(STORAGE_KEYS.RATES, cachedRates);
        }
        if (payRes.ok) {
          cachedPayments = await payRes.json();
          setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
        }
        if (notesRes.ok) {
          cachedNotes = await notesRes.json();
          setLocal(STORAGE_KEYS.NOTES, cachedNotes);
        }
        if (todosRes.ok) {
          cachedTodos = await todosRes.json();
          setLocal(STORAGE_KEYS.TODOS, cachedTodos);
        }
        cachedPhotos = sanitizeLocalPhotosMap(getLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, {}));
        if (photosRes && photosRes.ok) {
          const pJson = await photosRes.json().catch(() => ({}));
          cachedPhotoMetas = (pJson && pJson.photos && typeof pJson.photos === 'object') ? { ...pJson.photos } : {};
        } else {
          rebuildPhotoMetasFromLocal();
        }

        setConnectionStatus(true, null);
        return { isBackendOnline: true };
      }
    } catch (e) {
      setConnectionStatus(false, e.message);
    }

    cachedSettings = normalizeSettingsLocal(getLocal(STORAGE_KEYS.BUSINESS_PROFILE, window.SampleData.DEFAULT_BUSINESS_PROFILE));
    cachedBills = (getLocal(STORAGE_KEYS.MEMOS, []) || []).map(b => Domain.stripDerivedBillFields(b));
    cachedCustomers = (getLocal(STORAGE_KEYS.CUSTOMERS, []) || []).map(stripPhotoField);
    cachedRates = getLocal(STORAGE_KEYS.RATES, []) || [];
    cachedPayments = getLocal(STORAGE_KEYS.PAYMENTS, []) || [];
    cachedNotes = getLocal(STORAGE_KEYS.NOTES, []) || [];
    cachedTodos = getLocal(STORAGE_KEYS.TODOS, []) || [];
    cachedPhotos = sanitizeLocalPhotosMap(getLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, {}));
    rebuildPhotoMetasFromLocal();
    repairInconsistentLocal({ logOnce: true });
    setConnectionStatus(false, lastBackendError);
    return { isBackendOnline: false };
  }

  // --- Settings ---
  function getBusinessProfile() {
    if (!cachedSettings) {
      cachedSettings = normalizeSettingsLocal(getLocal(STORAGE_KEYS.BUSINESS_PROFILE, window.SampleData.DEFAULT_BUSINESS_PROFILE));
    }
    return cachedSettings;
  }

  async function saveBusinessProfile(profile, { setCountersExplicitly = false, silentRemote = false } = {}) {
    const current = getBusinessProfile();
    const merged = normalizeSettingsLocal({ ...current, ...profile });
    if (!setCountersExplicitly) {
      merged.nextMemoNumber = Math.max(current.nextMemoNumber || 1001, merged.nextMemoNumber || 1001);
      merged.nextOrderNumber = Math.max(current.nextOrderNumber || 101, merged.nextOrderNumber || 101);
    }
    cachedSettings = merged;
    setLocal(STORAGE_KEYS.BUSINESS_PROFILE, merged);

    if (isBackendOnline) {
      try {
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...merged, setCountersExplicitly })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.settings) {
          cachedSettings = normalizeSettingsLocal(json.settings);
          setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
        }
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    if (!silentRemote) emitHook('onShopSettingsSaved', cachedSettings, Date.now());
    return cachedSettings;
  }

  function incrementNextNumber(memoType, usedNum) {
    const profile = getBusinessProfile();
    if (Domain.parseMemoType(memoType) === 'ORDER') {
      const next = Domain.incrementNextIfNeeded(profile.nextOrderNumber || 101, usedNum, 101);
      if (next !== profile.nextOrderNumber) {
        profile.nextOrderNumber = next;
        cachedSettings = normalizeSettingsLocal(profile);
        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
      }
    } else {
      const next = Domain.incrementNextIfNeeded(profile.nextMemoNumber || 1001, usedNum, 1001);
      if (next !== profile.nextMemoNumber) {
        profile.nextMemoNumber = next;
        cachedSettings = normalizeSettingsLocal(profile);
        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
      }
    }
  }

  // --- Payments Helper ---
  function getLaterPaidMap() {
    const map = {};
    for (const p of (cachedPayments || [])) {
      for (const a of (p.allocations || [])) {
        const mid = String(a.memoId || '').trim();
        if (!mid) continue;
        map[mid] = Domain.round2((map[mid] || 0) + (Number(a.amount) || 0));
      }
    }
    return map;
  }

  function attachLaterPaid(bill, laterMap) {
    const mType = Domain.parseMemoType(bill.memoType);
    const lp = mType === 'ORDER' ? 0 : (laterMap[String(bill.id)] || 0);
    return { ...bill, laterPaid: lp };
  }

  // --- Bills (Cash Memos & Order Memos) ---
  function getAllMemos({ raw = false } = {}) {
    if (!cachedBills) cachedBills = [];
    const sorted = [...cachedBills].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
    if (raw) return sorted.map(b => Domain.stripDerivedBillFields(b));
    const laterMap = getLaterPaidMap();
    return sorted.map(b => attachLaterPaid(b, laterMap));
  }

  function getAllCashMemos() {
    return getAllMemos().filter(m => Domain.parseMemoType(m.memoType) !== 'ORDER');
  }

  function getAllOrders() {
    return getAllMemos().filter(m => Domain.parseMemoType(m.memoType) === 'ORDER');
  }

  function getMemoById(id, { withLaterPaid = false } = {}) {
    const found = (cachedBills || []).find(m => String(m.id) === String(id)) || null;
    if (!found) return null;
    if (!withLaterPaid) return Domain.stripDerivedBillFields(found);
    return attachLaterPaid(found, getLaterPaidMap());
  }

  async function saveMemo(memoData, linkedOrderId = null, options = {}) {
    const profile = getBusinessProfile();
    const now = Date.now();
    const existingIdx = memoData.id
      ? cachedBills.findIndex(m => String(m.id) === String(memoData.id))
      : -1;
    const previousVersion = existingIdx !== -1 ? cachedBills[existingIdx] : null;
    const id = memoData.id || Domain.newId('memo');

    const memoType = Domain.parseMemoType(memoData.memoType);
    const defaultNo = Domain.defaultNewMemoNumber(profile, memoType);
    const balDue = Domain.round2(Number(memoData.balanceDue) || 0);
    const memoEntity = Domain.stripDerivedBillFields({
      id: id,
      memoNumber: String(memoData.memoNumber || defaultNo).trim(),
      date: memoData.date || '',
      dueDate: memoType === 'ORDER' ? String(memoData.dueDate || '').trim() : '',
      customerName: String(memoData.customerName || '').trim(),
      customerMobile: String(memoData.customerMobile || '').trim(),
      customerAddress: String(memoData.customerAddress || '').trim(),
      customerGstin: String(memoData.customerGstin || '').trim(),
      items: Array.isArray(memoData.items) ? memoData.items : [],
      subtotal: Domain.round2(Number(memoData.subtotal) || 0),
      discount: Domain.round2(Number(memoData.discount) || 0),
      discountType: memoData.discountType === '%' ? '%' : 'amount',
      taxPercentage: Domain.round2(Number(memoData.taxPercentage) || 0),
      taxAmount: Domain.round2(Number(memoData.taxAmount) || 0),
      previousDues: memoType === 'ORDER' ? 0 : Domain.round2(Number(memoData.previousDues) || 0),
      grandTotal: Domain.round2(Number(memoData.grandTotal) || 0),
      paidAmount: Domain.round2(Number(memoData.paidAmount) || 0),
      balanceDue: balDue,
      paymentMethod: memoData.paymentMethod || 'Cash',
      paymentStatusNote: memoType === 'ORDER'
        ? String(memoData.paymentStatusNote || '').trim()
        : (balDue > 0.009 ? (String(memoData.paymentStatusNote || '').trim() || 'Carry Forward') : 'Fully Paid'),
      notes: memoData.notes || '',
      rawOcrText: memoData.rawOcrText || '',
      isWholesale: Boolean(memoData.isWholesale),
      memoType: memoType,
      orderStatus: memoType === 'ORDER' ? Domain.parseOrderStatus(memoData.orderStatus) : '',
      linkedMemoId: String(memoData.linkedMemoId || '').trim(),
      createdAt: Number(memoData.createdAt) || (previousVersion ? Number(previousVersion.createdAt) : 0) || now,
      updatedAt: Number(memoData.updatedAt) || now,
      isSynced: Boolean(options?.isSynced)
    });

    if (existingIdx !== -1) cachedBills[existingIdx] = memoEntity;
    else cachedBills.unshift(memoEntity);

    let updatedLinkedOrder = null;
    if (memoType !== 'ORDER' && linkedOrderId) {
      const ordIdx = cachedBills.findIndex(
        b => String(b.id) === String(linkedOrderId) && Domain.parseMemoType(b.memoType) === 'ORDER'
      );
      if (ordIdx !== -1) {
        updatedLinkedOrder = {
          ...cachedBills[ordIdx],
          orderStatus: 'DELIVERED',
          linkedMemoId: memoEntity.id,
          updatedAt: now
        };
        cachedBills[ordIdx] = updatedLinkedOrder;
      }
    }

    incrementNextNumber(memoType, memoEntity.memoNumber);
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);

    const reconcileCashLocally = () => {
      if (memoType === 'ORDER') return;
      Domain.reconcileCustomerFromMemos(
        cachedCustomers, cachedBills,
        memoEntity.customerName, memoEntity.customerMobile, memoEntity.customerAddress, now, cachedPayments
      );
      if (previousVersion && !Domain.CustomerMatcher.matches(
        previousVersion.customerName, previousVersion.customerMobile,
        memoEntity.customerName, memoEntity.customerMobile
      )) {
        Domain.reconcileCustomerFromMemos(
          cachedCustomers, cachedBills,
          previousVersion.customerName, previousVersion.customerMobile, previousVersion.customerAddress, now, cachedPayments
        );
      }
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    };

    const emitSaveHooks = (savedMemo) => {
      if (options?.skipSyncHooks) return;
      const numChanged = previousVersion !== null && previousVersion.memoNumber !== savedMemo.memoNumber;
      emitHook('onBillSaved', savedMemo, previousVersion === null, numChanged, now);
      if (updatedLinkedOrder) {
        emitHook('onBillSaved', updatedLinkedOrder, false, false, now);
      }
    };

    if (!isBackendOnline) {
      reconcileCashLocally();
      emitSaveHooks(memoEntity);
      return memoEntity;
    }

    try {
      const bodyPayload = linkedOrderId ? { ...memoEntity, linkedOrderId } : memoEntity;
      const res = await fetch('/api/bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const saved = { ...Domain.stripDerivedBillFields(json.bill || memoEntity), isSynced: options?.isSynced !== undefined ? Boolean(options.isSynced) : true };
      const idx = cachedBills.findIndex(m => String(m.id) === String(saved.id));
      if (idx !== -1) cachedBills[idx] = saved;
      setLocal(STORAGE_KEYS.MEMOS, cachedBills);

      const [custRes, settRes] = await Promise.all([
        fetch('/api/customers?includePhotos=0', { cache: 'no-cache' }),
        fetch('/api/settings', { cache: 'no-cache' })
      ]);
      if (custRes.ok) {
        cachedCustomers = ((await custRes.json()) || []).map(stripPhotoField);
        setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      }
      if (settRes.ok) {
        cachedSettings = normalizeSettingsLocal(await settRes.json());
        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
      }
      setConnectionStatus(true, null);
      emitSaveHooks(saved);
      return saved;
    } catch (e) {
      reconcileCashLocally();
      setConnectionStatus(false, e.message);
      emitSaveHooks(memoEntity);
      return memoEntity;
    }
  }

  async function updateOrderStatus(orderId, status) {
    const cleanStatus = Domain.parseOrderStatus(status);
    const now = Date.now();
    const idx = cachedBills.findIndex(b => String(b.id) === String(orderId));
    if (idx === -1) return null;
    const prev = cachedBills[idx];
    const updated = {
      ...prev,
      orderStatus: cleanStatus,
      linkedMemoId: cleanStatus === 'PENDING' ? '' : (prev.linkedMemoId || ''),
      updatedAt: now
    };
    cachedBills[idx] = updated;
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/status`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderStatus: cleanStatus })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.bill) {
          cachedBills[idx] = { ...Domain.stripDerivedBillFields(json.bill), isSynced: true };
          setLocal(STORAGE_KEYS.MEMOS, cachedBills);
        }
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onBillSaved', cachedBills[idx], false, false, now);
    return cachedBills[idx];
  }

  async function deleteMemo(id) {
    const now = Date.now();
    const existing = cachedBills.find(m => String(m.id) === String(id));
    cachedBills = cachedBills.filter(m => String(m.id) !== String(id));

    const revertedOrderIds = [];
    if (!existing || Domain.parseMemoType(existing.memoType) !== 'ORDER') {
      cachedBills = cachedBills.map(b => {
        if (Domain.parseMemoType(b.memoType) === 'ORDER' && String(b.linkedMemoId || '') === String(id)) {
          revertedOrderIds.push(b.id);
          return { ...b, orderStatus: 'PENDING', linkedMemoId: '', updatedAt: now };
        }
        return b;
      });
      cachedPayments = (cachedPayments || []).map(p => ({
        ...p,
        allocations: (p.allocations || []).filter(a => String(a.memoId || '') !== String(id))
      }));
      setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
    }
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/bills/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
        const [custRes, payRes] = await Promise.all([
          fetch('/api/customers?includePhotos=0', { cache: 'no-cache' }),
          fetch('/api/payments', { cache: 'no-cache' })
        ]);
        if (custRes.ok) {
          cachedCustomers = ((await custRes.json()) || []).map(stripPhotoField);
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        if (payRes.ok) {
          cachedPayments = await payRes.json();
          setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
        }
        setConnectionStatus(true, null);
        emitHook('onBillDeleted', id, now);
        revertedOrderIds.forEach(oid => {
          const ord = getMemoById(oid);
          if (ord) emitHook('onBillSaved', ord, false, false, now);
        });
        return true;
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }

    if (existing && Domain.parseMemoType(existing.memoType) !== 'ORDER') {
      Domain.reconcileCustomerFromMemos(
        cachedCustomers, cachedBills,
        existing.customerName, existing.customerMobile, existing.customerAddress, now, cachedPayments
      );
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    }
    emitHook('onBillDeleted', id, now);
    revertedOrderIds.forEach(oid => {
      const ord = getMemoById(oid);
      if (ord) emitHook('onBillSaved', ord, false, false, now);
    });
    return true;
  }

  function searchMemos(query = '', filter = 'ALL', selectedDate = '') {
    const memos = getAllCashMemos();
    const RF = window.CashmemoRollForward;
    const targets = RF ? RF.computeAcrossMemos(memos, cachedCustomers) : {};
    const q = query.trim().toLowerCase();
    const d = selectedDate.trim();

    return memos.filter(m => {
      const pending = RF ? RF.isBillPendingDue(m, targets) : Domain.hasEffectivePendingDue(m);
      if (filter === 'PENDING_DUE' && !pending) return false;
      if (filter === 'PAID' && pending) return false;
      if (d && String(m.date || '').trim() !== d) return false;
      if (!q) return true;

      const itemsMatch = (m.items || []).some(it =>
        String(it.description || '').toLowerCase().includes(q)
      );
      return (
        String(m.memoNumber || '').toLowerCase().includes(q) ||
        String(m.customerName || '').toLowerCase().includes(q) ||
        String(m.customerMobile || '').toLowerCase().includes(q) ||
        String(m.customerAddress || '').toLowerCase().includes(q) ||
        String(m.date || '').toLowerCase().includes(q) ||
        String(m.dueDate || '').toLowerCase().includes(q) ||
        itemsMatch
      );
    });
  }

  // --- Customers & Payments Ledger ---
  function getAllCustomers() {
    return [...(cachedCustomers || [])].sort((a, b) => (Number(b.lastTransactionAt) || 0) - (Number(a.lastTransactionAt) || 0));
  }

  function getAllPayments() {
    return [...(cachedPayments || [])].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function getPaymentsForCustomer(customer) {
    if (!customer) return [];
    const cid = String(customer.id || '');
    return getAllPayments().filter(p =>
      (cid && String(p.customerId || '') === cid) ||
      Domain.matchesCustomerRecord(p.customerName, p.customerMobile, customer)
    );
  }

  async function addRegularCustomer(name, phone, address) {
    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanAddress = String(address || '').trim();
    const existing = Domain.CustomerMatcher.findMatch(cachedCustomers, cleanName, cleanPhone);
    if (existing) return existing;

    const now = Date.now();
    const entity = {
      id: Domain.newId('cust'),
      name: cleanName || `Customer (${cleanPhone})`,
      phoneNumber: cleanPhone,
      address: cleanAddress,
      outstandingBalance: 0,
      totalPurchased: 0,
      totalPaid: 0,
      lastPromiseNote: 'Fully Paid',
      lastTransactionAt: now,
      createdAt: now,
      reconcile: true
    };
    return saveCustomer(entity);
  }

  async function saveCustomer(customerData) {
    const now = Date.now();
    const isEdit = Boolean(customerData.id);
    const id = isEdit ? customerData.id : Domain.newId('cust');

    const incomingValidPhoto = decodeValidPhoto(customerData.photoBase64);

    const entity = {
      id: id,
      name: String(customerData.name || '').trim(),
      phoneNumber: String(customerData.phoneNumber || '').trim(),
      address: String(customerData.address || '').trim(),
      outstandingBalance: Domain.round2(Number(customerData.outstandingBalance) || 0),
      totalPurchased: Domain.round2(Number(customerData.totalPurchased) || 0),
      totalPaid: Domain.round2(Number(customerData.totalPaid) || 0),
      lastPromiseNote: String(customerData.lastPromiseNote || 'Fully Paid').trim() || 'Fully Paid',
      lastTransactionAt: customerData.lastTransactionAt !== undefined ? Number(customerData.lastTransactionAt) : now,
      createdAt: Number(customerData.createdAt) || now
    };

    const idx = cachedCustomers.findIndex(c => String(c.id) === String(id));
    if (idx !== -1) cachedCustomers[idx] = entity;
    else cachedCustomers.unshift(entity);
    Domain.reconcileMatchedCustomer(entity, cachedBills, entity.name, entity.phoneNumber, entity.address, now, cachedPayments);
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    if (incomingValidPhoto) {
      cachedPhotos[id] = { photoBase64: incomingValidPhoto.photoBase64, updatedAt: now };
      cachedPhotoMetas[id] = now;
      setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
    }

    if (isBackendOnline) {
      try {
        const postBody = incomingValidPhoto ? { ...entity, photoBase64: incomingValidPhoto.photoBase64 } : entity;
        const res = await fetch('/api/customers?reconcile=1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(postBody)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.customer) {
          const clean = stripPhotoField(json.customer);
          const cIdx = cachedCustomers.findIndex(c => String(c.id) === String(clean.id));
          if (cIdx !== -1) cachedCustomers[cIdx] = clean;
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
          setConnectionStatus(true, null);
          emitHook('onCustomerSaved', clean.id, now);
          return clean;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onCustomerSaved', entity.id, now);
    return entity;
  }

  async function receivePayment(
    customerId,
    {
      amount,
      method = 'Cash',
      date = '',
      note = '',
      selectedMemoIds = null,
      paymentId = ''
    } = {}
  ) {
    const cust = cachedCustomers.find(c => String(c.id) === String(customerId));
    if (!cust) throw new Error('Customer not found');

    const now = Date.now();
    const utils = window.CashmemoCustomerUtils;
    const rawPid = String(paymentId || '').trim();
    const resolvedId = rawPid || (utils ? utils.newPaymentId(now) : `pay_${now}_${Domain.hex8().slice(0, 6)}`);
    const cleanNote = String(note || '').trim();
    const cleanMethod = String(method || '').trim() || 'Cash';
    const cleanDate = String(date || '').trim() || Domain.DateUtils.todayDdMmYyyy();
    const amt = Domain.round2(Math.max(0, Number(amount) || 0));

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}/receive-payment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: amt,
            method: cleanMethod,
            date: cleanDate,
            note: cleanNote,
            selectedMemoIds: Array.isArray(selectedMemoIds) ? selectedMemoIds : null,
            paymentId: resolvedId
          })
        });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try { errMsg = (await res.json()).error || errMsg; } catch (_) {}
          throw new Error(errMsg);
        }
        const json = await res.json();
        if (json.payment) {
          cachedPayments = [json.payment, ...cachedPayments.filter(p => String(p.id) !== String(json.payment.id))];
          setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
        }
        if (json.customer) {
          const idx = cachedCustomers.findIndex(c => String(c.id) === String(customerId));
          if (idx !== -1) cachedCustomers[idx] = json.customer;
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        setConnectionStatus(true, null);
        if (!json.alreadyApplied) {
          emitHook('onPaymentSaved', json.payment?.id, now);
        }
        return json;
      } catch (e) {
        if (e.message && !e.message.startsWith('HTTP 5') && !e.message.includes('fetch') && !e.message.includes('Network')) {
          throw e;
        }
        setConnectionStatus(false, e.message);
      }
    }

    const existing = cachedPayments.find(p => String(p.id) === resolvedId);
    if (existing) {
      return { success: true, payment: existing, customer: cust, alreadyApplied: true };
    }
    if (amt <= 0.009) throw new Error('Payment amount must be greater than zero');

    const L = window.CashmemoLedger;
    const cashBills = (cachedBills || []).filter(b => Domain.parseMemoType(b.memoType) !== 'ORDER');
    const billsWithLp = L
      ? L.filterBillsForCustomer(cust, L.attachLaterPaid(cashBills, cachedPayments))
      : cashBills
          .filter(b => Domain.matchesCustomerRecord(b.customerName, b.customerMobile, cust))
          .map(b => attachLaterPaid(b, getLaterPaidMap()));
    const openBills = Domain.PaymentAllocator.findOpenBills(billsWithLp);
    const selectedSet = Array.isArray(selectedMemoIds) ? new Set(selectedMemoIds.map(String)) : null;
    const targetBills = selectedSet ? openBills.filter(b => selectedSet.has(String(b.id))) : openBills;
    const allocRes = Domain.PaymentAllocator.allocate(targetBills, amt);

    const payment = {
      id: resolvedId,
      customerId: cust.id,
      customerName: cust.name || '',
      customerMobile: cust.phoneNumber || '',
      amount: amt,
      method: cleanMethod,
      note: cleanNote,
      date: cleanDate,
      createdAt: now,
      allocations: allocRes.allocations.map((share, idx) => ({
        id: utils ? utils.newAllocationId(idx, now) : `alloc_${now}_${idx}_${Domain.hex8().slice(0, 6)}`,
        paymentId: resolvedId,
        memoId: share.memoId,
        amount: share.amount
      }))
    };

    cachedPayments.unshift(payment);
    setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
    Domain.reconcileMatchedCustomer(cust, cachedBills, cust.name, cust.phoneNumber, cust.address, now, cachedPayments);
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    emitHook('onPaymentSaved', resolvedId, now);
    return { success: true, customer: cust, payment };
  }

  async function recordCustomerPayment(
    customerId,
    amountReceived,
    promiseNote = '',
    method = 'Cash',
    date = Domain.DateUtils.todayDdMmYyyy(),
    selectedMemoIds = null
  ) {
    return receivePayment(customerId, {
      amount: amountReceived,
      note: promiseNote,
      method,
      date,
      selectedMemoIds
    });
  }

  async function deletePayment(paymentId) {
    const now = Date.now();
    const existing = cachedPayments.find(p => String(p.id) === String(paymentId));

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/payments/${encodeURIComponent(paymentId)}`, { method: 'DELETE' });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try { errMsg = (await res.json()).error || errMsg; } catch (_) {}
          throw new Error(errMsg);
        }
        const json = await res.json().catch(() => ({}));
        cachedPayments = cachedPayments.filter(p => String(p.id) !== String(paymentId));
        setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
        const custRes = await fetch('/api/customers?includePhotos=0', { cache: 'no-cache' });
        if (custRes.ok) {
          cachedCustomers = ((await custRes.json()) || []).map(stripPhotoField);
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        setConnectionStatus(true, null);
        emitHook('onPaymentDeleted', paymentId, now);
        return { success: true, deleted: json.deleted !== undefined ? Boolean(json.deleted) : Boolean(existing) };
      } catch (e) {
        if (e.message && !e.message.startsWith('HTTP 5') && !e.message.includes('fetch') && !e.message.includes('Network')) {
          throw e;
        }
        setConnectionStatus(false, e.message);
      }
    }

    cachedPayments = cachedPayments.filter(p => String(p.id) !== String(paymentId));
    setLocal(STORAGE_KEYS.PAYMENTS, cachedPayments);
    if (existing) {
      const cust = cachedCustomers.find(c => String(c.id) === String(existing.customerId)) ||
        Domain.CustomerMatcher.findMatch(cachedCustomers, existing.customerName, existing.customerMobile);
      if (cust) {
        Domain.reconcileMatchedCustomer(cust, cachedBills, cust.name, cust.phoneNumber, cust.address, now, cachedPayments);
        setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      }
    }
    emitHook('onPaymentDeleted', paymentId, now);
    return { success: true, deleted: Boolean(existing) };
  }

  async function recalculateCustomerFromBills(custId) {
    const now = Date.now();
    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(custId)}/recalculate`, { method: 'POST' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.customer) {
          const idx = cachedCustomers.findIndex(c => String(c.id) === String(custId));
          if (idx !== -1) cachedCustomers[idx] = json.customer;
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
          setConnectionStatus(true, null);
          return json.customer;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    const c = cachedCustomers.find(x => String(x.id) === String(custId));
    if (!c) return null;
    Domain.reconcileMatchedCustomer(c, cachedBills, c.name, c.phoneNumber, c.address, now, cachedPayments);
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    return c;
  }

  async function recalculateAllCustomers() {
    if (isBackendOnline) {
      try {
        const res = await fetch('/api/customers/recalculate', { method: 'POST' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (Array.isArray(json.customers)) {
          cachedCustomers = json.customers;
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        setConnectionStatus(true, null);
        return cachedCustomers;
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    const now = Date.now();
    for (const c of cachedCustomers) {
      Domain.reconcileMatchedCustomer(c, cachedBills, c.name, c.phoneNumber, c.address, now, cachedPayments);
    }
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    return cachedCustomers;
  }

  async function deleteCustomer(id) {
    const now = Date.now();
    const cid = String(id);
    cachedCustomers = cachedCustomers.filter(c => String(c.id) !== cid);
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    if (Object.prototype.hasOwnProperty.call(cachedPhotos, cid)) {
      delete cachedPhotos[cid];
      setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
    }
    delete cachedPhotoMetas[cid];
    invalidateCustomerLru(cid);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onCustomerDeleted', id, now);
    return true;
  }

  // --- Customer Photos ---
  function getCustomerPhotoMetas() {
    return { ...(cachedPhotoMetas || {}) };
  }

  function getCustomerPhotoUpdatedAt(customerId) {
    return Number((cachedPhotoMetas || {})[String(customerId)]) || 0;
  }

  function exportLocalPhotosMap() {
    return { ...(cachedPhotos || {}) };
  }

  function peekCustomerPhotoDataUrl(customerId, updatedAt = null) {
    const cid = String(customerId || '');
    const ts = updatedAt !== null ? Number(updatedAt) || 0 : getCustomerPhotoUpdatedAt(cid);
    if (!cid || ts <= 0) return null;
    const key = `${cid}:${ts}`;
    if (!photoDataUrlLru.has(key)) return null;
    const val = photoDataUrlLru.get(key);
    setLruPhotoDataUrl(key, val);
    return val;
  }

  async function getCustomerPhoto(customerId) {
    const cid = String(customerId || '').trim();
    if (!cid) return null;
    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(cid)}/photo`, { cache: 'no-cache' });
        if (res.status === 404) {
          if (Object.prototype.hasOwnProperty.call(cachedPhotos, cid)) {
            delete cachedPhotos[cid];
            setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
          }
          delete cachedPhotoMetas[cid];
          invalidateCustomerLru(cid);
          return null;
        }
        if (res.ok) {
          const json = await res.json();
          const valid = decodeValidPhoto(json?.photoBase64);
          if (!valid) return null;
          const updatedAt = Number(json?.updatedAt) || 0;
          cachedPhotos[cid] = { photoBase64: valid.photoBase64, updatedAt };
          setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
          cachedPhotoMetas[cid] = updatedAt;
          setConnectionStatus(true, null);
          return { customerId: cid, bytes: valid.bytes, photoBase64: valid.photoBase64, updatedAt };
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    const localEntry = (cachedPhotos || {})[cid];
    if (!localEntry) return null;
    const valid = decodeValidPhoto(localEntry.photoBase64);
    if (!valid) return null;
    const updatedAt = Number(localEntry.updatedAt) || 0;
    return { customerId: cid, bytes: valid.bytes, photoBase64: valid.photoBase64, updatedAt };
  }

  async function getCustomerPhotoDataUrl(customerId, updatedAt = null) {
    const cid = String(customerId || '').trim();
    const ts = updatedAt !== null ? Number(updatedAt) || 0 : getCustomerPhotoUpdatedAt(cid);
    if (!cid || ts <= 0) return null;
    const cacheKey = `${cid}:${ts}`;
    const hit = peekCustomerPhotoDataUrl(cid, ts);
    if (hit) return hit;
    if (photoInFlight.has(cacheKey)) return photoInFlight.get(cacheKey);
    const p = (async () => {
      try {
        const res = await getCustomerPhoto(cid);
        if (!res || !res.bytes) return null;
        const url = `data:${mimeTypeForImageBytes(res.bytes)};base64,${res.photoBase64}`;
        const actualKey = `${cid}:${res.updatedAt || ts}`;
        setLruPhotoDataUrl(actualKey, url);
        if (actualKey !== cacheKey) setLruPhotoDataUrl(cacheKey, url);
        return url;
      } finally {
        photoInFlight.delete(cacheKey);
      }
    })();
    photoInFlight.set(cacheKey, p);
    return p;
  }

  async function setCustomerPhoto(customerId, bytesOrB64) {
    const cid = String(customerId || '').trim();
    const cust = cachedCustomers.find(c => String(c.id) === cid);
    if (!cust) throw new Error('Customer not found');
    const P = window.CashmemoPhoto;
    let photoBase64 = '';
    let bytes = null;
    if (bytesOrB64 instanceof Uint8Array) {
      if (!P || !P.hasValidImageBytesHeader(bytesOrB64)) {
        throw new Error('Invalid or oversized customer photo');
      }
      bytes = bytesOrB64;
      photoBase64 = P.encodeBase64(bytesOrB64);
    } else {
      const decoded = decodeValidPhoto(String(bytesOrB64 || ''));
      if (!decoded) throw new Error('Invalid or oversized customer photo');
      bytes = decoded.bytes;
      photoBase64 = decoded.photoBase64;
    }

    let updatedAt = Date.now();
    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(cid)}/photo`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoBase64 })
        });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try { errMsg = (await res.json()).error || errMsg; } catch (_) {}
          throw new Error(errMsg);
        }
        const json = await res.json();
        updatedAt = Number(json.updatedAt) || updatedAt;
        setConnectionStatus(true, null);
      } catch (e) {
        if (e.message && !e.message.startsWith('HTTP 5') && !e.message.includes('fetch') && !e.message.includes('Network')) {
          throw e;
        }
        setConnectionStatus(false, e.message);
      }
    }

    cachedPhotos[cid] = { photoBase64, updatedAt };
    setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
    cachedPhotoMetas[cid] = updatedAt;
    invalidateCustomerLru(cid);
    setLruPhotoDataUrl(`${cid}:${updatedAt}`, `data:${mimeTypeForImageBytes(bytes)};base64,${photoBase64}`);
    emitHook('onCustomerSaved', cid, updatedAt);
    return { success: true, updatedAt };
  }

  async function removeCustomerPhoto(customerId) {
    const cid = String(customerId || '').trim();
    const now = Date.now();
    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(cid)}/photo`, { method: 'DELETE' });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try { errMsg = (await res.json()).error || errMsg; } catch (_) {}
          throw new Error(errMsg);
        }
        setConnectionStatus(true, null);
      } catch (e) {
        if (e.message && !e.message.startsWith('HTTP 5') && !e.message.includes('fetch') && !e.message.includes('Network')) {
          throw e;
        }
        setConnectionStatus(false, e.message);
      }
    }

    if (Object.prototype.hasOwnProperty.call(cachedPhotos, cid)) {
      delete cachedPhotos[cid];
      setLocal(STORAGE_KEYS.CUSTOMER_PHOTOS, cachedPhotos);
    }
    delete cachedPhotoMetas[cid];
    invalidateCustomerLru(cid);
    emitHook('onCustomerSaved', cid, now);
    return { success: true };
  }

  // --- Rate Catalog ---
  function getAllRates() {
    return [...(cachedRates || [])].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }));
  }

  async function saveRate(rateData) {
    const now = Date.now();
    const isEdit = Boolean(rateData.id);
    const id = isEdit ? rateData.id : Domain.newId('pr');

    const entity = {
      id: id,
      name: String(rateData.name || '').trim(),
      category: String(rateData.category || '').trim(),
      retailPrice: Domain.round2(Number(rateData.retailPrice) || 0),
      wholesalePrice: Domain.round2(Number(rateData.wholesalePrice) || 0),
      updatedAt: Number(rateData.updatedAt) || now
    };

    const idx = cachedRates.findIndex(r => String(r.id) === String(id));
    if (idx !== -1) cachedRates[idx] = entity;
    else cachedRates.push(entity);
    setLocal(STORAGE_KEYS.RATES, cachedRates);

    if (isBackendOnline) {
      try {
        const res = await fetch('/api/rates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.rate) {
          const rIdx = cachedRates.findIndex(r => String(r.id) === String(json.rate.id));
          if (rIdx !== -1) cachedRates[rIdx] = json.rate;
          setLocal(STORAGE_KEYS.RATES, cachedRates);
          setConnectionStatus(true, null);
          emitHook('onPlantRateSaved', json.rate.id, now);
          return json.rate;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onPlantRateSaved', entity.id, now);
    return entity;
  }

  async function deleteRate(id) {
    const now = Date.now();
    cachedRates = cachedRates.filter(r => String(r.id) !== String(id));
    setLocal(STORAGE_KEYS.RATES, cachedRates);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/rates/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onPlantRateDeleted', id, now);
    return true;
  }

  function simulateImportRates(entries, policy = 'ADD_NEW_AND_UPDATE_EXISTING', baseList = cachedRates) {
    const cleanPolicy = String(policy || 'ADD_NEW_AND_UPDATE_EXISTING').toUpperCase();
    const valid = (entries || []).filter(e =>
      e && String(e.name || '').trim() && ((Number(e.retailPrice) || 0) > 0 || (Number(e.wholesalePrice) || 0) > 0)
    );
    const now = Date.now();

    if (cleanPolicy === 'REPLACE_ALL') {
      const next = valid.map((e, idx) => ({
        id: e.id || Domain.newId('pr'),
        name: String(e.name).trim(),
        category: String(e.category || '').trim(),
        retailPrice: Domain.round2(Math.max(0, Number(e.retailPrice) || 0)),
        wholesalePrice: Domain.round2(Math.max(0, Number(e.wholesalePrice) || 0)),
        updatedAt: now
      }));
      return { added: next.length, updated: 0, unchanged: 0, rates: next };
    }

    const result = (baseList || []).map(r => ({ ...r }));
    let added = 0;
    let updated = 0;
    let unchanged = 0;

    valid.forEach((e, idx) => {
      const cleanName = String(e.name).trim();
      const cleanCat = String(e.category || '').trim();
      const retail = Domain.round2(Math.max(0, Number(e.retailPrice) || 0));
      const wholesale = Domain.round2(Math.max(0, Number(e.wholesalePrice) || 0));

      const matchIdx = result.findIndex(cur => Domain.PlantNameMatcher.matches(cur.name, cleanName));
      if (matchIdx !== -1) {
        if (cleanPolicy === 'ADD_NEW_ONLY') {
          unchanged++;
          return;
        }
        const cur = result[matchIdx];
        const nextCat = cleanCat || cur.category || '';
        const same = cur.name === cleanName &&
          (cur.category || '') === nextCat &&
          Math.abs((Number(cur.retailPrice) || 0) - retail) <= 0.009 &&
          Math.abs((Number(cur.wholesalePrice) || 0) - wholesale) <= 0.009;
        if (same) {
          unchanged++;
          return;
        }
        result[matchIdx] = {
          ...cur,
          name: cleanName,
          category: nextCat,
          retailPrice: retail,
          wholesalePrice: wholesale,
          updatedAt: now
        };
        updated++;
      } else {
        result.push({
          id: e.id || Domain.newId('pr'),
          name: cleanName,
          category: cleanCat,
          retailPrice: retail,
          wholesalePrice: wholesale,
          updatedAt: now
        });
        added++;
      }
    });

    return { added, updated, unchanged, rates: result };
  }

  async function importPlantRates(entries, policy = 'ADD_NEW_AND_UPDATE_EXISTING') {
    const cleanPolicy = String(policy || 'ADD_NEW_AND_UPDATE_EXISTING').toUpperCase();
    const beforeIds = new Set(cachedRates.map(r => String(r.id)));
    const now = Date.now();
    if (isBackendOnline) {
      try {
        const res = await fetch('/api/rates/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rates: entries, policy: cleanPolicy })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        cachedRates = Array.isArray(json.rates) ? json.rates : cachedRates;
        setLocal(STORAGE_KEYS.RATES, cachedRates);
        setConnectionStatus(true, null);
        const afterIds = new Set(cachedRates.map(r => String(r.id)));
        beforeIds.forEach(id => { if (!afterIds.has(id)) emitHook('onPlantRateDeleted', id, now); });
        cachedRates.forEach(r => emitHook('onPlantRateSaved', r.id, Number(r.updatedAt) || now));
        return json;
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }

    const sim = simulateImportRates(entries, cleanPolicy, cachedRates);
    cachedRates = sim.rates;
    setLocal(STORAGE_KEYS.RATES, cachedRates);
    const afterIds = new Set(cachedRates.map(r => String(r.id)));
    beforeIds.forEach(id => { if (!afterIds.has(id)) emitHook('onPlantRateDeleted', id, now); });
    cachedRates.forEach(r => emitHook('onPlantRateSaved', r.id, Number(r.updatedAt) || now));
    return { success: true, ...sim };
  }

  // --- Notes & To-Do ---
  function getAllNotes() {
    return [...(cachedNotes || [])].sort((a, b) => {
      if (Boolean(a.isPinned) !== Boolean(b.isPinned)) return a.isPinned ? -1 : 1;
      return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
    });
  }

  async function saveNote(noteData) {
    const now = Date.now();
    const id = noteData.id || Domain.newId('note');
    const prev = cachedNotes.find(n => String(n.id) === String(id));
    const entity = {
      id,
      title: String(noteData.title || '').trim(),
      body: String(noteData.body || '').replace(/\s+$/, ''),
      customerId: String(noteData.customerId || '').trim(),
      customerName: String(noteData.customerName || '').trim(),
      isPinned: Boolean(noteData.isPinned),
      createdAt: Number(noteData.createdAt) || Number(prev?.createdAt) || now,
      updatedAt: now
    };
    const idx = cachedNotes.findIndex(n => String(n.id) === String(id));
    if (idx !== -1) cachedNotes[idx] = entity;
    else cachedNotes.unshift(entity);
    setLocal(STORAGE_KEYS.NOTES, cachedNotes);

    if (isBackendOnline) {
      try {
        const res = await fetch('/api/notes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.note) {
          const nIdx = cachedNotes.findIndex(n => String(n.id) === String(json.note.id));
          if (nIdx !== -1) cachedNotes[nIdx] = json.note;
          setLocal(STORAGE_KEYS.NOTES, cachedNotes);
          setConnectionStatus(true, null);
          emitHook('onNoteSaved', json.note.id, now);
          return json.note;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onNoteSaved', entity.id, now);
    return entity;
  }

  async function togglePinNote(noteId) {
    const existing = cachedNotes.find(n => String(n.id) === String(noteId));
    if (!existing) return null;
    return saveNote({ ...existing, isPinned: !existing.isPinned });
  }

  async function deleteNote(id) {
    const now = Date.now();
    cachedNotes = cachedNotes.filter(n => String(n.id) !== String(id));
    setLocal(STORAGE_KEYS.NOTES, cachedNotes);
    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onNoteDeleted', id, now);
    return true;
  }

  function getAllTodos() {
    return [...(cachedTodos || [])];
  }

  async function saveTodo(todoData) {
    const now = Date.now();
    const id = todoData.id || Domain.newId('todo');
    const prev = cachedTodos.find(t => String(t.id) === String(id));
    const isDone = Boolean(todoData.isDone);
    const entity = {
      id,
      title: String(todoData.title || '').trim(),
      dueDate: String(todoData.dueDate || '').trim(),
      priority: Domain.parseTodoPriority(todoData.priority),
      customerId: String(todoData.customerId || '').trim(),
      customerName: String(todoData.customerName || '').trim(),
      isDone,
      doneAt: isDone ? (Number(todoData.doneAt) || Number(prev?.doneAt) || now) : 0,
      createdAt: Number(todoData.createdAt) || Number(prev?.createdAt) || now,
      updatedAt: now
    };
    const idx = cachedTodos.findIndex(t => String(t.id) === String(id));
    if (idx !== -1) cachedTodos[idx] = entity;
    else cachedTodos.unshift(entity);
    setLocal(STORAGE_KEYS.TODOS, cachedTodos);

    if (isBackendOnline) {
      try {
        const res = await fetch('/api/todos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entity)
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.todo) {
          const tIdx = cachedTodos.findIndex(t => String(t.id) === String(json.todo.id));
          if (tIdx !== -1) cachedTodos[tIdx] = json.todo;
          setLocal(STORAGE_KEYS.TODOS, cachedTodos);
          setConnectionStatus(true, null);
          emitHook('onTodoSaved', json.todo.id, now);
          return json.todo;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onTodoSaved', entity.id, now);
    return entity;
  }

  async function toggleTodoDone(todoId) {
    const existing = cachedTodos.find(t => String(t.id) === String(todoId));
    if (!existing) return null;
    const nextDone = !existing.isDone;
    return saveTodo({
      ...existing,
      isDone: nextDone,
      doneAt: nextDone ? Date.now() : 0
    });
  }

  async function deleteTodo(id) {
    const now = Date.now();
    cachedTodos = cachedTodos.filter(t => String(t.id) !== String(id));
    setLocal(STORAGE_KEYS.TODOS, cachedTodos);
    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/todos/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    emitHook('onTodoDeleted', id, now);
    return true;
  }

  // --- Backup & Restore (v7) ---
  function exportFullBackup() {
    const customersWithPhotos = getAllCustomers().map(c => {
      const row = stripPhotoField(c);
      const entry = (cachedPhotos || {})[String(row.id)];
      const valid = entry ? decodeValidPhoto(entry.photoBase64) : null;
      if (valid) row.photoBase64 = valid.photoBase64;
      return row;
    });
    return JSON.stringify({
      version: 7,
      appName: 'Cashmemo_Web',
      exportDate: new Date().toISOString(),
      settings: getBusinessProfile(),
      bills: getAllMemos({ raw: true }),
      customers: customersWithPhotos,
      rates: getAllRates(),
      payments: getAllPayments(),
      notes: getAllNotes(),
      todos: getAllTodos()
    }, null, 2);
  }

  function validateBackupJson(jsonString) {
    const raw = String(jsonString == null ? '' : jsonString);
    if (!raw.trim()) {
      throw new Error('Backup file is empty');
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch (_e) {
      throw new Error('Invalid backup JSON format');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid backup JSON: expected a JSON object');
    }
    const knownSections = ['settings', 'bills', 'customers', 'rates', 'payments', 'notes', 'todos'];
    if (!knownSections.some(k => Object.prototype.hasOwnProperty.call(data, k))) {
      throw new Error('Unrecognized backup file: missing data sections');
    }
    for (const arrKey of ['bills', 'memos', 'customers', 'rates', 'payments', 'notes', 'todos']) {
      if (data[arrKey] !== undefined && data[arrKey] !== null && !Array.isArray(data[arrKey])) {
        throw new Error(`Invalid backup field '${arrKey}': expected list`);
      }
    }
    const incomingSettings = data.settings || data.businessProfile;
    if (incomingSettings !== undefined && incomingSettings !== null && (typeof incomingSettings !== 'object' || Array.isArray(incomingSettings))) {
      throw new Error("Invalid backup field 'settings': expected object");
    }

    const cleanDictList = (arr, label) => {
      if (!Array.isArray(arr)) return null;
      const out = [];
      for (let idx = 0; idx < arr.length; idx++) {
        const el = arr[idx];
        if (el === null || el === undefined) continue;
        if (typeof el !== 'object' || Array.isArray(el)) {
          throw new Error(`Invalid backup entry in '${label}' at index ${idx}: expected object`);
        }
        out.push(el);
      }
      return out;
    };

    const checkFinite = (val, label) => {
      if (val === null || val === undefined || typeof val === 'boolean') return 0;
      const n = Number(val);
      if (!Number.isFinite(n)) {
        throw new Error(`Non-finite number in '${label}'`);
      }
      return n;
    };

    const rawBills = Array.isArray(data.bills) ? data.bills : (Array.isArray(data.memos) ? data.memos : null);
    const billsList = cleanDictList(rawBills, 'bills');
    const incomingBills = billsList ? billsList.map((b) => {
      for (const nf of ['subtotal', 'discount', 'taxPercentage', 'taxAmount', 'previousDues', 'grandTotal', 'paidAmount', 'balanceDue']) {
        if (b[nf] !== undefined && b[nf] !== null) checkFinite(b[nf], `bills.${nf}`);
      }
      const items = Array.isArray(b.items)
        ? b.items.filter(it => it !== null && it !== undefined).map((it, idx) => {
          if (typeof it !== 'object' || Array.isArray(it)) {
            throw new Error(`Invalid item in bills.items at index ${idx}`);
          }
          for (const inf of ['quantity', 'qty', 'rate', 'amount']) {
            if (it[inf] !== undefined && it[inf] !== null) checkFinite(it[inf], `bills.items.${inf}`);
          }
          return { ...it, id: String(it.id || '').trim() || Domain.newItemId(idx) };
        })
        : [];
      const cleanId = String(b.id || '').trim() || Domain.newId('memo');
      return Domain.stripDerivedBillFields({ ...b, id: cleanId, items });
    }) : [];

    const custList = cleanDictList(data.customers, 'customers');
    const extractedPhotos = {};
    const incomingCustomers = custList ? custList.map((c) => {
      for (const nf of ['outstandingBalance', 'totalPurchased', 'totalPaid']) {
        if (c[nf] !== undefined && c[nf] !== null) checkFinite(c[nf], `customers.${nf}`);
      }
      const cid = String(c.id || '').trim() || Domain.newId('cust');
      const valid = decodeValidPhoto(c.photoBase64);
      if (valid) extractedPhotos[cid] = valid.photoBase64;
      return { ...stripPhotoField(c), id: cid };
    }) : [];

    const rateList = cleanDictList(data.rates, 'rates');
    const incomingRates = rateList ? rateList.map((r) => {
      for (const nf of ['retailPrice', 'wholesalePrice']) {
        if (r[nf] !== undefined && r[nf] !== null) checkFinite(r[nf], `rates.${nf}`);
      }
      return { ...r, id: String(r.id || '').trim() || Domain.newId('pr') };
    }) : [];

    const payList = cleanDictList(data.payments, 'payments');
    const incomingPayments = payList ? payList.map((p) => {
      if (p.amount !== undefined && p.amount !== null) checkFinite(p.amount, 'payments.amount');
      const payId = String(p.id || '').trim() || Domain.newId('pay');
      const allocs = Array.isArray(p.allocations)
        ? p.allocations.filter(a => a !== null && a !== undefined).map((a, idx) => {
          if (typeof a !== 'object' || Array.isArray(a)) {
            throw new Error(`Invalid allocation in payments.allocations at index ${idx}`);
          }
          if (a.amount !== undefined && a.amount !== null) checkFinite(a.amount, 'payments.allocations.amount');
          return { ...a, paymentId: payId, id: String(a.id || '').trim() || Domain.newAllocId() };
        })
        : [];
      return { ...p, id: payId, allocations: allocs };
    }) : [];

    const noteList = cleanDictList(data.notes, 'notes');
    const incomingNotes = noteList ? noteList.map((n) => ({
      ...n,
      id: String(n.id || '').trim() || Domain.newId('note')
    })) : [];

    const todoList = cleanDictList(data.todos, 'todos');
    const incomingTodos = todoList ? todoList.map((t) => ({
      ...t,
      id: String(t.id || '').trim() || Domain.newId('todo')
    })) : [];

      return {
        incomingSettings: incomingSettings || null,
        incomingBills,
        incomingCustomers,
        incomingPhotos: extractedPhotos,
        incomingRates,
        incomingPayments,
        incomingNotes,
        incomingTodos
      };
    }

    function memoNumberDigits(memoNo) {
      const digits = String(memoNo || '').replace(/\D/g, '');
      return digits ? (parseInt(digits, 10) || 0) : 0;
    }

    async function importFullBackup(jsonString, mode = 'merge') {
      let parsed;
      try {
        parsed = validateBackupJson(jsonString);
      } catch (err) {
        return { success: false, error: err.message };
      }

      const {
        incomingSettings,
        incomingBills,
        incomingCustomers,
        incomingPhotos,
        incomingRates,
        incomingPayments,
        incomingNotes,
        incomingTodos
      } = parsed;

    try {
      if (isBackendOnline) {
        const endpoint = mode === 'replace' ? '/api/backup?mode=replace' : '/api/backup';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: jsonString
        });
        if (!res.ok) {
          let errMsg = `HTTP ${res.status}`;
          try { errMsg = (await res.json()).error || errMsg; } catch (_) {}
          throw new Error(errMsg);
        }
        await initDatabase();
        return {
          success: true,
          mode,
          memosCount: incomingBills.length,
          customersCount: incomingCustomers.length,
          ratesCount: incomingRates.length,
          paymentsCount: incomingPayments.length,
          notesCount: incomingNotes.length,
          todosCount: incomingTodos.length
        };
      }

      // All-or-nothing localStorage restore with full snapshot rollback on failure
      const storage = typeof localStorage !== 'undefined' ? localStorage : null;
      const snapKeys = Object.values(STORAGE_KEYS);
      const prevStorage = new Map();
      if (storage) {
        for (const k of snapKeys) prevStorage.set(k, storage.getItem(k));
      }
      const prevCaches = {
        settings: cachedSettings ? { ...cachedSettings } : null,
        bills: [...(cachedBills || [])],
        customers: [...(cachedCustomers || [])],
        rates: [...(cachedRates || [])],
        payments: [...(cachedPayments || [])],
        notes: [...(cachedNotes || [])],
        todos: [...(cachedTodos || [])],
        photos: { ...(cachedPhotos || {}) },
        photoMetas: { ...(cachedPhotoMetas || {}) }
      };

      try {
        const currentSettings = getBusinessProfile();
        const geminiSecret = currentSettings.geminiApiKey;
        let nextBills;
        let nextCustomers;
        let nextRates;
        let nextPayments;
        let nextNotes;
        let nextTodos;

        if (mode === 'replace') {
          nextBills = incomingBills.map(b => Domain.stripDerivedBillFields(b));
          nextCustomers = incomingCustomers.map(c => ({ ...c }));
          nextRates = incomingRates.map(r => ({ ...r }));
          nextPayments = incomingPayments.map(p => ({ ...p }));
          nextNotes = incomingNotes.map(n => ({ ...n }));
          nextTodos = incomingTodos.map(t => ({ ...t }));
        } else {
          const mergeById = (existing, incoming, tsKey, mapFn = x => x) => {
            const map = new Map((existing || []).map(x => [String(x.id), x]));
            for (const item of incoming) {
              if (!item || !item.id) continue;
              const prev = map.get(String(item.id));
              if (!prev || (Number(item[tsKey]) || 0) >= (Number(prev[tsKey]) || 0)) {
                map.set(String(item.id), mapFn(item));
              }
            }
            return Array.from(map.values());
          };
          nextBills = mergeById(cachedBills, incomingBills, 'updatedAt', b => Domain.stripDerivedBillFields(b));
          nextCustomers = mergeById(cachedCustomers, incomingCustomers, 'lastTransactionAt');
          nextRates = mergeById(cachedRates, incomingRates, 'updatedAt');
          nextPayments = mergeById(cachedPayments, incomingPayments, 'createdAt');
          nextNotes = mergeById(cachedNotes, incomingNotes, 'updatedAt');
          nextTodos = mergeById(cachedTodos, incomingTodos, 'updatedAt');
        }

        const mergedSettings = normalizeSettingsLocal({
          ...currentSettings,
          ...(incomingSettings || {})
        });
        if (geminiSecret !== undefined) mergedSettings.geminiApiKey = geminiSecret;

        let maxCashImported = 0;
        let maxOrderImported = 0;
        const counterSource = mode === 'replace' ? nextBills : incomingBills;
        for (const b of counterSource) {
          const num = memoNumberDigits(b.memoNumber);
          if (Domain.parseMemoType(b.memoType) === 'ORDER') {
            if (num > maxOrderImported) maxOrderImported = num;
          } else if (num > maxCashImported) {
            maxCashImported = num;
          }
        }
        mergedSettings.nextMemoNumber = Math.max(
          Number(currentSettings.nextMemoNumber) || 1001,
          Number(mergedSettings.nextMemoNumber) || 1001,
          maxCashImported > 0 ? maxCashImported + 1 : 0
        );
        mergedSettings.nextOrderNumber = Math.max(
          Number(currentSettings.nextOrderNumber) || 101,
          Number(mergedSettings.nextOrderNumber) || 101,
          maxOrderImported > 0 ? maxOrderImported + 1 : 0
        );

        const now = Date.now();
        for (const c of nextCustomers) {
          Domain.reconcileMatchedCustomer(c, nextBills, c.name, c.phoneNumber, c.address, now, nextPayments);
        }

        const nextPhotos = sanitizeLocalPhotosMap(cachedPhotos);
        for (const [cid, photoB64] of Object.entries(incomingPhotos || {})) {
          nextPhotos[cid] = { photoBase64: photoB64, updatedAt: now };
        }
        if (mode === 'replace') {
          const validIds = new Set(nextCustomers.map(c => String(c.id)));
          for (const cid of Object.keys(nextPhotos)) {
            if (!validIds.has(cid)) delete nextPhotos[cid];
          }
        }
        photoDataUrlLru.clear();

        cachedSettings = mergedSettings;
        cachedBills = nextBills;
        cachedCustomers = nextCustomers;
        cachedRates = nextRates;
        cachedPayments = nextPayments;
        cachedNotes = nextNotes;
        cachedTodos = nextTodos;
        cachedPhotos = nextPhotos;
        rebuildPhotoMetasFromLocal();
        repairInconsistentLocal({ logOnce: false });

        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
        persistAllLocal();
      } catch (innerErr) {
        cachedSettings = prevCaches.settings;
        cachedBills = prevCaches.bills;
        cachedCustomers = prevCaches.customers;
        cachedRates = prevCaches.rates;
        cachedPayments = prevCaches.payments;
        cachedNotes = prevCaches.notes;
        cachedTodos = prevCaches.todos;
        cachedPhotos = prevCaches.photos;
        cachedPhotoMetas = prevCaches.photoMetas;
        if (storage) {
          for (const [k, v] of prevStorage.entries()) {
            try {
              if (v === null) storage.removeItem(k);
              else storage.setItem(k, v);
            } catch (_restoreErr) {}
          }
        }
        throw innerErr;
      }

      return {
        success: true,
        mode,
        memosCount: incomingBills.length,
        customersCount: incomingCustomers.length,
        ratesCount: incomingRates.length,
        paymentsCount: incomingPayments.length,
        notesCount: incomingNotes.length,
        todosCount: incomingTodos.length
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  // --- Silent remote apply helpers (no sync hooks emitted -> zero echo) ---
  async function mirrorRemotePatchToServer({ settings, bills, customers, rates, payments, notes, todos, deletedBillIds, deletedCustomerIds, deletedRateIds, deletedPaymentIds, deletedNoteIds, deletedTodoIds, customerPhotos, deletedCustomerPhotoIds } = {}) {
    if (!isBackendOnline) return;
    try {
      for (const id of (deletedBillIds || [])) {
        await fetch(`/api/bills/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      for (const id of (deletedCustomerIds || [])) {
        await fetch(`/api/customers/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      for (const id of (deletedRateIds || [])) {
        await fetch(`/api/rates/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      for (const id of (deletedPaymentIds || [])) {
        await fetch(`/api/payments/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      for (const id of (deletedNoteIds || [])) {
        await fetch(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      for (const id of (deletedTodoIds || [])) {
        await fetch(`/api/todos/${encodeURIComponent(id)}`, { method: 'DELETE' });
      }
      for (const id of (deletedCustomerPhotoIds || [])) {
        await fetch(`/api/customers/${encodeURIComponent(id)}/photo`, { method: 'DELETE' });
      }
      const hasUpserts = Boolean(
        settings ||
        (bills && bills.length) ||
        (customers && customers.length) ||
        (rates && rates.length) ||
        (payments && payments.length) ||
        (notes && notes.length) ||
        (todos && todos.length)
      );
      if (hasUpserts) {
        const mergePayload = { version: 7 };
        if (settings) mergePayload.settings = settings;
        if (bills && bills.length) mergePayload.bills = bills;
        if (customers && customers.length) mergePayload.customers = customers.map(stripPhotoField);
        if (rates && rates.length) mergePayload.rates = rates;
        if (payments && payments.length) mergePayload.payments = payments;
        if (notes && notes.length) mergePayload.notes = notes;
        if (todos && todos.length) mergePayload.todos = todos;
        await fetch('/api/backup?mode=merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(mergePayload)
        });
      } else if (
        (deletedBillIds && deletedBillIds.length) ||
        (deletedCustomerIds && deletedCustomerIds.length) ||
        (deletedPaymentIds && deletedPaymentIds.length)
      ) {
        await fetch('/api/customers/recalculate', { method: 'POST' });
      }
      for (const p of (customerPhotos || [])) {
        if (p && p.customerId && p.photoBase64) {
          await fetch(`/api/customers/${encodeURIComponent(p.customerId)}/photo`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ photoBase64: p.photoBase64 })
          });
        }
      }
    } catch (_e) {}
  }

  function markBillSyncedState(billId, newNumberStr = null, isSynced = true) {
    const idx = cachedBills.findIndex(b => String(b.id) === String(billId));
    if (idx === -1) return null;
    const prev = cachedBills[idx];
    const next = {
      ...prev,
      memoNumber: newNumberStr != null ? String(newNumberStr) : prev.memoNumber,
      isSynced: Boolean(isSynced)
    };
    cachedBills[idx] = next;
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);
    if (newNumberStr != null && String(prev.memoNumber) !== String(newNumberStr)) {
      incrementNextNumber(next.memoType, newNumberStr);
      if (isBackendOnline) {
        fetch('/api/bills', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next)
        }).catch(() => {});
      }
    }
    return next;
  }

  function applyRemoteStatePatch({ settings, bills, customers, rates, payments, notes, todos, deletedBillIds, deletedCustomerIds, deletedRateIds, deletedPaymentIds, deletedNoteIds, deletedTodoIds, customerPhotos, deletedCustomerPhotoIds } = {}) {
    if (settings) {
      const current = getBusinessProfile();
      cachedSettings = normalizeSettingsLocal({
        ...current,
        ...settings,
        nextMemoNumber: Math.max(current.nextMemoNumber || 1001, Number(settings.nextMemoNumber) || 1001),
        nextOrderNumber: Math.max(current.nextOrderNumber || 101, Number(settings.nextOrderNumber) || 101)
      });
      setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
    }
    const upsertMap = (list, incoming, deletedSet, normalizeFn = x => x) => {
      const map = new Map((list || []).map(x => [String(x.id), x]));
      if (deletedSet) {
        for (const id of deletedSet) map.delete(String(id));
      }
      for (const item of (incoming || [])) {
        if (item && item.id) map.set(String(item.id), normalizeFn(item));
      }
      return Array.from(map.values());
    };
    if (bills || deletedBillIds) cachedBills = upsertMap(cachedBills, bills, deletedBillIds, b => ({ ...Domain.stripDerivedBillFields(b), isSynced: true }));
    if (customers || deletedCustomerIds) cachedCustomers = upsertMap(cachedCustomers, customers, deletedCustomerIds, stripPhotoField);
    if (rates || deletedRateIds) cachedRates = upsertMap(cachedRates, rates, deletedRateIds);
    if (payments || deletedPaymentIds) cachedPayments = upsertMap(cachedPayments, payments, deletedPaymentIds);
    if (notes || deletedNoteIds) cachedNotes = upsertMap(cachedNotes, notes, deletedNoteIds);
    if (todos || deletedTodoIds) cachedTodos = upsertMap(cachedTodos, todos, deletedTodoIds);

    const delPhotos = new Set([...(deletedCustomerIds || []), ...(deletedCustomerPhotoIds || [])].map(String));
    for (const id of delPhotos) {
      delete cachedPhotos[id];
      delete cachedPhotoMetas[id];
      invalidateCustomerLru(id);
    }
    for (const p of (customerPhotos || [])) {
      if (!p || !p.customerId) continue;
      const cid = String(p.customerId);
      const valid = decodeValidPhoto(p.photoBase64);
      if (valid) {
        const ts = Number(p.updatedAt) || Date.now();
        cachedPhotos[cid] = { photoBase64: valid.photoBase64, updatedAt: ts };
        cachedPhotoMetas[cid] = ts;
        invalidateCustomerLru(cid);
      }
    }

    const now = Date.now();
    for (const c of cachedCustomers) {
      Domain.reconcileMatchedCustomer(c, cachedBills, c.name, c.phoneNumber, c.address, now, cachedPayments);
    }
    persistAllLocal();
    mirrorRemotePatchToServer({ settings, bills, customers, rates, payments, notes, todos, deletedBillIds, deletedCustomerIds, deletedRateIds, deletedPaymentIds, deletedNoteIds, deletedTodoIds, customerPhotos, deletedCustomerPhotoIds });
  }

  window.CashmemoDB = {
    initDatabase,
    onConnectionStatusChange,
    getConnectionStatus,
    getGeminiApiKey,
    setGeminiApiKey,
    registerSyncHooks,
    getBusinessProfile,
    saveBusinessProfile,
    getLaterPaidMap,
    getAllMemos,
    getAllCashMemos,
    getAllOrders,
    getMemoById,
    saveMemo,
    updateOrderStatus,
    deleteMemo,
    searchMemos,
    getAllCustomers,
    getAllPayments,
    getPaymentsForCustomer,
    addRegularCustomer,
    saveCustomer,
    receivePayment,
    recordCustomerPayment,
    deletePayment,
    recalculateCustomerFromBills,
    recalculateAllCustomers,
    deleteCustomer,
    getCustomerPhotoMetas,
    getCustomerPhotoUpdatedAt,
    exportLocalPhotosMap,
    peekCustomerPhotoDataUrl,
    getCustomerPhotoDataUrl,
    getCustomerPhoto,
    setCustomerPhoto,
    removeCustomerPhoto,
    getAllRates,
    saveRate,
    deleteRate,
    simulateImportRates,
    importPlantRates,
    getAllNotes,
    saveNote,
    togglePinNote,
    deleteNote,
    getAllTodos,
    saveTodo,
    toggleTodoDone,
    deleteTodo,
    exportFullBackup,
    validateBackupJson,
    importFullBackup,
    applyRemoteStatePatch,
    markBillSyncedState
  };

})(window);
