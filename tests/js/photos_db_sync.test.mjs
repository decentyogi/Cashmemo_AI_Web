import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');

const MIN_JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);
const MIN_PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
const MIN_JPEG_B64 = Buffer.from(MIN_JPEG).toString('base64');
const MIN_PNG_B64 = Buffer.from(MIN_PNG).toString('base64');

function loadFullBrowserEnv() {
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  };
  const win = {
    localStorage,
    fetch: async () => { throw new TypeError('offline test'); }
  };
  win.window = win;
  win.self = win;
  globalThis.localStorage = localStorage;

  for (const rel of [
    'js/sampleData.js',
    'js/domain.js',
    'js/rollForward.js',
    'js/ledger.js',
    'js/customerPhoto.js',
    'js/customerUtils.js',
    'js/db.js',
    'js/sync/syncModels.js',
    'js/sync/lwwResolver.js',
    'js/sync/syncNumberingCoordinator.js',
    'js/sync/syncStore.js',
    'js/sync/syncEngine.js'
  ]) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    new Function('window', 'self', 'localStorage', 'fetch', src)(win, win, localStorage, win.fetch);
  }
  return { win, store, DB: win.CashmemoDB };
}

test('offline DB customer photos store in cashmemo.customerPhotos, survive edits/legacy backups, clean on delete, and cache 64 LRU', async () => {
  const { win, store, DB } = loadFullBrowserEnv();
  await DB.initDatabase();

  const c1 = await DB.saveCustomer({ id: 'c1', name: 'Asha', phoneNumber: '9000000001' });
  const c2 = await DB.saveCustomer({ id: 'c2', name: 'Bala', phoneNumber: '9000000002' });

  await assert.rejects(() => DB.setCustomerPhoto(c1.id, Uint8Array.from([1, 2, 3])), /Invalid or oversized/);
  const { updatedAt } = await DB.setCustomerPhoto(c1.id, MIN_JPEG);
  assert.ok(updatedAt > 0);

  // Stored under cashmemo.customerPhotos, NOT on customer object
  const storedPhotos = JSON.parse(store.get('cashmemo.customerPhotos'));
  assert.equal(storedPhotos.c1.photoBase64, MIN_JPEG_B64);
  const storedCusts = JSON.parse(store.get('cashmemo_customers_v2'));
  assert.equal('photoBase64' in storedCusts[0], false);

  assert.equal(DB.getCustomerPhotoMetas().c1, updatedAt);
  const got = await DB.getCustomerPhoto('c1');
  assert.equal(got.photoBase64, MIN_JPEG_B64);

  // Editing customer preserves photo
  await DB.saveCustomer({ id: 'c1', name: 'Asha Devi', phoneNumber: '9000000001' });
  assert.equal((await DB.getCustomerPhoto('c1')).photoBase64, MIN_JPEG_B64);

  // Backup export includes photoBase64; legacy restore without field preserves surviving customer photo; replace drops orphans
  await DB.setCustomerPhoto(c2.id, MIN_PNG);
  const exported = JSON.parse(DB.exportFullBackup());
  assert.equal(exported.customers.find(c => c.id === 'c1').photoBase64, MIN_JPEG_B64);
  assert.equal(exported.customers.find(c => c.id === 'c2').photoBase64, MIN_PNG_B64);

  await DB.importFullBackup(JSON.stringify({
    version: 6,
    customers: [{ id: 'c1', name: 'Asha Devi' }],
    bills: [], rates: []
  }), 'replace');
  assert.equal((await DB.getCustomerPhoto('c1')).photoBase64, MIN_JPEG_B64);
  assert.equal(await DB.getCustomerPhoto('c2'), null);

  // Delete customer removes photo
  await DB.deleteCustomer('c1');
  assert.equal(await DB.getCustomerPhoto('c1'), null);

  // 64-entry LRU eviction check via DB.getCustomerPhotoDataUrl + peekCustomerPhotoDataUrl
  for (let i = 1; i <= 65; i++) {
    const cid = `lru_${i}`;
    await DB.saveCustomer({ id: cid, name: `U${i}` });
    await DB.setCustomerPhoto(cid, MIN_JPEG);
    const meta = DB.getCustomerPhotoMetas()[cid];
    const url = await DB.getCustomerPhotoDataUrl(cid, meta);
    assert.ok(url.startsWith('data:image/jpeg;base64,'));
  }
  assert.equal(DB.peekCustomerPhotoDataUrl('lru_1'), null); // evicted on 65th insert
  assert.ok(DB.peekCustomerPhotoDataUrl('lru_65'));
});

