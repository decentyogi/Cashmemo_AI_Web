/**
 * Device-local Appearance Preferences (UI Text Scale + UI Font Family).
 * Ports domain/model/AppearanceModels.kt, domain/util/FontValidator.kt,
 * data/local/AppearancePreferencesStore.kt, and ui/theme/FontRegistry.kt.
 *
 * Strictly device-local (`localStorage['cashmemo.appearance.v1']` + IndexedDB
 * for custom uploaded font files). Never sent to `/api/settings`, `/api/backup`,
 * or Central Sync. Never alters the printed/exported bill renderer canvas.
 */
(function (root) {
  'use strict';

  const STORAGE_KEY = 'cashmemo.appearance.v1';
  const UI_FONTS_CSS_HREF = 'css/uifonts.css';
  const IDB_NAME = 'CashmemoCustomFonts';
  const IDB_STORE = 'fonts';
  const IDB_CUSTOM_KEY = 'custom_font';
  const MAX_CUSTOM_FONT_BYTES = 20 * 1024 * 1024;

  const MIN_SCALE = 0.80;
  const MAX_SCALE = 2.00;
  const STEP = 0.05;
  const DEFAULT_CUSTOM_SCALE = 1.00;

  const FONTS = Object.freeze({
    SYSTEM_DEFAULT_ID: 'system_default',
    CUSTOM_ID: 'custom',
    POPPINS_ID: 'poppins',
    HIND_ID: 'hind',
    MARTEL_SANS_ID: 'martel_sans',
    VESPER_LIBRE_ID: 'vesper_libre',
    YANTRA_MANAV_ID: 'yantramanav',
    DEFAULT_DISPLAY_NAME: 'Default (System)'
  });

  const FONT_FILTER_CHIPS = Object.freeze([
    { key: 'ALL', label: 'All' },
    { key: 'HINDI', label: 'Hindi' },
    { key: 'SANS_SERIF', label: 'Sans Serif' },
    { key: 'SERIF', label: 'Serif' }
  ]);

  const INCLUDED_FONTS = Object.freeze([
    Object.freeze({
      id: FONTS.SYSTEM_DEFAULT_ID,
      family: FONTS.DEFAULT_DISPLAY_NAME,
      cssFamily: '',
      category: 'Sans Serif',
      categoryKey: 'SANS_SERIF',
      hasDevanagari: true,
      license: 'System',
      sizeLabel: 'System'
    }),
    Object.freeze({
      id: FONTS.POPPINS_ID,
      family: 'Poppins',
      cssFamily: "'UI_Poppins', system-ui, -apple-system, sans-serif",
      category: 'Sans Serif',
      categoryKey: 'SANS_SERIF',
      hasDevanagari: true,
      license: 'OFL-1.1',
      sizeLabel: 'Included'
    }),
    Object.freeze({
      id: FONTS.HIND_ID,
      family: 'Hind',
      cssFamily: "'UI_Hind', system-ui, -apple-system, sans-serif",
      category: 'Sans Serif',
      categoryKey: 'SANS_SERIF',
      hasDevanagari: true,
      license: 'OFL-1.1',
      sizeLabel: 'Included'
    }),
    Object.freeze({
      id: FONTS.MARTEL_SANS_ID,
      family: 'Martel Sans',
      cssFamily: "'UI_MartelSans', system-ui, -apple-system, sans-serif",
      category: 'Sans Serif',
      categoryKey: 'SANS_SERIF',
      hasDevanagari: true,
      license: 'OFL-1.1',
      sizeLabel: 'Included'
    }),
    Object.freeze({
      id: FONTS.VESPER_LIBRE_ID,
      family: 'Vesper Libre',
      cssFamily: "'UI_VesperLibre', Georgia, serif",
      category: 'Serif',
      categoryKey: 'SERIF',
      hasDevanagari: true,
      license: 'OFL-1.1',
      sizeLabel: 'Included'
    }),
    Object.freeze({
      id: FONTS.YANTRA_MANAV_ID,
      family: 'Yantramanav',
      cssFamily: "'UI_Yantramanav', system-ui, -apple-system, sans-serif",
      category: 'Sans Serif',
      categoryKey: 'SANS_SERIF',
      hasDevanagari: true,
      license: 'OFL-1.1',
      sizeLabel: 'Included'
    })
  ]);

  const INCLUDED_BY_ID = new Map(INCLUDED_FONTS.map(f => [f.id, f]));

  function isBundledOrSystem(id) {
    return INCLUDED_BY_ID.has(String(id || ''));
  }

  function findBundled(id) {
    return INCLUDED_BY_ID.get(String(id || '')) || null;
  }

  function clampScale(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_CUSTOM_SCALE;
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
    return Math.round(clamped * 100) / 100;
  }

  function snapCustomScale(raw) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_CUSTOM_SCALE;
    const clamped = Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
    const steps = Math.round(clamped / STEP);
    const pct = Math.min(200, Math.max(80, steps * 5));
    return pct / 100;
  }

  function stepCustomScale(current, deltaSteps) {
    const currentSteps = Math.round((clampScale(current) * 100) / 5);
    const targetPercent = Math.min(200, Math.max(80, (currentSteps + (Number(deltaSteps) || 0)) * 5));
    return targetPercent / 100;
  }

  const LEGACY_MULTIPLIERS = {
    small: 0.90,
    medium: 1.00,
    large: 1.15,
    extra_large: 1.30,
    huge: 1.50
  };

  function migrateLegacyScale(oldPresetKey, oldCustomScale) {
    const key = typeof oldPresetKey === 'string' ? oldPresetKey.trim().toLowerCase() : '';
    const hasCustom = oldCustomScale !== null && oldCustomScale !== undefined && oldCustomScale !== '' && Number.isFinite(Number(oldCustomScale));
    if (key === 'custom') {
      return hasCustom ? clampScale(Number(oldCustomScale)) : null;
    }
    if (key === 'follow_phone' || key === 'follow_browser') {
      return null;
    }
    if (Object.prototype.hasOwnProperty.call(LEGACY_MULTIPLIERS, key)) {
      return clampScale(LEGACY_MULTIPLIERS[key]);
    }
    if (!key) {
      return hasCustom ? clampScale(Number(oldCustomScale)) : null;
    }
    return null;
  }

  function createDefaultSettings() {
    return {
      scaleOverride: null,
      fontId: FONTS.SYSTEM_DEFAULT_ID,
      fontDisplayName: FONTS.DEFAULT_DISPLAY_NAME,
      customFontFileName: '',
      customFontHasDevanagari: true
    };
  }

  function normalizeAppearanceSettings(raw) {
    const def = createDefaultSettings();
    if (!raw || typeof raw !== 'object') return def;

    let scaleOverride = null;
    if (raw.scaleOverride !== null && raw.scaleOverride !== undefined && Number.isFinite(Number(raw.scaleOverride))) {
      scaleOverride = clampScale(Number(raw.scaleOverride));
    }

    const fontIdRaw = String(raw.fontId || FONTS.SYSTEM_DEFAULT_ID).trim() || FONTS.SYSTEM_DEFAULT_ID;
    const bundled = findBundled(fontIdRaw);
    const isCustom = fontIdRaw === FONTS.CUSTOM_ID;
    const fontId = bundled ? bundled.id : (isCustom ? FONTS.CUSTOM_ID : FONTS.SYSTEM_DEFAULT_ID);
    const customFileName = isCustom ? String(raw.customFontFileName || '').trim() : '';
    const fontDisplayName = bundled
      ? bundled.family
      : (customFileName || String(raw.fontDisplayName || '').trim() || FONTS.DEFAULT_DISPLAY_NAME);

    return {
      scaleOverride,
      fontId: isCustom && !customFileName ? FONTS.SYSTEM_DEFAULT_ID : fontId,
      fontDisplayName: isCustom && !customFileName ? FONTS.DEFAULT_DISPLAY_NAME : fontDisplayName,
      customFontFileName: customFileName,
      customFontHasDevanagari: raw.customFontHasDevanagari !== undefined ? Boolean(raw.customFontHasDevanagari) : true
    };
  }

  function resolveOverrideFontScale(settings) {
    if (!settings || settings.scaleOverride === null || settings.scaleOverride === undefined) return null;
    const n = Number(settings.scaleOverride);
    return Number.isFinite(n) ? clampScale(n) : null;
  }

  function effectiveFontScale(settings, systemScale = 1.0) {
    const safeSys = Number.isFinite(Number(systemScale)) && Number(systemScale) > 0
      ? Math.min(3.0, Math.max(0.5, Number(systemScale)))
      : 1.0;
    const ov = resolveOverrideFontScale(settings);
    return ov !== null ? ov : safeSys;
  }

  function effectiveScalePercent(settings, systemScale = 1.0) {
    return Math.round(effectiveFontScale(settings, systemScale) * 100);
  }

  function initialSliderScale(settings, systemScale = 1.0) {
    const ov = resolveOverrideFontScale(settings);
    const base = ov !== null ? ov : effectiveFontScale(settings, systemScale);
    return snapCustomScale(base);
  }

  function resolvedFontName(settings) {
    const norm = normalizeAppearanceSettings(settings);
    if (norm.fontId === FONTS.CUSTOM_ID && norm.customFontFileName) {
      return norm.customFontFileName;
    }
    const bundled = findBundled(norm.fontId);
    return bundled ? bundled.family : (norm.fontDisplayName || FONTS.DEFAULT_DISPLAY_NAME);
  }

  function resolveSafeFontState(settings, isSelectedFileValid) {
    const norm = normalizeAppearanceSettings(settings);
    if (isBundledOrSystem(norm.fontId)) {
      return { settings: norm, fellBack: false };
    }
    if (isSelectedFileValid && norm.customFontFileName) {
      return { settings: norm, fellBack: false };
    }
    return {
      settings: {
        ...norm,
        fontId: FONTS.SYSTEM_DEFAULT_ID,
        fontDisplayName: FONTS.DEFAULT_DISPLAY_NAME,
        customFontFileName: '',
        customFontHasDevanagari: true
      },
      fellBack: true
    };
  }

  // -------------------------------------------------------------------------
  // Binary Font Validator & SFNT cmap Devanagari Coverage Inspector
  // -------------------------------------------------------------------------
  const SFNT_MAGICS = new Set([
    0x00010000, // TrueType TTF / OpenType TTF
    0x4F54544F, // 'OTTO' CFF OpenType
    0x74727565, // 'true'
    0x74797031, // 'typ1'
    0x74746366  // 'ttcf'
  ]);
  const WOFF_MAGICS = new Set([
    0x774F4646, // 'wOFF'
    0x774F4632  // 'wOF2'
  ]);
  const TAG_CMAP = 0x636D6170;

  function toUint8Array(input) {
    if (!input) return new Uint8Array(0);
    if (input instanceof Uint8Array) return input;
    if (input instanceof ArrayBuffer) return new Uint8Array(input);
    if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    return new Uint8Array(0);
  }

  function readUint32BE(bytes, offset) {
    return (
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>> 0
    );
  }

  function readUint16BE(bytes, offset) {
    return ((bytes[offset] << 8) | bytes[offset + 1]) & 0xFFFF;
  }

  function hasValidFontHeader(input) {
    const bytes = toUint8Array(input);
    if (bytes.length < 12) return false;
    const magic = readUint32BE(bytes, 0);
    return SFNT_MAGICS.has(magic) || WOFF_MAGICS.has(magic);
  }

  function isSfntBinary(input) {
    const bytes = toUint8Array(input);
    if (bytes.length < 12) return false;
    return SFNT_MAGICS.has(readUint32BE(bytes, 0));
  }

  function hasCodepoints(input, requiredCodepoints) {
    const bytes = toUint8Array(input);
    if (!isSfntBinary(bytes) || bytes.length < 16) return false;
    const magic = readUint32BE(bytes, 0);
    if (magic === 0x74746366) return false; // ttcf not inspected table-by-table
    const numTables = readUint16BE(bytes, 4);
    if (numTables <= 0 || bytes.length < 12 + numTables * 16) return false;

    let cmapOffset = -1;
    for (let i = 0; i < numTables; i++) {
      const entryOff = 12 + i * 16;
      if (readUint32BE(bytes, entryOff) === TAG_CMAP) {
        cmapOffset = readUint32BE(bytes, entryOff + 8);
        break;
      }
    }
    if (cmapOffset < 0 || cmapOffset + 4 > bytes.length) return false;
    const numSubtables = readUint16BE(bytes, cmapOffset + 2);
    if (cmapOffset + 4 + numSubtables * 8 > bytes.length) return false;

    const matched = requiredCodepoints.map(() => false);
    for (let i = 0; i < numSubtables; i++) {
      const recOff = cmapOffset + 4 + i * 8;
      const subRel = readUint32BE(bytes, recOff + 4);
      const subOff = cmapOffset + subRel;
      if (subOff < 0 || subOff + 16 > bytes.length) continue;
      const fmt = readUint16BE(bytes, subOff);
      if (fmt === 4) {
        const segCountX2 = readUint16BE(bytes, subOff + 6);
        const segCount = Math.floor(segCountX2 / 2);
        const endOffset = subOff + 14;
        const startOffset = endOffset + segCountX2 + 2;
        if (startOffset + segCountX2 > bytes.length) continue;
        for (let s = 0; s < segCount; s++) {
          const endCode = readUint16BE(bytes, endOffset + s * 2);
          const startCode = readUint16BE(bytes, startOffset + s * 2);
          if (endCode === 0xFFFF && startCode === 0xFFFF) break;
          for (let k = 0; k < requiredCodepoints.length; k++) {
            const cp = requiredCodepoints[k];
            if (!matched[k] && cp >= startCode && cp <= endCode) {
              matched[k] = true;
            }
          }
          if (matched.every(Boolean)) return true;
        }
      } else if (fmt === 12) {
        const nGroups = readUint32BE(bytes, subOff + 12);
        const gOff = subOff + 16;
        if (nGroups <= 0 || gOff + nGroups * 12 > bytes.length) continue;
        for (let g = 0; g < nGroups; g++) {
          const startChar = readUint32BE(bytes, gOff + g * 12);
          const endChar = readUint32BE(bytes, gOff + g * 12 + 4);
          for (let k = 0; k < requiredCodepoints.length; k++) {
            const cp = requiredCodepoints[k];
            if (!matched[k] && cp >= startChar && cp <= endChar) {
              matched[k] = true;
            }
          }
          if (matched.every(Boolean)) return true;
        }
      }
    }
    return matched.every(Boolean);
  }

  function hasDevanagariCoverage(bytes) {
    return hasCodepoints(bytes, [0x0915, 0x0905]); // क and अ
  }

  function hasLatinCoverage(bytes) {
    return hasCodepoints(bytes, [0x0041, 0x0061, 0x0030, 0x0039]); // A, a, 0, 9
  }

  function inspectCustomFontBinary(input, fileName = '') {
    const bytes = toUint8Array(input);
    const cleanName = String(fileName || '').trim();
    if (bytes.length < 64 || bytes.length > MAX_CUSTOM_FONT_BYTES) {
      return { valid: false, isWebFont: false, hasDevanagari: false, hasLatin: false, error: 'Font file size must be between 64 B and 20 MB.' };
    }
    if (!hasValidFontHeader(bytes)) {
      return { valid: false, isWebFont: false, hasDevanagari: false, hasLatin: false, error: 'Could not load that font file.' };
    }
    const magic = readUint32BE(bytes, 0);
    const isWebFont = WOFF_MAGICS.has(magic);
    if (isWebFont) {
      return {
        valid: true,
        isWebFont: true,
        hasDevanagari: true,
        hasLatin: true,
        fileName: cleanName,
        error: ''
      };
    }
    return {
      valid: true,
      isWebFont: false,
      hasDevanagari: magic === 0x74746366 ? true : hasDevanagariCoverage(bytes),
      hasLatin: magic === 0x74746366 ? true : hasLatinCoverage(bytes),
      fileName: cleanName,
      error: ''
    };
  }

  function filterIncludedFonts(query = '', filterKey = 'ALL') {
    const q = String(query || '').trim().toLowerCase();
    const fk = String(filterKey || 'ALL').toUpperCase();
    return INCLUDED_FONTS.filter(info => {
      let filterMatch = true;
      if (fk === 'HINDI') filterMatch = Boolean(info.hasDevanagari);
      else if (fk === 'SANS_SERIF') filterMatch = info.categoryKey === 'SANS_SERIF';
      else if (fk === 'SERIF') filterMatch = info.categoryKey === 'SERIF';
      const queryMatch = !q ||
        info.family.toLowerCase().includes(q) ||
        info.category.toLowerCase().includes(q);
      return filterMatch && queryMatch;
    });
  }

  // -------------------------------------------------------------------------
  // IndexedDB Custom Font Store (browser)
  // -------------------------------------------------------------------------
  function createCustomFontIdbStore() {
    function openDb() {
      return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
          reject(new Error('IndexedDB unavailable'));
          return;
        }
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error('Failed opening custom font store'));
      });
    }

    return {
      async save(record) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(record, IDB_CUSTOM_KEY);
          tx.oncomplete = () => { db.close(); resolve(record); };
          tx.onerror = () => { db.close(); reject(tx.error || new Error('Failed storing font')); };
        });
      },
      async load() {
        try {
          const db = await openDb();
          return await new Promise((resolve) => {
            const tx = db.transaction(IDB_STORE, 'readonly');
            const req = tx.objectStore(IDB_STORE).get(IDB_CUSTOM_KEY);
            req.onsuccess = () => { db.close(); resolve(req.result || null); };
            req.onerror = () => { db.close(); resolve(null); };
          });
        } catch (_e) {
          return null;
        }
      },
      async remove() {
        try {
          const db = await openDb();
          return await new Promise((resolve) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).delete(IDB_CUSTOM_KEY);
            tx.oncomplete = () => { db.close(); resolve(true); };
            tx.onerror = () => { db.close(); resolve(false); };
          });
        } catch (_e) {
          return false;
        }
      }
    };
  }

  function defaultStorage() {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (_e) {
      return null;
    }
  }

  function createAppearanceManager({
    storage = defaultStorage(),
    documentRef = typeof document !== 'undefined' ? document : null,
    customFontStore = createCustomFontIdbStore()
  } = {}) {
    let loadedCustomFontFace = null;

    function load() {
      if (!storage) return createDefaultSettings();
      try {
        const raw = storage.getItem(STORAGE_KEY);
        if (!raw) return createDefaultSettings();
        return normalizeAppearanceSettings(JSON.parse(raw));
      } catch (_e) {
        return createDefaultSettings();
      }
    }

    function save(next) {
      const normalized = normalizeAppearanceSettings(next);
      if (storage) {
        try {
          storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
        } catch (_e) {}
      }
      return normalized;
    }

    function ensureUiFontsStylesheetLoaded() {
      if (!documentRef || !documentRef.head) return null;
      let link = documentRef.getElementById('uiFontsStylesheet');
      if (!link) {
        link = documentRef.createElement('link');
        link.id = 'uiFontsStylesheet';
        link.rel = 'stylesheet';
        link.href = UI_FONTS_CSS_HREF;
        documentRef.head.appendChild(link);
      }
      return link;
    }

    async function ensureCustomFontRegistered(settings) {
      if (!documentRef || typeof FontFace === 'undefined') return false;
      const rec = await customFontStore.load();
      if (!rec || !rec.bytes) return false;
      try {
        if (loadedCustomFontFace && documentRef.fonts && documentRef.fonts.delete) {
          documentRef.fonts.delete(loadedCustomFontFace);
          loadedCustomFontFace = null;
        }
        const bytesCopy = rec.bytes instanceof ArrayBuffer
          ? rec.bytes.slice(0)
          : toUint8Array(rec.bytes).slice().buffer;
        const face = new FontFace('UI_CustomFont', bytesCopy);
        await face.load();
        documentRef.fonts.add(face);
        loadedCustomFontFace = face;
        return Boolean(settings.customFontFileName || rec.fileName);
      } catch (_e) {
        return false;
      }
    }

    function clearCustomFontFromDocument() {
      if (loadedCustomFontFace && documentRef && documentRef.fonts && documentRef.fonts.delete) {
        try { documentRef.fonts.delete(loadedCustomFontFace); } catch (_e) {}
      }
      loadedCustomFontFace = null;
    }

    function applyScaleAndFamilyToDom(settings, cssFontStack) {
      if (!documentRef || !documentRef.documentElement) return;
      const docEl = documentRef.documentElement;
      const ov = resolveOverrideFontScale(settings);
      docEl.style.fontSize = ov === null ? '' : `${Math.round(ov * 1600) / 100}px`;
      if (cssFontStack) {
        docEl.style.setProperty('--app-ui-font', cssFontStack);
      } else {
        docEl.style.removeProperty('--app-ui-font');
      }
    }

    async function applyToDocument(settingsInput) {
      let settings = normalizeAppearanceSettings(settingsInput || load());

      if (settings.fontId === FONTS.CUSTOM_ID) {
        const ok = await ensureCustomFontRegistered(settings);
        if (ok) {
          applyScaleAndFamilyToDom(settings, "'UI_CustomFont', system-ui, -apple-system, sans-serif");
          return settings;
        }
        const fb = resolveSafeFontState(settings, false);
        settings = save(fb.settings);
      } else {
        clearCustomFontFromDocument();
      }

      if (settings.fontId !== FONTS.SYSTEM_DEFAULT_ID) {
        ensureUiFontsStylesheetLoaded();
        const bundled = findBundled(settings.fontId);
        applyScaleAndFamilyToDom(settings, bundled ? bundled.cssFamily : '');
      } else {
        applyScaleAndFamilyToDom(settings, '');
      }
      return settings;
    }

    async function setCustomScale(rawScale) {
      const cur = load();
      const snapped = snapCustomScale(rawScale);
      const next = save({ ...cur, scaleOverride: snapped });
      return applyToDocument(next);
    }

    async function setFollowBrowserScale() {
      const cur = load();
      const next = save({ ...cur, scaleOverride: null });
      return applyToDocument(next);
    }

    async function selectFont(fontId) {
      const cur = load();
      if (fontId === FONTS.CUSTOM_ID) {
        const rec = await customFontStore.load();
        if (!rec || !rec.fileName) {
          return { settings: cur, needsFilePick: true };
        }
        const next = save({
          ...cur,
          fontId: FONTS.CUSTOM_ID,
          fontDisplayName: rec.fileName,
          customFontFileName: rec.fileName,
          customFontHasDevanagari: rec.hasDevanagari !== false
        });
        return { settings: await applyToDocument(next), needsFilePick: false };
      }
      const bundled = findBundled(fontId) || findBundled(FONTS.SYSTEM_DEFAULT_ID);
      const next = save({
        ...cur,
        fontId: bundled.id,
        fontDisplayName: bundled.family
      });
      return { settings: await applyToDocument(next), needsFilePick: false };
    }

    async function importCustomFontFile(file) {
      if (!file) return { ok: false, error: 'Could not load that font file.' };
      const buf = await file.arrayBuffer();
      const check = inspectCustomFontBinary(buf, file.name);
      if (!check.valid) {
        return { ok: false, error: check.error || 'Could not load that font file.' };
      }
      let hasDevanagari = check.hasDevanagari;
      // Verify FontFace actually loads in browser before storing
      if (typeof FontFace !== 'undefined' && documentRef && documentRef.fonts) {
        try {
          const testFace = new FontFace('UI_CustomFont_Test', buf.slice(0));
          await testFace.load();
          if (check.isWebFont && typeof documentRef.createElement === 'function') {
            hasDevanagari = true;
          }
        } catch (_e) {
          return { ok: false, error: 'Could not load that font file.' };
        }
      }
      await customFontStore.save({
        fileName: file.name,
        mimeType: file.type || '',
        bytes: buf,
        hasDevanagari,
        sizeBytes: buf.byteLength,
        updatedAt: Date.now()
      });
      const cur = load();
      const next = save({
        ...cur,
        fontId: FONTS.CUSTOM_ID,
        fontDisplayName: file.name,
        customFontFileName: file.name,
        customFontHasDevanagari: hasDevanagari
      });
      const applied = await applyToDocument(next);
      return { ok: true, settings: applied };
    }

    async function removeCustomFont() {
      await customFontStore.remove();
      clearCustomFontFromDocument();
      const cur = load();
      const next = save({
        ...cur,
        fontId: cur.fontId === FONTS.CUSTOM_ID ? FONTS.SYSTEM_DEFAULT_ID : cur.fontId,
        fontDisplayName: cur.fontId === FONTS.CUSTOM_ID ? FONTS.DEFAULT_DISPLAY_NAME : cur.fontDisplayName,
        customFontFileName: '',
        customFontHasDevanagari: true
      });
      return applyToDocument(next);
    }

    async function resetToDefault() {
      const cur = load();
      const next = save({
        ...cur,
        scaleOverride: null,
        fontId: FONTS.SYSTEM_DEFAULT_ID,
        fontDisplayName: FONTS.DEFAULT_DISPLAY_NAME
      });
      return applyToDocument(next);
    }

    async function getCustomFontStatus() {
      const rec = await customFontStore.load();
      return rec ? { exists: true, fileName: rec.fileName || '', hasDevanagari: rec.hasDevanagari !== false, sizeBytes: rec.sizeBytes || 0 } : { exists: false };
    }

    return {
      load,
      save,
      applyToDocument,
      ensureUiFontsStylesheetLoaded,
      setCustomScale,
      setFollowBrowserScale,
      selectFont,
      importCustomFontFile,
      removeCustomFont,
      resetToDefault,
      getCustomFontStatus
    };
  }

  const defaultManager = createAppearanceManager();

  const exported = {
    STORAGE_KEY,
    UI_FONTS_CSS_HREF,
    MIN_SCALE,
    MAX_SCALE,
    STEP,
    DEFAULT_CUSTOM_SCALE,
    FONTS,
    FONT_FILTER_CHIPS,
    INCLUDED_FONTS,
    isBundledOrSystem,
    findBundled,
    clampScale,
    snapCustomScale,
    stepCustomScale,
    migrateLegacyScale,
    createDefaultSettings,
    normalizeAppearanceSettings,
    resolveOverrideFontScale,
    effectiveFontScale,
    effectiveScalePercent,
    initialSliderScale,
    resolvedFontName,
    resolveSafeFontState,
    hasValidFontHeader,
    isSfntBinary,
    hasDevanagariCoverage,
    hasLatinCoverage,
    inspectCustomFontBinary,
    filterIncludedFonts,
    createAppearanceManager,
    load: () => defaultManager.load(),
    save: (s) => defaultManager.save(s),
    applyToDocument: (s) => defaultManager.applyToDocument(s),
    ensureUiFontsStylesheetLoaded: () => defaultManager.ensureUiFontsStylesheetLoaded(),
    setCustomScale: (v) => defaultManager.setCustomScale(v),
    setFollowBrowserScale: () => defaultManager.setFollowBrowserScale(),
    selectFont: (id) => defaultManager.selectFont(id),
    importCustomFontFile: (file) => defaultManager.importCustomFontFile(file),
    removeCustomFont: () => defaultManager.removeCustomFont(),
    resetToDefault: () => defaultManager.resetToDefault(),
    getCustomFontStatus: () => defaultManager.getCustomFontStatus()
  };

  root.CashmemoAppearance = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
