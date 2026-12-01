/**
 * Pure models, enums, allowlists, config parser, and cursor helpers for Cashmemo Central Sync.
 * Mirrors domain/sync/SyncModels.kt verbatim.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('../domain.js') : null);

  const SYNC_ENTITY_TYPE = {
    BILL: { wireName: 'BILL', collectionPath: 'bills' },
    CUSTOMER: { wireName: 'CUSTOMER', collectionPath: 'customers' },
    PLANT_RATE: { wireName: 'PLANT_RATE', collectionPath: 'plantRates' },
    PAYMENT: { wireName: 'PAYMENT', collectionPath: 'payments' },
    NOTE: { wireName: 'NOTE', collectionPath: 'notes' },
    TODO: { wireName: 'TODO', collectionPath: 'todos' },
    SETTINGS: { wireName: 'SETTINGS', collectionPath: 'settings' }
  };

  const SYNC_OP = {
    UPSERT: 'UPSERT',
    DELETE: 'DELETE',
    CLAIM: 'CLAIM'
  };

  const NUMBER_SERIES = {
    CASH: 'cash',
    ORDER: 'order'
  };

  const NUMBER_STATE = {
    CONFIRMED: 'CONFIRMED',
    PROVISIONAL: 'PROVISIONAL',
    CONFLICT: 'CONFLICT'
  };

  const FIRST_TIME_MODE = {
    UPLOAD_THIS_DEVICE: 'UPLOAD_THIS_DEVICE',
    JOIN: 'JOIN'
  };

  const BILL_SYNC_BADGE = {
    SYNCED: 'SYNCED',
    PENDING: 'PENDING',
    DUPLICATE: 'DUPLICATE'
  };

  const REMOTE_CHANGE_KIND = {
    UPDATED: 'UPDATED',
    DELETED: 'DELETED',
    CONFLICT: 'CONFLICT'
  };

  function seriesForMemo(memo) {
    const type = Domain
      ? Domain.parseMemoType(memo?.memoType)
      : (String(memo?.memoType || 'CASH').trim().toUpperCase() === 'ORDER' ? 'ORDER' : 'CASH');
    return type === 'ORDER' ? NUMBER_SERIES.ORDER : NUMBER_SERIES.CASH;
  }

  function claimDocId(series, number) {
    const s = series === NUMBER_SERIES.ORDER ? NUMBER_SERIES.ORDER : NUMBER_SERIES.CASH;
    return `${s}_${number}`;
  }

  function parseNumericMemoNumber(raw) {
    const digits = String(raw || '').replace(/\D+/g, '');
    if (!digits) return null;
    const n = Number(digits);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  }

  /**
   * Compare two RemoteCursor { seconds, nanoseconds } objects.
   */
  function compareCursors(a, b) {
    const sa = Number(a?.seconds) || 0;
    const sb = Number(b?.seconds) || 0;
    if (sa !== sb) return sa < sb ? -1 : 1;
    const na = Number(a?.nanoseconds) || 0;
    const nb = Number(b?.nanoseconds) || 0;
    if (na !== nb) return na < nb ? -1 : 1;
    return 0;
  }

  function isZeroCursor(c) {
    return !c || ((Number(c.seconds) || 0) <= 0 && (Number(c.nanoseconds) || 0) <= 0);
  }

  function highestCursor(envelopes) {
    let best = null;
    for (const env of (envelopes || [])) {
      if (!env || env.hasPendingWrites || !env.serverCursor) continue;
      if (!best || compareCursors(env.serverCursor, best) > 0) {
        best = {
          seconds: Number(env.serverCursor.seconds) || 0,
          nanoseconds: Number(env.serverCursor.nanoseconds) || 0
        };
      }
    }
    return best;
  }

  /**
   * Public ShopSettings allowlist synced via settings/shop.
   * Strictly excludes geminiApiKey, firebaseConfig, legacy serverBaseUrl, sync prefs, and counters.
   */
  function toShopSettings(settings) {
    const s = settings || {};
    const cleanGst = Domain
      ? Domain.cleanGstin(s.gstin)
      : (function (raw) {
        const g = String(raw || '').trim();
        return (!g || /^na[n\/a]*$/i.test(g)) ? '' : g;
      })(s.gstin);

    return {
      shopNameHindi: String(s.shopNameHindi || ''),
      shopNameEnglish: String(s.shopNameEnglish || ''),
      tagline: String(s.tagline || ''),
      phone: String(s.phone || s.phoneNumber || ''),
      email: String(s.email || ''),
      addressLine1: String(s.addressLine1 || ''),
      addressLine2: String(s.addressLine2 || ''),
      gstin: cleanGst,
      currencySymbol: String(s.currencySymbol || '₹') || '₹',
      memoPrefix: String(s.memoPrefix || 'VN-') || 'VN-',
      defaultTaxPercentage: Number(s.defaultTaxPercentage ?? s.taxPercentage ?? 0) || 0,
      enableTax: Boolean(s.enableTax),
      taxType: String(s.taxType || 'GST') || 'GST',
      upiVpa: String(s.upiVpa || ''),
      upiDefaultNote: String(s.upiDefaultNote || ''),
      signerName: String(s.signerName || s.authorizedSignatory || ''),
      termsNote: String(s.termsNote || s.termsAndFooter || '')
    };
  }

  /**
   * Merge remote ShopSettings into local BusinessSettings without touching counters or local-only fields.
   */
  function mergeShopSettingsIntoLocal(shopSettings, localSettings) {
    const cur = localSettings || {};
    const rem = shopSettings || {};
    const cleanGst = Domain
      ? Domain.cleanGstin(rem.gstin)
      : (function (raw) {
        const g = String(raw || '').trim();
        return (!g || /^na[n\/a]*$/i.test(g) || /^n\/a$/i.test(g)) ? '' : g;
      })(rem.gstin);

    return {
      ...cur,
      shopNameHindi: String(rem.shopNameHindi || '').trim() ? rem.shopNameHindi : (cur.shopNameHindi || ''),
      shopNameEnglish: String(rem.shopNameEnglish || '').trim() ? rem.shopNameEnglish : (cur.shopNameEnglish || ''),
      tagline: rem.tagline !== undefined ? String(rem.tagline || '') : (cur.tagline || ''),
      phone: rem.phone !== undefined ? String(rem.phone || '') : (cur.phone || ''),
      email: rem.email !== undefined ? String(rem.email || '') : (cur.email || ''),
      addressLine1: rem.addressLine1 !== undefined ? String(rem.addressLine1 || '') : (cur.addressLine1 || ''),
      addressLine2: rem.addressLine2 !== undefined ? String(rem.addressLine2 || '') : (cur.addressLine2 || ''),
      gstin: cleanGst,
      currencySymbol: String(rem.currencySymbol || '').trim() || cur.currencySymbol || '₹',
      memoPrefix: String(rem.memoPrefix || '').trim() || cur.memoPrefix || 'VN-',
      defaultTaxPercentage: rem.defaultTaxPercentage !== undefined ? (Number(rem.defaultTaxPercentage) || 0) : (Number(cur.defaultTaxPercentage) || 0),
      enableTax: rem.enableTax !== undefined ? Boolean(rem.enableTax) : Boolean(cur.enableTax),
      taxType: String(rem.taxType || '').trim() || cur.taxType || 'GST',
      upiVpa: rem.upiVpa !== undefined ? String(rem.upiVpa || '') : (cur.upiVpa || ''),
      upiDefaultNote: rem.upiDefaultNote !== undefined ? String(rem.upiDefaultNote || '') : (cur.upiDefaultNote || ''),
      signerName: String(rem.signerName || '').trim() || cur.signerName || '',
      termsNote: String(rem.termsNote || '').trim() || cur.termsNote || ''
    };
  }

  /**
   * Parse Firebase web config either from strict JSON or JS object snippet copied from Firebase Console.
   */
  function parseFirebaseConfig(rawInput) {
    if (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)) {
      return validateFirebaseConfigObject(rawInput);
    }
    const raw = String(rawInput || '').trim();
    if (!raw) {
      return { config: null, error: 'Paste your Firebase Web App config JSON first.' };
    }

    // Extract braces if user pasted "const firebaseConfig = { ... };"
    const startIdx = raw.indexOf('{');
    const endIdx = raw.lastIndexOf('}');
    if (startIdx === -1 || endIdx <= startIdx) {
      return { config: null, error: 'Firebase config must contain a JSON object { ... }.' };
    }
    let body = raw.slice(startIdx, endIdx + 1);

    try {
      const parsed = JSON.parse(body);
      return validateFirebaseConfigObject(parsed);
    } catch (_e) {
      // Try normalizing unquoted JS keys and single quotes cleanly (strictly key/value literals, no eval!)
      try {
        const normalized = body
          .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
          .replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":')
          .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_, inner) => JSON.stringify(inner))
          .replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(normalized);
        return validateFirebaseConfigObject(parsed);
      } catch (err) {
        return { config: null, error: `Invalid Firebase config JSON: ${err.message}` };
      }
    }
  }

  function validateFirebaseConfigObject(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
      return { config: null, error: 'Firebase config must be an object.' };
    }
    const allowedKeys = [
      'apiKey', 'authDomain', 'projectId', 'storageBucket',
      'messagingSenderId', 'appId', 'measurementId'
    ];
    const clean = {};
    for (const k of allowedKeys) {
      if (typeof obj[k] === 'string' && obj[k].trim()) {
        clean[k] = obj[k].trim();
      }
    }
    const missing = ['apiKey', 'authDomain', 'projectId'].filter(k => !clean[k]);
    if (missing.length > 0) {
      return { config: null, error: `Missing required Firebase config fields: ${missing.join(', ')}` };
    }
    return { config: clean, error: null };
  }

  const exported = {
    SYNC_ENTITY_TYPE,
    SYNC_OP,
    NUMBER_SERIES,
    NUMBER_STATE,
    FIRST_TIME_MODE,
    BILL_SYNC_BADGE,
    REMOTE_CHANGE_KIND,
    seriesForMemo,
    claimDocId,
    parseNumericMemoNumber,
    compareCursors,
    isZeroCursor,
    highestCursor,
    toShopSettings,
    mergeShopSettingsIntoLocal,
    parseFirebaseConfig
  };

  root.CashmemoSyncModels = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