test('Central Sync customer photo rules: upload timestamp, remote apply/blank delete/invalid ignore, and JOIN migration', async () => {
  const { win } = loadFullBrowserEnv();
  const Lww = win.CashmemoLwwResolver;
  const Models = win.CashmemoSyncModels;
  const StoreMod = win.CashmemoSyncStore;
  const EngineMod = win.CashmemoSyncEngine;

  // sanitizeCustomerForRemote omits blank/invalid and includes valid
  const omitted = Lww.sanitizeCustomerForRemote({ id: 'c1', name: 'N', photoBase64: 'bad' });
  assert.equal('photoBase64' in omitted, false);
  const attached = Lww.sanitizeCustomerForRemote({ id: 'c1', name: 'N' }, MIN_JPEG_B64);
  assert.equal(attached.photoBase64, MIN_JPEG_B64);

  // Fake remote store with photo test
  const remoteCustomers = new Map();
  let seq = 1;
  const stamp = () => ({ seconds: 1700000100 + (++seq), nanoseconds: 0 });
  const remoteStore = {
    async runTransaction(fn) {
      const tx = {
        getEntityMeta: async (_t, id) => remoteCustomers.get(id) || null,
        setCustomer: async (id, env) => remoteCustomers.set(id, { ...env, serverCursor: stamp() })
      };
      return fn(tx);
    },
    async fetchCounters() { return { nextMemoNo: 1001, nextOrderNo: 101 }; },
    async fetchShopSettings() { return null; },
    async fetchAllClaims() { return []; },
    async fetchAllBills() { return []; },
    async fetchAllCustomers() { return Array.from(remoteCustomers.values()); },
    async fetchAllPlantRates() { return []; },
    async fetchAllPayments() { return []; },
    async fetchAllNotes() { return []; },
    async fetchAllTodos() { return []; },
    isTransientError: () => true
  };

  // Remote customer with different ID and older timestamp vs local customer with newer photo
  remoteCustomers.set('rem_c', {
    id: 'rem_c',
    updatedAt: 2000,
    deviceId: 'phone_1',
    deleted: false,
    data: { id: 'rem_c', name: 'Priya', phoneNumber: '9888877777', createdAt: 1000, photoBase64: MIN_PNG_B64 },
    serverCursor: stamp()
  });

  const localState = {
    settings: { nextMemoNumber: 1001, nextOrderNumber: 101 },
    bills: [], rates: [], payments: [], notes: [], todos: [],
    customers: [{ id: 'loc_c', name: 'Priya', phoneNumber: '9888877777', createdAt: 1000, lastTransactionAt: 1500 }],
    customerPhotos: { loc_c: { photoBase64: MIN_JPEG_B64, updatedAt: 5000 } }
  };

  const syncStore = new StoreMod.SyncStore();
  const engine = new EngineMod.SyncEngine({
    store: syncStore,
    remoteStore,
    adapter: {
      getSnapshot: () => localState,
      applyRemotePatch: (patch) => {
        for (const did of (patch.deletedCustomerIds || [])) {
          localState.customers = localState.customers.filter(c => c.id !== did);
        }
        for (const c of (patch.customers || [])) {
          localState.customers = [c, ...localState.customers.filter(x => x.id !== c.id)];
        }
        for (const did of (patch.deletedCustomerPhotoIds || [])) {
          delete localState.customerPhotos[did];
        }
        for (const p of (patch.customerPhotos || [])) {
          localState.customerPhotos[p.customerId] = { photoBase64: p.photoBase64, updatedAt: p.updatedAt };
        }
      },
      markBillSynced: () => {},
      takeSafetySnapshot: async () => 'snap'
    }
  });

  // JOIN picks local photo (ts=5000 > remote 2000), migrates loc_c -> rem_c, and queues UPSERT
  await engine.runFirstTime(Models.FIRST_TIME_MODE.JOIN);
  assert.equal(localState.customerPhotos.loc_c, undefined);
  assert.equal(localState.customerPhotos.rem_c.photoBase64, MIN_JPEG_B64);

  // Flush outbox pushes MIN_JPEG_B64 with updatedAt >= 5000 to remote rem_c
  syncStore.setSyncEnabled(true);
  await engine.flushOutbox({ canActOnline: true });
  assert.equal(remoteCustomers.get('rem_c').data.photoBase64, MIN_JPEG_B64);
  assert.ok(remoteCustomers.get('rem_c').updatedAt >= 5000);

  // Remote invalid base64 ignores without corrupting local photo
  const newerTs = Math.max(Date.now(), Number(remoteCustomers.get('rem_c').updatedAt || 0)) + 50000;
  engine.applyBatch({
    customers: [{
      id: 'rem_c', updatedAt: newerTs, deviceId: 'phone_2', deleted: false,
      data: { id: 'rem_c', name: 'Priya', phoneNumber: '9888877777', photoBase64: 'not-valid!!!' }
    }]
  });
  assert.equal(localState.customerPhotos.rem_c.photoBase64, MIN_JPEG_B64);

  // Remote blank photoBase64 at newer timestamp deletes local photo
  engine.applyBatch({
    customers: [{
      id: 'rem_c', updatedAt: newerTs + 1000, deviceId: 'phone_2', deleted: false,
      data: { id: 'rem_c', name: 'Priya', phoneNumber: '9888877777' }
    }]
  });
  assert.equal(localState.customerPhotos.rem_c, undefined);
});
