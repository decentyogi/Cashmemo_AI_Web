import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const WEB_ROOT = path.resolve(path.dirname(__filename), '..', '..');

const mockStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (mockStore.has(k) ? mockStore.get(k) : null),
  setItem: (k, v) => { mockStore.set(String(k), String(v)); },
  removeItem: (k) => { mockStore.delete(k); },
  clear: () => { mockStore.clear(); }
};
globalThis.window = globalThis.window || globalThis;
globalThis.window.SampleData = {
  DEFAULT_BUSINESS_PROFILE: {
    shopNameHindi: '',
    shopNameEnglish: '',
    tagline: '',
    phone: '',
    email: '',
    addressLine1: '',
    addressLine2: '',
    gstin: '',
    currencySymbol: '₹',
    nextMemoNumber: 1001,
    nextOrderNumber: 101,
    defaultTaxPercentage: 0,
    enableTax: false,
    upiVpa: ''
  }
};
globalThis.CashmemoDomain = require(path.join(WEB_ROOT, 'js', 'domain.js'));
globalThis.CashmemoAiParser = require(path.join(WEB_ROOT, 'js', 'aiParser.js'));
globalThis.CashmemoLedgerLogic = require(path.join(WEB_ROOT, 'js', 'ledgerLogic.js'));
globalThis.CashmemoEditorLogic = require(path.join(WEB_ROOT, 'js', 'editorLogic.js'));
require(path.join(WEB_ROOT, 'js', 'db.js'));
const DB = globalThis.CashmemoDB;
const Appearance = require(path.join(WEB_ROOT, 'js', 'appearance.js'));

function makeMinimalSfntWithCmapFormat4(ranges) {
  // Build minimal SFNT with 1 table ('cmap' = 0x636D6170) format 4
  const segCount = ranges.length + 1; // + 0xFFFF sentinel
  const segCountX2 = segCount * 2;
  const format4Len = 14 + segCountX2 + 2 + segCountX2 + segCountX2 + segCountX2;
  const cmapLen = 4 + 8 + format4Len;
  const headerLen = 12 + 16; // SFNT header + 1 table record
  const totalLen = Math.max(64, headerLen + cmapLen);
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);

  // SFNT header
  view.setUint32(0, 0x00010000, false);
  view.setUint16(4, 1, false);
  // Table record: tag='cmap', offset=headerLen, length=cmapLen
  view.setUint32(12, 0x636D6170, false);
  view.setUint32(20, headerLen, false);
  view.setUint32(24, cmapLen, false);

  // cmap header
  view.setUint16(headerLen, 0, false);
  view.setUint16(headerLen + 2, 1, false);
  view.setUint16(headerLen + 4, 3, false); // Unicode/Windows platform
  view.setUint16(headerLen + 6, 1, false);
  view.setUint32(headerLen + 8, 12, false); // subtable rel offset

  const subOff = headerLen + 12;
  view.setUint16(subOff, 4, false);
  view.setUint16(subOff + 2, format4Len, false);
  view.setUint16(subOff + 6, segCountX2, false);

  const endOff = subOff + 14;
  const startOff = endOff + segCountX2 + 2;
  ranges.forEach(([startCp, endCp], idx) => {
    view.setUint16(endOff + idx * 2, endCp, false);
    view.setUint16(startOff + idx * 2, startCp, false);
  });
  view.setUint16(endOff + (segCount - 1) * 2, 0xFFFF, false);
  view.setUint16(startOff + (segCount - 1) * 2, 0xFFFF, false);
  return buf;
}

function makeFakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    _raw: map
  };
}

function makeFakeDocument() {
  const props = new Map();
  const children = [];
  const docEl = {
    style: {
      fontSize: '',
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k),
      getProperty: (k) => props.get(k)
    }
  };
  return {
    documentElement: docEl,
    head: {
      appendChild: (el) => { children.push(el); return el; }
    },
    getElementById: (id) => children.find((c) => c.id === id) || null,
    createElement: (tag) => ({ tagName: tag.toUpperCase(), id: '', rel: '', href: '' }),
    _links: children
  };
}

test('AppearanceScaleMath clamp, snap (5% step), step, and legacy migration match Android', () => {
  assert.equal(Appearance.clampScale(0.2), 0.80);
  assert.equal(Appearance.clampScale(3.5), 2.00);
  assert.equal(Appearance.clampScale(NaN), 1.00);
  assert.equal(Appearance.clampScale(Infinity), 1.00);

  assert.equal(Appearance.snapCustomScale(1.23), 1.25);
  assert.equal(Appearance.snapCustomScale(1.22), 1.20);
  assert.equal(Appearance.stepCustomScale(0.80, -1), 0.80);
  assert.equal(Appearance.stepCustomScale(0.80, 1), 0.85);
  assert.equal(Appearance.stepCustomScale(2.00, 1), 2.00);

  assert.equal(Appearance.migrateLegacyScale('follow_phone', 1.35), null);
  assert.equal(Appearance.migrateLegacyScale('follow_browser', 1.35), null);
  assert.equal(Appearance.migrateLegacyScale('small', null), 0.90);
  assert.equal(Appearance.migrateLegacyScale('medium', null), 1.00);
  assert.equal(Appearance.migrateLegacyScale('large', null), 1.15);
  assert.equal(Appearance.migrateLegacyScale('extra_large', null), 1.30);
  assert.equal(Appearance.migrateLegacyScale('huge', null), 1.50);
  assert.equal(Appearance.migrateLegacyScale('custom', 4.0), 2.00);
});

