/**
 * CashmemoDB - Persistent Server-Side & Local Storage Hybrid Layer
 * Mirrors Android CashmemoRepository behavior and stays 100% compatible with app.py.
 */

(function (window) {
  'use strict';

  const Domain = window.CashmemoDomain;

  let cachedSettings = null;
  let cachedBills = [];
  let cachedCustomers = [];
  let cachedRates = [];
  let isBackendOnline = false;
  let lastBackendError = null;
  let onStatusChangeCallback = null;

  const STORAGE_KEYS = {
    BUSINESS_PROFILE: 'cashmemo_business_profile_v2',
    MEMOS: 'cashmemo_memos_v2',
    CUSTOMERS: 'cashmemo_customers_v2',
    RATES: 'cashmemo_rates_v2',
    GEMINI_API_KEY: 'cashmemo_gemini_api_key_local'
  };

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

  function normalizeSettingsLocal(raw) {
    const defaults = window.SampleData.DEFAULT_BUSINESS_PROFILE;
    const merged = { ...defaults, ...(raw || {}) };
    delete merged.geminiApiKey; // Never store API key in server/backup settings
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

  async function initDatabase() {
    try {
      const res = await fetch('/api/settings', { cache: 'no-cache' });
      if (res.ok) {
        const rawSettings = await res.json();
        cachedSettings = normalizeSettingsLocal(rawSettings);
        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);

        const [billsRes, custRes, ratesRes] = await Promise.all([
          fetch('/api/bills', { cache: 'no-cache' }),
          fetch('/api/customers', { cache: 'no-cache' }),
          fetch('/api/rates', { cache: 'no-cache' })
        ]);
        if (billsRes.ok) {
          cachedBills = (await billsRes.json()).map(b => ({ ...b, isSynced: true }));
          setLocal(STORAGE_KEYS.MEMOS, cachedBills);
        }
        if (custRes.ok) {
          cachedCustomers = await custRes.json();
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        if (ratesRes.ok) {
          cachedRates = await ratesRes.json();
          setLocal(STORAGE_KEYS.RATES, cachedRates);
        }

        setConnectionStatus(true, null);
        return { isBackendOnline: true };
      }
    } catch (e) {
      setConnectionStatus(false, e.message);
    }

    cachedSettings = normalizeSettingsLocal(getLocal(STORAGE_KEYS.BUSINESS_PROFILE, window.SampleData.DEFAULT_BUSINESS_PROFILE));
    cachedBills = getLocal(STORAGE_KEYS.MEMOS, []);
    cachedCustomers = getLocal(STORAGE_KEYS.CUSTOMERS, []);
    cachedRates = getLocal(STORAGE_KEYS.RATES, []);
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

  async function saveBusinessProfile(profile) {
    const current = getBusinessProfile();
    const merged = normalizeSettingsLocal({ ...current, ...profile });
    cachedSettings = merged;
    setLocal(STORAGE_KEYS.BUSINESS_PROFILE, merged);

    if (isBackendOnline) {
      try {
        const res = await fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(merged)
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
    return cachedSettings;
  }

  function incrementNextMemoNumber(usedNum) {
    const profile = getBusinessProfile();
    const digits = String(usedNum || '').replace(/\D/g, '');
    const numericUsed = digits ? parseInt(digits, 10) : NaN;
    if (!isNaN(numericUsed) && numericUsed >= (profile.nextMemoNumber || 1001)) {
      profile.nextMemoNumber = numericUsed + 1;
      cachedSettings = normalizeSettingsLocal(profile);
      setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
    }
  }

  // --- Bills (Cash Memos) ---
  function getAllMemos() {
    if (!cachedBills) cachedBills = [];
    return [...cachedBills].sort((a, b) => (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0));
  }

  function getMemoById(id) {
    return (cachedBills || []).find(m => String(m.id) === String(id)) || null;
  }

  async function saveMemo(memoData) {
    const profile = getBusinessProfile();
    const now = Date.now();
    const existingIdx = memoData.id
      ? cachedBills.findIndex(m => String(m.id) === String(memoData.id))
      : -1;
    const previousVersion = existingIdx !== -1 ? cachedBills[existingIdx] : null;
    const id = memoData.id || ('memo_' + now + '_' + Math.random().toString(36).substring(2, 7));

    const balDue = Domain.round2(Number(memoData.balanceDue) || 0);
    const memoEntity = {
      id: id,
      memoNumber: String(memoData.memoNumber || profile.nextMemoNumber || 1001).trim(),
      date: memoData.date || '',
      dueDate: memoData.dueDate || '',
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
      previousDues: Domain.round2(Number(memoData.previousDues) || 0),
      grandTotal: Domain.round2(Number(memoData.grandTotal) || 0),
      paidAmount: Domain.round2(Number(memoData.paidAmount) || 0),
      balanceDue: balDue,
      paymentMethod: memoData.paymentMethod || 'Cash',
      paymentStatusNote: balDue > 0.009
        ? (String(memoData.paymentStatusNote || '').trim() || 'Carry Forward')
        : 'Fully Paid',
      notes: memoData.notes || '',
      rawOcrText: memoData.rawOcrText || '',
      isWholesale: Boolean(memoData.isWholesale),
      memoType: memoData.memoType || 'CASH',
      orderStatus: memoData.orderStatus || '',
      linkedMemoId: memoData.linkedMemoId || '',
      createdAt: Number(memoData.createdAt) || (previousVersion ? Number(previousVersion.createdAt) : 0) || now,
      updatedAt: Number(memoData.updatedAt) || now,
      isSynced: false
    };

    if (existingIdx !== -1) {
      cachedBills[existingIdx] = memoEntity;
    } else {
      cachedBills.unshift(memoEntity);
    }
    incrementNextMemoNumber(memoEntity.memoNumber);
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);

    // Offline-first local customer reconcile (NEVER creates a customer)
    if (!isBackendOnline) {
      Domain.reconcileCustomerFromMemos(
        cachedCustomers, cachedBills,
        memoEntity.customerName, memoEntity.customerMobile, memoEntity.customerAddress, now
      );
      if (previousVersion && !Domain.CustomerMatcher.matches(
        previousVersion.customerName, previousVersion.customerMobile,
        memoEntity.customerName, memoEntity.customerMobile
      )) {
        Domain.reconcileCustomerFromMemos(
          cachedCustomers, cachedBills,
          previousVersion.customerName, previousVersion.customerMobile, previousVersion.customerAddress, now
        );
      }
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      return memoEntity;
    }

    try {
      const res = await fetch('/api/bills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(memoEntity)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const saved = { ...(json.bill || memoEntity), isSynced: true };
      const idx = cachedBills.findIndex(m => String(m.id) === String(saved.id));
      if (idx !== -1) cachedBills[idx] = saved;
      setLocal(STORAGE_KEYS.MEMOS, cachedBills);

      const [custRes, settRes] = await Promise.all([
        fetch('/api/customers', { cache: 'no-cache' }),
        fetch('/api/settings', { cache: 'no-cache' })
      ]);
      if (custRes.ok) {
        cachedCustomers = await custRes.json();
        setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      }
      if (settRes.ok) {
        cachedSettings = normalizeSettingsLocal(await settRes.json());
        setLocal(STORAGE_KEYS.BUSINESS_PROFILE, cachedSettings);
      }
      setConnectionStatus(true, null);
      return saved;
    } catch (e) {
      // Fallback to local reconcile if request failed
      Domain.reconcileCustomerFromMemos(
        cachedCustomers, cachedBills,
        memoEntity.customerName, memoEntity.customerMobile, memoEntity.customerAddress, now
      );
      if (previousVersion && !Domain.CustomerMatcher.matches(
        previousVersion.customerName, previousVersion.customerMobile,
        memoEntity.customerName, memoEntity.customerMobile
      )) {
        Domain.reconcileCustomerFromMemos(
          cachedCustomers, cachedBills,
          previousVersion.customerName, previousVersion.customerMobile, previousVersion.customerAddress, now
        );
      }
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      setConnectionStatus(false, e.message);
      return memoEntity;
    }
  }

  async function deleteMemo(id) {
    const existing = cachedBills.find(m => String(m.id) === String(id));
    cachedBills = cachedBills.filter(m => String(m.id) !== String(id));
    setLocal(STORAGE_KEYS.MEMOS, cachedBills);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/bills/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
        const custRes = await fetch('/api/customers', { cache: 'no-cache' });
        if (custRes.ok) {
          cachedCustomers = await custRes.json();
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
        }
        setConnectionStatus(true, null);
        return true;
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }

    if (existing) {
      Domain.reconcileCustomerFromMemos(
        cachedCustomers, cachedBills,
        existing.customerName, existing.customerMobile, existing.customerAddress
      );
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    }
    return true;
  }

  function searchMemos(query = '', filter = 'ALL', selectedDate = '') {
    const memos = getAllMemos();
    const q = query.trim().toLowerCase();
    const d = selectedDate.trim();

    return memos.filter(m => {
      if (filter === 'PENDING_DUE' && (Number(m.balanceDue) || 0) <= 0.009) return false;
      if (filter === 'PAID' && (Number(m.balanceDue) || 0) > 0.009) return false;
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
        itemsMatch
      );
    });
  }

  // --- Customers & Balance History ---
  function getAllCustomers() {
    return [...(cachedCustomers || [])].sort((a, b) => (Number(b.lastTransactionAt) || 0) - (Number(a.lastTransactionAt) || 0));
  }

  async function addRegularCustomer(name, phone, address) {
    const cleanName = String(name || '').trim();
    const cleanPhone = String(phone || '').trim();
    const cleanAddress = String(address || '').trim();
    const existing = Domain.CustomerMatcher.findMatch(cachedCustomers, cleanName, cleanPhone);
    if (existing) return existing;

    const now = Date.now();
    const entity = {
      id: 'cust_' + now + '_' + Math.random().toString(36).substring(2, 6),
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
    const id = isEdit ? customerData.id : ('cust_' + now + '_' + Math.random().toString(36).substring(2, 6));
    const shouldReconcile = Boolean(customerData.reconcile);

    const entity = {
      id: id,
      name: String(customerData.name || '').trim(),
      phoneNumber: String(customerData.phoneNumber || '').trim(),
      address: String(customerData.address || '').trim(),
      outstandingBalance: Domain.round2(Number(customerData.outstandingBalance) || 0),
      totalPurchased: Domain.round2(Number(customerData.totalPurchased) || 0),
      totalPaid: Domain.round2(Number(customerData.totalPaid) || 0),
      lastPromiseNote: String(customerData.lastPromiseNote || 'Fully Paid').trim() || 'Fully Paid',
      lastTransactionAt: Number(customerData.lastTransactionAt) || now,
      createdAt: Number(customerData.createdAt) || now
    };

    const idx = cachedCustomers.findIndex(c => String(c.id) === String(id));
    if (idx !== -1) cachedCustomers[idx] = entity;
    else cachedCustomers.unshift(entity);
    if (shouldReconcile) {
      Domain.reconcileMatchedCustomer(entity, cachedBills, entity.name, entity.phoneNumber, entity.address, now);
    }
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);

    if (isBackendOnline) {
      try {
        const res = await fetch('/api/customers' + (shouldReconcile ? '?reconcile=1' : ''), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...entity, reconcile: shouldReconcile })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.customer) {
          const cIdx = cachedCustomers.findIndex(c => String(c.id) === String(json.customer.id));
          if (cIdx !== -1) cachedCustomers[cIdx] = json.customer;
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
          setConnectionStatus(true, null);
          return json.customer;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    return entity;
  }

  async function recordCustomerPayment(customerId, amountReceived, promiseNote = 'Carry Forward') {
    const cust = cachedCustomers.find(c => String(c.id) === String(customerId));
    if (!cust) return null;

    const amt = Domain.round2(Math.max(0, Number(amountReceived) || 0));
    const oldBalance = Number(cust.outstandingBalance) || 0;
    const newBalance = Domain.round2(Math.max(0, oldBalance - amt));
    const now = Date.now();

    cust.outstandingBalance = newBalance;
    cust.totalPaid = Domain.round2((Number(cust.totalPaid) || 0) + amt);
    cust.lastPromiseNote = newBalance <= 0.009 ? 'Fully Paid' : (String(promiseNote || '').trim() || 'Carry Forward');
    cust.lastTransactionAt = now;
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(customerId)}/pay`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: amt, promiseNote: String(promiseNote || '').trim() || 'Carry Forward' })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (json.customer) {
          const idx = cachedCustomers.findIndex(c => String(c.id) === String(customerId));
          if (idx !== -1) cachedCustomers[idx] = json.customer;
          setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
          setConnectionStatus(true, null);
          return json.customer;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    return cust;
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
      Domain.reconcileMatchedCustomer(c, cachedBills, c.name, c.phoneNumber, c.address, now);
    }
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
    return cachedCustomers;
  }

  async function deleteCustomer(id) {
    cachedCustomers = cachedCustomers.filter(c => String(c.id) !== String(id));
    setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);

    if (isBackendOnline) {
      try {
        const res = await fetch(`/api/customers/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setConnectionStatus(true, null);
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    return true;
  }

  // --- Rate Catalog ---
  function getAllRates() {
    return [...(cachedRates || [])].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }));
  }

  async function saveRate(rateData) {
    const now = Date.now();
    const isEdit = Boolean(rateData.id);
    const id = isEdit ? rateData.id : ('pr_' + now + '_' + Math.random().toString(36).substring(2, 6));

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
          return json.rate;
        }
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }
    return entity;
  }

  async function deleteRate(id) {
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
        id: e.id || ('pr_' + (now + idx) + '_' + Math.random().toString(36).substring(2, 6)),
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
          id: e.id || ('pr_' + (now + idx) + '_' + Math.random().toString(36).substring(2, 6)),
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
        return json;
      } catch (e) {
        setConnectionStatus(false, e.message);
      }
    }

    const sim = simulateImportRates(entries, cleanPolicy, cachedRates);
    cachedRates = sim.rates;
    setLocal(STORAGE_KEYS.RATES, cachedRates);
    return { success: true, ...sim };
  }

  // --- Backup & Restore ---
  function exportFullBackup() {
    return JSON.stringify({
      version: 7,
      appName: 'Cashmemo_Web',
      exportDate: new Date().toISOString(),
      settings: getBusinessProfile(),
      bills: getAllMemos(),
      customers: getAllCustomers(),
      rates: getAllRates()
    }, null, 2);
  }

  async function importFullBackup(jsonString, mode = 'merge') {
    try {
      const data = JSON.parse(jsonString);
      const incomingSettings = data.settings || data.businessProfile;
      const incomingBills = Array.isArray(data.bills) ? data.bills : (Array.isArray(data.memos) ? data.memos : []);
      const incomingCustomers = Array.isArray(data.customers) ? data.customers : [];
      const incomingRates = Array.isArray(data.rates) ? data.rates : [];

      if (isBackendOnline) {
        const endpoint = mode === 'replace' ? '/api/backup?mode=replace' : '/api/backup';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            settings: incomingSettings,
            bills: incomingBills,
            customers: incomingCustomers,
            rates: incomingRates
          })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await initDatabase();
        return {
          success: true,
          mode,
          memosCount: incomingBills.length,
          customersCount: incomingCustomers.length,
          ratesCount: incomingRates.length
        };
      }

      if (mode === 'replace') {
        if (incomingSettings) await saveBusinessProfile(incomingSettings);
        cachedBills = incomingBills;
        cachedCustomers = incomingCustomers;
        cachedRates = incomingRates;
      } else {
        if (incomingSettings) await saveBusinessProfile(incomingSettings);
        const mergeById = (existing, incoming, tsKey) => {
          const map = new Map(existing.map(x => [String(x.id), x]));
          for (const item of incoming) {
            if (!item || !item.id) continue;
            const prev = map.get(String(item.id));
            if (!prev || (Number(item[tsKey]) || 0) > (Number(prev[tsKey]) || 0)) {
              map.set(String(item.id), item);
            }
          }
          return Array.from(map.values());
        };
        cachedBills = mergeById(cachedBills, incomingBills, 'updatedAt');
        cachedCustomers = mergeById(cachedCustomers, incomingCustomers, 'lastTransactionAt');
        cachedRates = mergeById(cachedRates, incomingRates, 'updatedAt');
      }

      setLocal(STORAGE_KEYS.MEMOS, cachedBills);
      setLocal(STORAGE_KEYS.CUSTOMERS, cachedCustomers);
      setLocal(STORAGE_KEYS.RATES, cachedRates);

      return {
        success: true,
        mode,
        memosCount: incomingBills.length,
        customersCount: incomingCustomers.length,
        ratesCount: incomingRates.length
      };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  window.CashmemoDB = {
    initDatabase,
    onConnectionStatusChange,
    getConnectionStatus,
    getGeminiApiKey,
    setGeminiApiKey,
    getBusinessProfile,
    saveBusinessProfile,
    getAllMemos,
    getMemoById,
    saveMemo,
    deleteMemo,
    searchMemos,
    getAllCustomers,
    addRegularCustomer,
    saveCustomer,
    recordCustomerPayment,
    recalculateAllCustomers,
    deleteCustomer,
    getAllRates,
    saveRate,
    deleteRate,
    simulateImportRates,
    importPlantRates,
    exportFullBackup,
    importFullBackup
  };

})(window);
