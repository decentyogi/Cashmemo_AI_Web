/**
 * Firebase Auth + Cloud Firestore adapter backed by bundled vendor/firebase-sync.bundle.js.
 * Zero CDN dependencies. Firestore persistent disk cache is explicitly disabled
 * via memoryLocalCache() so local Flask JSON + localStorage remains sole offline source of truth.
 * Mirrors FirestoreRemoteStore.kt + FirestoreMapConverter.kt + SyncAuthAndNetwork.kt.
 */
(function (root) {
  'use strict';

  const Models = root.CashmemoSyncModels || (typeof require === 'function' ? require('./syncModels.js') : null);
  const Lww = root.CashmemoLwwResolver || (typeof require === 'function' ? require('./lwwResolver.js') : null);

  function mapAuthError(err) {
    const code = String(err?.code || '');
    if (code === 'auth/user-not-found' || code === 'auth/user-disabled') {
      return 'Account not found or disabled. Check the Firebase Auth user.';
    }
    if (code === 'auth/wrong-password' || code === 'auth/invalid-credential' || code === 'auth/invalid-login-credentials') {
      return 'Incorrect email or password.';
    }
    if (code === 'auth/too-many-requests') {
      return 'Too many sign-in attempts. Please wait a minute and try again.';
    }
    if (code === 'auth/network-request-failed') {
      return 'No internet connection. Connect to the internet and try again.';
    }
    if (code === 'auth/invalid-email') {
      return 'Enter a valid email address.';
    }
    return String(err?.message || '').trim() || 'Sign-in failed. Please try again.';
  }

  function mapFirestoreError(err) {
    const code = String(err?.code || '');
    if (code === 'permission-denied') {
      return 'Firebase permission denied. Check Firestore security rules or sign in with the shop account.';
    }
    if (code === 'unauthenticated') {
      return 'Session expired. Please sign in again under Settings -> Central sync.';
    }
    if (code === 'resource-exhausted') {
      return 'Firebase daily quota reached. Changes remain safe locally and will sync later.';
    }
    if (code === 'unavailable' || code === 'deadline-exceeded') {
      return 'Cannot reach Firebase right now. Changes are saved offline.';
    }
    return String(err?.message || '').trim() || 'Sync failed. Changes remain saved locally.';
  }

  function isTransientError(err) {
    const code = String(err?.code || '');
    if (['unavailable', 'deadline-exceeded', 'aborted', 'internal', 'cancelled'].includes(code)) {
      return true;
    }
    const msg = String(err?.message || '').toLowerCase();
    return msg.includes('network') || msg.includes('offline') || msg.includes('fetch');
  }

  function collectionPathForType(entityType) {
    switch (entityType) {
      case 'BILL': return 'bills';
      case 'CUSTOMER': return 'customers';
      case 'PLANT_RATE': return 'plantRates';
      case 'PAYMENT': return 'payments';
      case 'NOTE': return 'notes';
      case 'TODO': return 'todos';
      case 'SETTINGS': return 'settings';
      default: return String(entityType || '').toLowerCase();
    }
  }

  function normalizeFirestoreValue(val) {
    if (val == null) return val;
    if (typeof val.toDate === 'function') {
      return val.toDate().getTime();
    }
    if (Array.isArray(val)) {
      return val.map(v => normalizeFirestoreValue(v));
    }
    if (typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        out[k] = normalizeFirestoreValue(v);
      }
      return out;
    }
    return val;
  }

  function envelopeFromSnap(snap, sanitizeFn = null) {
    if (!snap || !snap.exists()) return null;
    const raw = snap.data() || {};
    const deleted = Boolean(raw.deleted);
    const deletedAt = Number(normalizeFirestoreValue(raw.deletedAt)) || 0;
    const updatedAt = Number(normalizeFirestoreValue(raw.updatedAt)) || 0;
    const deviceId = String(raw.deviceId || '');
    const hasPendingWrites = Boolean(snap.metadata && snap.metadata.hasPendingWrites);
    const ts = raw.serverUpdatedAt;
    const serverCursor = ts && typeof ts.seconds === 'number'
      ? { seconds: ts.seconds, nanoseconds: Number(ts.nanoseconds) || 0 }
      : null;

    let data = null;
    if (!deleted) {
      data = {};
      for (const [k, v] of Object.entries(raw)) {
        if (k === 'serverUpdatedAt' || k === 'deleted' || k === 'deletedAt' || k === 'deviceId') continue;
        data[k] = normalizeFirestoreValue(v);
      }
      if (!data.id) data.id = snap.id;
      if (sanitizeFn) data = sanitizeFn(data);
    }

    return {
      id: snap.id,
      data,
      updatedAt,
      deleted,
      deletedAt,
      deviceId,
      serverCursor,
      hasPendingWrites
    };
  }

  function metaFromSnap(snap) {
    if (!snap || !snap.exists()) return null;
    const raw = snap.data() || {};
    const deleted = Boolean(raw.deleted);
    const deletedAt = Number(normalizeFirestoreValue(raw.deletedAt)) || 0;
    const updatedAt = Number(normalizeFirestoreValue(raw.updatedAt)) || 0;
    const deviceId = String(raw.deviceId || '');
    const ts = raw.serverUpdatedAt;
    const serverCursor = ts && typeof ts.seconds === 'number'
      ? { seconds: ts.seconds, nanoseconds: Number(ts.nanoseconds) || 0 }
      : null;
    return {
      id: snap.id,
      data: deleted ? null : true,
      updatedAt,
      deleted,
      deletedAt,
      deviceId,
      serverCursor,
      hasPendingWrites: Boolean(snap.metadata && snap.metadata.hasPendingWrites)
    };
  }

  function dtoToFirestoreMap(sdk, dto, updatedAt, deviceId) {
    const clean = {};
    for (const [k, v] of Object.entries(dto || {})) {
      if (v === undefined) continue;
      clean[k] = v;
    }
    return {
      ...clean,
      updatedAt: Number(updatedAt) || Date.now(),
      deleted: false,
      deletedAt: 0,
      deviceId: String(deviceId || ''),
      serverUpdatedAt: sdk.serverTimestamp()
    };
  }

  function tombstoneToMap(sdk, id, deletedAt, deviceId) {
    const ts = Number(deletedAt) || Date.now();
    return {
      id: String(id),
      updatedAt: ts,
      deleted: true,
      deletedAt: ts,
      deviceId: String(deviceId || ''),
      serverUpdatedAt: sdk.serverTimestamp()
    };
  }

  function claimFromSnap(snap) {
    if (!snap || !snap.exists()) return null;
    const d = snap.data() || {};
    const billId = String(d.billId || '');
    if (!billId) return null;
    const series = d.series === Models.NUMBER_SERIES.ORDER ? Models.NUMBER_SERIES.ORDER : Models.NUMBER_SERIES.CASH;
    const number = Number(d.number) || 0;
    if (number <= 0) return null;
    const deviceId = String(d.deviceId || '');
    const claimedAtMillis = Number(normalizeFirestoreValue(d.claimedAt)) || 0;
    return { billId, series, number, deviceId, claimedAtMillis };
  }

  function countersFromSnap(snap) {
    if (!snap || !snap.exists()) return null;
    const d = snap.data() || {};
    return {
      nextMemoNo: Math.max(1, Number(d.nextMemoNo) || 1001),
      nextOrderNo: Math.max(1, Number(d.nextOrderNo) || 101)
    };
  }

  class FirestoreRemoteStore {
    constructor(sdk = root.CashmemoFirebaseSdk) {
      this.sdk = sdk;
      this.app = null;
      this.auth = null;
      this.db = null;
      this._configKey = '';
      this._unsubAuth = null;
    }

    ensureInitialized(config) {
      if (!this.sdk) {
        throw new Error('Bundled Firebase SDK not loaded.');
      }
      if (!config || !config.apiKey || !config.projectId) {
        throw new Error('Firebase Web Config is not configured yet.');
      }
      const key = `${config.projectId}:${config.apiKey}:${config.appId || ''}`;
      if (this.app && this._configKey === key && this.db && this.auth) {
        return { app: this.app, auth: this.auth, db: this.db };
      }

      const appName = `cashmemo_central_sync_${key}`;
      const existing = (this.sdk.getApps() || []).find(a => a.name === appName);
      this.app = existing || this.sdk.initializeApp(config, appName);
      this.auth = this.sdk.getAuth(this.app);
      if (this.sdk.initializeFirestore) {
        try {
          this.db = this.sdk.initializeFirestore(this.app, {
            localCache: this.sdk.memoryLocalCache()
          });
        } catch (_e) {
          this.db = this.sdk.getFirestore(this.app);
        }
      } else {
        this.db = this.sdk.getFirestore(this.app);
      }
      this._configKey = key;
      return { app: this.app, auth: this.auth, db: this.db };
    }

    async dispose() {
      if (this._unsubAuth) {
        try { this._unsubAuth(); } catch (_e) {}
        this._unsubAuth = null;
      }
      if (this.db && this.sdk?.terminate) {
        try { await this.sdk.terminate(this.db); } catch (_e) {}
      }
      if (this.app && this.sdk?.deleteApp) {
        try { await this.sdk.deleteApp(this.app); } catch (_e) {}
      }
      this.app = null;
      this.auth = null;
      this.db = null;
      this._configKey = '';
    }

    subscribeAuth(onChange) {
      if (!this.auth || !this.sdk) return () => {};
      if (this._unsubAuth) {
        try { this._unsubAuth(); } catch (_e) {}
      }
      this._unsubAuth = this.sdk.onAuthStateChanged(this.auth, (user) => {
        if (!user) {
          onChange({ kind: 'SIGNED_OUT', email: '' });
        } else {
          onChange({ kind: 'SIGNED_IN', email: String(user.email || user.uid || '') });
        }
      });
      return this._unsubAuth;
    }

    isSignedIn() {
      return Boolean(this.auth && this.auth.currentUser);
    }

    currentEmail() {
      return String(this.auth?.currentUser?.email || '');
    }

    async signIn(email, password) {
      const cleanEmail = String(email || '').trim();
      if (!cleanEmail || !password) {
        throw new Error('Enter both email and password.');
      }
      if (!this.auth) throw new Error('Configure Firebase Web App config first.');
      try {
        const cred = await this.sdk.signInWithEmailAndPassword(this.auth, cleanEmail, password);
        return String(cred?.user?.email || cleanEmail);
      } catch (err) {
        throw new Error(mapAuthError(err));
      }
    }

    async signOut() {
      if (this.auth) {
        await this.sdk.signOut(this.auth);
      }
    }

    _ref(collPath, docId) {
      return this.sdk.doc(this.db, collPath, String(docId));
    }

    async runTransaction(fn) {
      const sdk = this.sdk;
      const db = this.db;
      return sdk.runTransaction(db, async (tx) => {
        const wrapper = {
          getCounters: async () => countersFromSnap(await tx.get(sdk.doc(db, 'meta', 'counters'))),
          getBill: async (id) => envelopeFromSnap(await tx.get(sdk.doc(db, 'bills', String(id)))),
          getClaim: async (series, number) => claimFromSnap(await tx.get(sdk.doc(db, 'claims', Models.claimDocId(series, number)))),
          getEntityMeta: async (entityType, docId) => {
            const ref = entityType === 'SETTINGS'
              ? sdk.doc(db, 'settings', 'shop')
              : sdk.doc(db, collectionPathForType(entityType), String(docId));
            return metaFromSnap(await tx.get(ref));
          },
          setCounters: (counters) => {
            tx.set(sdk.doc(db, 'meta', 'counters'), {
              nextMemoNo: Number(counters.nextMemoNo) || 1001,
              nextOrderNo: Number(counters.nextOrderNo) || 101,
              serverUpdatedAt: sdk.serverTimestamp()
            });
          },
          setClaim: (claim) => {
            const docId = Models.claimDocId(claim.series, claim.number);
            tx.set(sdk.doc(db, 'claims', docId), {
              billId: String(claim.billId),
              series: String(claim.series),
              number: Number(claim.number),
              deviceId: String(claim.deviceId || ''),
              claimedAt: sdk.serverTimestamp()
            });
          },
          setBill: (id, env) => {
            const ref = sdk.doc(db, 'bills', String(id));
            if (env.deleted || !env.data) tx.set(ref, tombstoneToMap(sdk, id, env.deletedAt || env.updatedAt, env.deviceId));
            else tx.set(ref, dtoToFirestoreMap(sdk, env.data, env.updatedAt, env.deviceId));
          },
          setCustomer: (id, env) => {
            const ref = sdk.doc(db, 'customers', String(id));
            if (env.deleted || !env.data) tx.set(ref, tombstoneToMap(sdk, id, env.deletedAt || env.updatedAt, env.deviceId));
            else tx.set(ref, dtoToFirestoreMap(sdk, Lww.sanitizeCustomerForRemote(env.data), env.updatedAt, env.deviceId));
          },
          setPlantRate: (id, env) => {
            const ref = sdk.doc(db, 'plantRates', String(id));
            if (env.deleted || !env.data) tx.set(ref, tombstoneToMap(sdk, id, env.deletedAt || env.updatedAt, env.deviceId));
            else tx.set(ref, dtoToFirestoreMap(sdk, env.data, env.updatedAt, env.deviceId));
          },
          setPayment: (id, env) => {
            const ref = sdk.doc(db, 'payments', String(id));
            if (env.deleted || !env.data) tx.set(ref, tombstoneToMap(sdk, id, env.deletedAt || env.updatedAt, env.deviceId));
            else tx.set(ref, dtoToFirestoreMap(sdk, env.data, env.updatedAt, env.deviceId));
          },
          setNote: (id, env) => {
            const ref = sdk.doc(db, 'notes', String(id));
            if (env.deleted || !env.data) tx.set(ref, tombstoneToMap(sdk, id, env.deletedAt || env.updatedAt, env.deviceId));
            else tx.set(ref, dtoToFirestoreMap(sdk, env.data, env.updatedAt, env.deviceId));
          },
          setTodo: (id, env) => {
            const ref = sdk.doc(db, 'todos', String(id));
            if (env.deleted || !env.data) tx.set(ref, tombstoneToMap(sdk, id, env.deletedAt || env.updatedAt, env.deviceId));
            else tx.set(ref, dtoToFirestoreMap(sdk, env.data, env.updatedAt, env.deviceId));
          },
          setShopSettings: (env) => {
            tx.set(sdk.doc(db, 'settings', 'shop'), dtoToFirestoreMap(sdk, env.data, env.updatedAt, env.deviceId));
          },
          setDeletedTombstone: (entityType, docId, deletedAt, deviceId) => {
            const ref = sdk.doc(db, collectionPathForType(entityType), String(docId));
            tx.set(ref, tombstoneToMap(sdk, docId, deletedAt, deviceId));
          }
        };
        return fn(wrapper);
      });
    }

    async commitBatchChunked(ops, chunkSize = 450) {
      if (!ops || ops.length === 0) return;
      const sdk = this.sdk;
      const db = this.db;
      const safe = Math.max(1, Math.min(450, Number(chunkSize) || 450));
      for (let i = 0; i < ops.length; i += safe) {
        const chunk = ops.slice(i, i + safe);
        const batch = sdk.writeBatch(db);
        for (const op of chunk) {
          switch (op.kind) {
            case 'SetBill': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'bills', e.id), e.deleted ? tombstoneToMap(sdk, e.id, e.deletedAt || e.updatedAt, e.deviceId) : dtoToFirestoreMap(sdk, e.data, e.updatedAt, e.deviceId));
              break;
            }
            case 'SetClaim': {
              const c = op.claim;
              batch.set(sdk.doc(db, 'claims', Models.claimDocId(c.series, c.number)), {
                billId: String(c.billId),
                series: String(c.series),
                number: Number(c.number),
                deviceId: String(c.deviceId || ''),
                claimedAt: sdk.serverTimestamp()
              });
              break;
            }
            case 'SetCounters':
              batch.set(sdk.doc(db, 'meta', 'counters'), {
                nextMemoNo: Number(op.counters.nextMemoNo) || 1001,
                nextOrderNo: Number(op.counters.nextOrderNo) || 101,
                serverUpdatedAt: sdk.serverTimestamp()
              });
              break;
            case 'SetCustomer': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'customers', e.id), e.deleted ? tombstoneToMap(sdk, e.id, e.deletedAt || e.updatedAt, e.deviceId) : dtoToFirestoreMap(sdk, Lww.sanitizeCustomerForRemote(e.data), e.updatedAt, e.deviceId));
              break;
            }
            case 'SetPlantRate': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'plantRates', e.id), e.deleted ? tombstoneToMap(sdk, e.id, e.deletedAt || e.updatedAt, e.deviceId) : dtoToFirestoreMap(sdk, e.data, e.updatedAt, e.deviceId));
              break;
            }
            case 'SetPayment': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'payments', e.id), e.deleted ? tombstoneToMap(sdk, e.id, e.deletedAt || e.updatedAt, e.deviceId) : dtoToFirestoreMap(sdk, e.data, e.updatedAt, e.deviceId));
              break;
            }
            case 'SetNote': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'notes', e.id), e.deleted ? tombstoneToMap(sdk, e.id, e.deletedAt || e.updatedAt, e.deviceId) : dtoToFirestoreMap(sdk, e.data, e.updatedAt, e.deviceId));
              break;
            }
            case 'SetTodo': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'todos', e.id), e.deleted ? tombstoneToMap(sdk, e.id, e.deletedAt || e.updatedAt, e.deviceId) : dtoToFirestoreMap(sdk, e.data, e.updatedAt, e.deviceId));
              break;
            }
            case 'SetShopSettings': {
              const e = op.envelope;
              batch.set(sdk.doc(db, 'settings', 'shop'), dtoToFirestoreMap(sdk, e.data, e.updatedAt, e.deviceId));
              break;
            }
          }
        }
        await batch.commit();
      }
    }

    async fetchCounters() {
      const snap = await this.sdk.getDocFromServer(this.sdk.doc(this.db, 'meta', 'counters'));
      return countersFromSnap(snap);
    }

    async fetchShopSettings() {
      const snap = await this.sdk.getDocFromServer(this.sdk.doc(this.db, 'settings', 'shop'));
      return envelopeFromSnap(snap);
    }

    async fetchClaim(series, number) {
      const snap = await this.sdk.getDocFromServer(this.sdk.doc(this.db, 'claims', Models.claimDocId(series, number)));
      return claimFromSnap(snap);
    }

    async fetchBillById(billId) {
      const snap = await this.sdk.getDocFromServer(this.sdk.doc(this.db, 'bills', String(billId)));
      return envelopeFromSnap(snap);
    }

    async fetchAllClaims() {
      const snap = await this.sdk.getDocsFromServer(this.sdk.collection(this.db, 'claims'));
      return snap.docs.map(d => claimFromSnap(d)).filter(Boolean);
    }

    async _fetchAll(collPath, includeDeleted) {
      const snap = await this.sdk.getDocsFromServer(this.sdk.collection(this.db, collPath));
      return snap.docs
        .map(d => envelopeFromSnap(d))
        .filter(env => env && (includeDeleted || !env.deleted));
    }

    fetchAllBills(includeDeleted = false) { return this._fetchAll('bills', includeDeleted); }
    fetchAllCustomers(includeDeleted = false) { return this._fetchAll('customers', includeDeleted); }
    fetchAllPlantRates(includeDeleted = false) { return this._fetchAll('plantRates', includeDeleted); }
    fetchAllPayments(includeDeleted = false) { return this._fetchAll('payments', includeDeleted); }
    fetchAllNotes(includeDeleted = false) { return this._fetchAll('notes', includeDeleted); }
    fetchAllTodos(includeDeleted = false) { return this._fetchAll('todos', includeDeleted); }

    _buildCursorQuery(collPath, cursor) {
      const base = this.sdk.collection(this.db, collPath);
      if (Models.isZeroCursor(cursor)) {
        return base;
      }
      const ts = new this.sdk.Timestamp(Number(cursor.seconds) || 0, Number(cursor.nanoseconds) || 0);
      return this.sdk.query(
        base,
        this.sdk.where('serverUpdatedAt', '>', ts),
        this.sdk.orderBy('serverUpdatedAt', 'asc')
      );
    }

    async fetchChangesSince(entityType, cursor) {
      const q = this._buildCursorQuery(collectionPathForType(entityType), cursor);
      const snap = await this.sdk.getDocsFromServer(q);
      return snap.docs.map(d => envelopeFromSnap(d)).filter(Boolean);
    }

    startForegroundListeners(cursors, callbacks) {
      const sdk = this.sdk;
      const db = this.db;
      const unsubs = [];

      const attach = (entityType, onBatch) => {
        const q = this._buildCursorQuery(collectionPathForType(entityType), cursors?.[entityType]);
        const unsub = sdk.onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
          const items = [];
          snap.docChanges().forEach((chg) => {
            if (chg.type === 'removed') return;
            const docSnap = chg.doc;
            if (docSnap.metadata && docSnap.metadata.hasPendingWrites) return;
            const env = envelopeFromSnap(docSnap);
            if (env && env.serverCursor) items.push(env);
          });
          if (items.length > 0 && onBatch) onBatch(items);
        }, (err) => {
          if (callbacks.onError) callbacks.onError(err);
        });
        unsubs.push(unsub);
      };

      attach('BILL', callbacks.onBills);
      attach('CUSTOMER', callbacks.onCustomers);
      attach('PLANT_RATE', callbacks.onPlantRates);
      attach('PAYMENT', callbacks.onPayments);
      attach('NOTE', callbacks.onNotes);
      attach('TODO', callbacks.onTodos);

      unsubs.push(sdk.onSnapshot(sdk.doc(db, 'settings', 'shop'), { includeMetadataChanges: true }, (snap) => {
        if (snap && (!snap.metadata || !snap.metadata.hasPendingWrites)) {
          const env = envelopeFromSnap(snap);
          if (env && env.serverCursor && callbacks.onShopSettings) {
            callbacks.onShopSettings(env);
          }
        }
      }, (err) => {
        if (callbacks.onError) callbacks.onError(err);
      }));

      unsubs.push(sdk.onSnapshot(sdk.doc(db, 'meta', 'counters'), { includeMetadataChanges: true }, (snap) => {
        if (snap && (!snap.metadata || !snap.metadata.hasPendingWrites)) {
          const c = countersFromSnap(snap);
          if (c && callbacks.onCounters) callbacks.onCounters(c);
        }
      }, (err) => {
        if (callbacks.onError) callbacks.onError(err);
      }));

      return {
        remove() {
          while (unsubs.length > 0) {
            const fn = unsubs.pop();
            try { fn(); } catch (_e) {}
          }
        }
      };
    }

    mapFirestoreError(err) {
      return mapFirestoreError(err);
    }

    isTransientError(err) {
      return isTransientError(err);
    }
  }

  const exported = {
    FirestoreRemoteStore,
    mapAuthError,
    mapFirestoreError,
    isTransientError,
    envelopeFromSnap,
    countersFromSnap,
    claimFromSnap
  };

  root.CashmemoFirestoreRemoteStore = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