test('AppearanceFallbackResolver falls back to system_default on missing custom font while preserving scale', () => {
  const broken = {
    scaleOverride: 1.15,
    fontId: Appearance.FONTS.CUSTOM_ID,
    fontDisplayName: 'broken.ttf',
    customFontFileName: 'broken.ttf',
    customFontHasDevanagari: false
  };
  const fb = Appearance.resolveSafeFontState(broken, false);
  assert.equal(fb.fellBack, true);
  assert.equal(fb.settings.fontId, Appearance.FONTS.SYSTEM_DEFAULT_ID);
  assert.equal(fb.settings.customFontFileName, '');
  assert.equal(fb.settings.scaleOverride, 1.15);

  const ok = Appearance.resolveSafeFontState(broken, true);
  assert.equal(ok.fellBack, false);
  assert.equal(ok.settings.fontId, Appearance.FONTS.CUSTOM_ID);
});

test('Font binary inspector checks SFNT magic, cmap format 4 Latin & Devanagari coverage, and rejects invalid headers', () => {
  const latinOnlyTtf = makeMinimalSfntWithCmapFormat4([[0x0030, 0x0039], [0x0041, 0x007A]]);
  const hindiTtf = makeMinimalSfntWithCmapFormat4([[0x0030, 0x0039], [0x0041, 0x007A], [0x0900, 0x097F]]);
  const garbage = new Uint8Array(128).fill(0x2A);

  const r1 = Appearance.inspectCustomFontBinary(latinOnlyTtf, 'latin.ttf');
  assert.equal(r1.valid, true);
  assert.equal(r1.hasLatin, true);
  assert.equal(r1.hasDevanagari, false);

  const r2 = Appearance.inspectCustomFontBinary(hindiTtf, 'hindi.ttf');
  assert.equal(r2.valid, true);
  assert.equal(r2.hasLatin, true);
  assert.equal(r2.hasDevanagari, true);

  const rBad = Appearance.inspectCustomFontBinary(garbage, 'fake.ttf');
  assert.equal(rBad.valid, false);
});

test('Appearance manager lazy-loads uifonts.css ONLY on non-system selection and keeps settings/backup device-local', async () => {
  const storage = makeFakeStorage();
  const doc = makeFakeDocument();
  const customStore = { save: async () => {}, load: async () => null, remove: async () => true };
  const mgr = Appearance.createAppearanceManager({ storage, documentRef: doc, customFontStore: customStore });

  // System default loads zero UI font stylesheets
  await mgr.applyToDocument();
  assert.equal(doc._links.length, 0);
  assert.equal(doc.documentElement.style.fontSize, '');
  assert.equal(doc.documentElement.style.getProperty('--app-ui-font'), undefined);

  // Set custom scale -> updates root font-size without loading UI fonts CSS
  await mgr.setCustomScale(1.23);
  assert.equal(mgr.load().scaleOverride, 1.25);
  assert.equal(doc.documentElement.style.fontSize, '20px');
  assert.equal(doc._links.length, 0);

  // Select Poppins -> lazy-loads css/uifonts.css and applies font variable
  await mgr.selectFont(Appearance.FONTS.POPPINS_ID);
  assert.equal(doc._links.length, 1);
  assert.equal(doc._links[0].href, 'css/uifonts.css');
  assert.ok(doc.documentElement.style.getProperty('--app-ui-font').includes('UI_Poppins'));

  // Stored strictly under cashmemo.appearance.v1, absent from BusinessProfile & Backup
  assert.ok(storage.getItem(Appearance.STORAGE_KEY));
  const profileJson = JSON.stringify(DB.getBusinessProfile());
  assert.equal(profileJson.includes('scaleOverride'), false);
  assert.equal(profileJson.includes('UI_Poppins'), false);
  const backup = JSON.parse(DB.exportFullBackup());
  assert.equal(JSON.stringify(backup).includes('scaleOverride'), false);
  assert.equal(JSON.stringify(backup).includes('cashmemo.appearance.v1'), false);

  // Filter chips match bundled families accurately
  assert.equal(Appearance.filterIncludedFonts('', 'SERIF').length, 1);
  assert.equal(Appearance.filterIncludedFonts('', 'SERIF')[0].id, 'vesper_libre');
  assert.equal(Appearance.filterIncludedFonts('hind', 'ALL').length, 1);
});
