import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(here, '..', '..');

const DraftStoreMod = require(path.join(WEB_ROOT, 'js', 'draftStore.js'));

function createMockStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); },
    keys() { return Array.from(map.keys()); }
  };
}

test('v4 drafts round-trip: customer_photo_pending saves immediately and bill_payment_confirm debounces', async () => {
  const storage = createMockStorage();
  let now = 1797200000000;
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => now, debounceMs: 35 });

  // customer_photo_pending saveNow is immediate (no wait)
  const savedPhoto = store.saveNow(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING, {
    customerId: 'c_1',
    previewBase64: '/9j/4AAQ',
    showRemoveConfirm: false
  });
  assert.equal(savedPhoto, true);
  assert.deepEqual(store.read(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING), {
    customerId: 'c_1',
    previewBase64: '/9j/4AAQ',
    showRemoveConfirm: false,
    savedAtMs: now
  });

  // showRemoveConfirm=true with empty preview also persists
  now += 200;
  store.saveNow(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING, {
    customerId: 'c_1',
    previewBase64: '',
    showRemoveConfirm: true
  });
  assert.equal(store.read(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING).showRemoveConfirm, true);

  // Neither previewBase64 nor showRemoveConfirm clears the draft
  store.saveNow(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING, {
    customerId: 'c_1',
    previewBase64: '',
    showRemoveConfirm: false
  });
  assert.equal(store.read(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING), null);
  assert.equal(storage.getItem('cashmemo.draft.customer_photo_pending'), null);

  // bill_payment_confirm debounces and preserves pendingPaymentId & amountText
  now += 500;
  store.scheduleSave(DraftStoreMod.KEYS.BILL_PAYMENT_CONFIRM, {
    customerId: 'c_1',
    billId: 'b_1039',
    billNumber: '1039',
    amountText: '200.50',
    pendingPaymentId: 'pay_1797_abc123'
  });
  assert.equal(storage.getItem('cashmemo.draft.bill_payment_confirm'), null);

  await new Promise(resolve => setTimeout(resolve, 60));
  assert.deepEqual(store.read(DraftStoreMod.KEYS.BILL_PAYMENT_CONFIRM), {
    customerId: 'c_1',
    billId: 'b_1039',
    billNumber: '1039',
    amountText: '200.50',
    pendingPaymentId: 'pay_1797_abc123',
    savedAtMs: now
  });
});

test('blank ids return null on read and clear() cancels pending payment writes', async () => {
  const storage = createMockStorage();
  const now = 1797200000000;
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => now, debounceMs: 30 });

  // Blank customerId on customer_photo_pending -> null
  storage.setItem('cashmemo.draft.customer_photo_pending', JSON.stringify({
    customerId: '   ',
    previewBase64: '/9j/4AAQ',
    showRemoveConfirm: false,
    savedAtMs: now
  }));
  assert.equal(store.read(DraftStoreMod.KEYS.CUSTOMER_PHOTO_PENDING), null);
  assert.equal(storage.getItem('cashmemo.draft.customer_photo_pending'), null);

  // Blank billId or pendingPaymentId or customerId on bill_payment_confirm -> null
  for (const bad of [
    { customerId: '', billId: 'b1', pendingPaymentId: 'p1', savedAtMs: now },
    { customerId: 'c1', billId: '', pendingPaymentId: 'p1', savedAtMs: now },
    { customerId: 'c1', billId: 'b1', pendingPaymentId: '  ', savedAtMs: now }
  ]) {
    storage.setItem('cashmemo.draft.bill_payment_confirm', JSON.stringify(bad));
    assert.equal(store.read(DraftStoreMod.KEYS.BILL_PAYMENT_CONFIRM), null);
    assert.equal(storage.getItem('cashmemo.draft.bill_payment_confirm'), null);
  }

  // clear() cancels pending debounced save + flushAll() cannot resurrect it
  store.scheduleSave(DraftStoreMod.KEYS.BILL_PAYMENT_CONFIRM, {
    customerId: 'c_1',
    billId: 'b_1039',
    billNumber: '1039',
    amountText: '580',
    pendingPaymentId: 'pay_cancel_1'
  });
  store.clear(DraftStoreMod.KEYS.BILL_PAYMENT_CONFIRM);
  store.flushAll();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(store.read(DraftStoreMod.KEYS.BILL_PAYMENT_CONFIRM), null);
});

test('expiry, future skew, retired settle_due always null, and purgeExpiredAndCorrupt cleans v4 keys', () => {
  const storage = createMockStorage();
  const now = 1797200000000;
  const store = DraftStoreMod.createDraftStore({ storage, clockMs: () => now });

  // Retired settle_due returns null and gets wiped even if populated manually
  storage.setItem('cashmemo.draft.settle_due', JSON.stringify({
    customerId: 'c_1',
    amountText: '500',
    savedAtMs: now
  }));
  assert.equal(store.readSettleDue(), null);
  assert.equal(storage.getItem('cashmemo.draft.settle_due'), null);

  storage.setItem('cashmemo.draft.settle_due', JSON.stringify({
    customerId: 'c_1',
    savedAtMs: now
  }));
  assert.equal(store.read(DraftStoreMod.KEYS.SETTLE_DUE), null);
  assert.equal(storage.getItem('cashmemo.draft.settle_due'), null);

  // Expiry & skew on v4 keys
  storage.setItem('cashmemo.draft.customer_photo_pending', JSON.stringify({
    customerId: 'c_1',
    previewBase64: '/9j/4AAQ',
    showRemoveConfirm: false,
    savedAtMs: now - DraftStoreMod.EXPIRY_MS - 1
  }));
  storage.setItem('cashmemo.draft.bill_payment_confirm', JSON.stringify({
    customerId: 'c_1',
    billId: 'b1',
    pendingPaymentId: 'p1',
    savedAtMs: now + DraftStoreMod.FUTURE_SKEW_MS + 1
  }));
  store.purgeExpiredAndCorrupt();
  assert.equal(storage.getItem('cashmemo.draft.customer_photo_pending'), null);
  assert.equal(storage.getItem('cashmemo.draft.bill_payment_confirm'), null);

  // Corrupt JSON on both v4 keys + stale settle_due cleared by purgeExpiredAndCorrupt
  storage.setItem('cashmemo.draft.customer_photo_pending', '{broken');
  storage.setItem('cashmemo.draft.bill_payment_confirm', '[]');
  storage.setItem('cashmemo.draft.settle_due', JSON.stringify({ customerId: 'c_1', savedAtMs: now }));
  store.purgeExpiredAndCorrupt();
  assert.equal(storage.keys().length, 0);
});
