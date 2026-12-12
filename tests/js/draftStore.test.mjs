import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const WEB_ROOT = path.resolve(path.dirname(__filename), '..', '..');

const DraftStoreMod = require(path.join(WEB_ROOT, 'js', 'draftStore.js'));

function createMockStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    keys() { return Array.from(map.keys()); },
    dump() { return Object.fromEntries(map.entries()); }
  };
}

test('DraftStore saves with 500ms debounce, stamps savedAtMs, and supports saveNow & flushAll', async () => {
  const storage = createMockStorage();
  let now = 1700000000000;
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => now, debounceMs: 40 });

  store.scheduleSave(DraftStoreMod.KEYS.EDITOR, { customerName: 'First' });
  store.scheduleSave(DraftStoreMod.KEYS.EDITOR, { customerName: 'Updated Final' });

  // Not written yet before debounce fires
  assert.equal(storage.getItem('cashmemo.draft.editor'), null);

  await new Promise(resolve => setTimeout(resolve, 65));
  const readBack = store.read(DraftStoreMod.KEYS.EDITOR);
  assert.equal(readBack.customerName, 'Updated Final');
  assert.equal(readBack.savedAtMs, now);

  // Pending writes across multiple keys flush synchronously via flushAll()
  now += 500;
  store.scheduleSave(DraftStoreMod.KEYS.NAVIGATION, { activeView: 'history', historyTab: 'orders' });
  store.scheduleSave(DraftStoreMod.KEYS.NOTE_FORM, { title: 'Follow up' });
  store.flushAll();

  assert.equal(store.read(DraftStoreMod.KEYS.NAVIGATION).activeView, 'history');
  assert.equal(store.read(DraftStoreMod.KEYS.NOTE_FORM).title, 'Follow up');

  // saveNow writes immediately
  now += 100;
  store.saveNow(DraftStoreMod.KEYS.TODO_FORM, { title: 'Water roses' });
  assert.equal(store.read(DraftStoreMod.KEYS.TODO_FORM).title, 'Water roses');
});

test('Clearing a scheduled draft prevents flushAll or debounce timer from resurrecting it', async () => {
  const storage = createMockStorage();
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => 1700000000000, debounceMs: 30 });

  store.scheduleSave(DraftStoreMod.KEYS.CUSTOMER_FORM, { name: 'Transient', phone: '9000000000' });
  store.clear(DraftStoreMod.KEYS.CUSTOMER_FORM);
  store.flushAll();

  assert.equal(store.read(DraftStoreMod.KEYS.CUSTOMER_FORM), null);
  assert.equal(storage.getItem('cashmemo.draft.customer_form'), null);

  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(store.read(DraftStoreMod.KEYS.CUSTOMER_FORM), null);
});

test('DraftStore deletes unparsable JSON, expired (>30d), and future-skewed (>+7d) drafts on read/purge', () => {
  const storage = createMockStorage();
  let now = 1700000000000;
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => now });

  storage.setItem('cashmemo.draft.editor', '{corrupt json');
  storage.setItem('cashmemo.draft.navigation', JSON.stringify({ activeView: 'ledger', savedAtMs: 0 }));
  storage.setItem('cashmemo.draft.customer_form', JSON.stringify({
    name: 'Old',
    savedAtMs: now - DraftStoreMod.EXPIRY_MS - 1000
  }));
  storage.setItem('cashmemo.draft.plant_rate_form', JSON.stringify({
    name: 'Future Skew',
    savedAtMs: now + DraftStoreMod.FUTURE_SKEW_MS + 1000
  }));
  storage.setItem('cashmemo.draft.note_form', JSON.stringify({
    title: 'Fresh Valid Note',
    savedAtMs: now - 1000
  }));

  store.purgeExpiredAndCorrupt();

  assert.equal(storage.getItem('cashmemo.draft.editor'), null);
  assert.equal(storage.getItem('cashmemo.draft.navigation'), null);
  assert.equal(storage.getItem('cashmemo.draft.customer_form'), null);
  assert.equal(storage.getItem('cashmemo.draft.plant_rate_form'), null);
  assert.equal(store.read(DraftStoreMod.KEYS.NOTE_FORM).title, 'Fresh Valid Note');
});

test('Settings draft explicitly strips API keys and passwords', () => {
  const storage = createMockStorage();
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => 1700000000000 });

  store.saveNow(DraftStoreMod.KEYS.SETTINGS_FORM, {
    shopNameEnglish: 'Vishal Nursery',
    geminiApiKey: 'AIzaSecretShouldNotSave',
    firebaseConfig: { apiKey: 'secret' },
    customToken: 'tok123',
    gstin: '10ABCDE1234F1Z5'
  });

  const restored = store.read(DraftStoreMod.KEYS.SETTINGS_FORM);
  assert.equal(restored.shopNameEnglish, 'Vishal Nursery');
  assert.equal(restored.gstin, '10ABCDE1234F1Z5');
  assert.equal('geminiApiKey' in restored, false);
  assert.equal('firebaseConfig' in restored, false);
  assert.equal('customToken' in restored, false);
});

test('hasEditorUserContent detects meaningful changes while ignoring blank default memo', () => {
  const blank = {
    memoType: 'CASH',
    customerName: '',
    customerMobile: '',
    customerAddress: '',
    dueDate: '',
    items: [{ description: '', quantity: 1, rate: '' }],
    discount: 0,
    taxPercentage: 5,
    previousDues: 0,
    paidAmount: 0,
    hasCustomPayment: false,
    notes: '',
    numberTouchedByUser: false,
    isWholesale: false
  };
  assert.equal(DraftStoreMod.hasEditorUserContent(blank, 5), false);
  assert.equal(DraftStoreMod.hasEditorUserContent({ ...blank, customerName: 'Ramesh' }, 5), true);
  assert.equal(DraftStoreMod.hasEditorUserContent({ ...blank, isWholesale: true }, 5), true);
  assert.equal(DraftStoreMod.hasEditorUserContent({ ...blank, memoType: 'ORDER' }, 5), true);
  assert.equal(DraftStoreMod.hasEditorUserContent({
    ...blank,
    items: [{ description: 'Rose', quantity: 1, rate: '' }]
  }, 5), true);
});
