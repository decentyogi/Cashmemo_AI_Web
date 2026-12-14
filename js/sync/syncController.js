/**
 * Browser SyncController orchestrating Firebase Central Sync alongside CashmemoDB.
 * Disabled by default (syncEnabled = false). When off, performs zero network/Firebase operations.
 * Mirrors data/sync/SyncController.kt.
 */
(function (window) {
  'use strict';

  const Models = window.CashmemoSyncModels;
  const StoreMod = window.CashmemoSyncStore;
  const EngineMod = window.CashmemoSyncEngine;
  const RemoteMod = window.CashmemoFirestoreRemoteStore;
  const UiHelpers = window.CashmemoSyncUiHelpers;
  const Domain = window.CashmemoDomain;

  const store = new StoreMod.SyncStore();
  const remoteStore = new RemoteMod.FirestoreRemoteStore(window.CashmemoFirebaseSdk);

  let uiSubscribers = new Set();
  let remoteEventSubscribers = new Set();
  let dataChangedSubscribers = new Set();
  let listenerHandle = null;
  let retryTimer = null;
  let consecutiveFailures = 0;
  let fatalSyncError = '';
  let initialized = false;
  let startedOrchestration = false;

  let runtime = {
    auth: { kind: 'SIGNED_OUT', email: '' },
    connection: (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'OFFLINE' : 'ONLINE',
    status: { kind: 'OFF' },
    isSigningIn: false,
    signInError: '',
    isManualSyncing: false,
    isLoadingDryRun: false,
    dryRunError: '',
    dryRun: null,
    isRunningFirstTime: false,
    firstTimeError: '',
    firstTimeSummary: null,
    showFirstTimeModal: false,
    conflicts: []
  };

  function buildAdapter(DB) {
    return {
      getSnapshot() {
        return {
          settings: DB.getBusinessProfile(),
          bills: DB.getAllMemos({ raw: true }),
          customers: DB.getAllCustomers(),
          customerPhotos: DB.exportLocalPhotosMap ? DB.exportLocalPhotosMap() : {},
          rates: DB.getAllRates(),
          payments: DB.getAllPayments(),
          notes: DB.getAllNotes(),
          todos: DB.getAllTodos()
        };
      },
      applyRemotePatch(patch) {
        DB.applyRemoteStatePatch(patch);
        notifyDataChanged();
      },
      markBillSynced(billId, newNumberStr, isSynced) {
        DB.markBillSyncedState(billId, newNumberStr, isSynced);
      },
      async takeSafetySnapshot() {
        try {
          if (DB.exportFullBackup) {
            localStorage.setItem('cashmemo_pre_sync_join_snapshot_v1', DB.exportFullBackup());
          }
        } catch (_e) {}
        if (DB.getConnectionStatus && DB.getConnectionStatus().isBackendOnline) {
          try {
            const res = await fetch('/api/snapshot', { method: 'POST' });
            if (res.ok) {
              const j = await res.json();
              return j.snapshotDir || 'Server snapshot saved';
            }
          } catch (_e) {}
        }
        return 'Browser safety snapshot saved';
      }
    };
  }

  let engine = null;

  function ensureEngine() {
    if (!engine && window.CashmemoDB) {
      engine = new EngineMod.SyncEngine({
        store,
        remoteStore,
        adapter: buildAdapter(window.CashmemoDB)
      });
    }
    return engine;
  }

  function isVisibleForeground() {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
  }

  function isOnline() {
    return runtime.connection === 'ONLINE';
  }

  function canActOnline() {
    const s = store.getState();
    return Boolean(
      s.syncEnabled &&
      s.firebaseConfig &&
      runtime.auth.kind === 'SIGNED_IN' &&
      isOnline() &&
      !fatalSyncError
    );
  }

  function refreshDerivedUiState() {
    const DB = window.CashmemoDB;
    const s = store.getState();
    const outbox = store.getOutbox();
    const pendingCount = outbox.length;
    const bills = DB ? DB.getAllMemos({ raw: true }) : [];
    const settings = DB ? DB.getBusinessProfile() : { nextMemoNumber: 1001, nextOrderNumber: 101 };
    const liveCounters = {
      nextMemoNo: Math.max(s.mirroredCounters.nextMemoNo, Number(settings.nextMemoNumber) || 1001),
      nextOrderNo: Math.max(s.mirroredCounters.nextOrderNo, Number(settings.nextOrderNumber) || 101)
    };
    runtime.conflicts = store.getConflictBills(bills, liveCounters, bills);

    if (!s.syncEnabled) {
      runtime.status = { kind: 'OFF' };
    } else if (!s.firebaseConfig) {
      runtime.status = { kind: 'NEEDS_ATTENTION', reason: 'Add Firebase Web Config in Settings -> Central sync' };
    } else if (runtime.auth.kind !== 'SIGNED_IN') {
      runtime.status = { kind: 'NEEDS_ATTENTION', reason: runtime.auth.kind === 'ERROR' ? runtime.signInError : 'Sign in to sync' };
    } else if (!isOnline()) {
      runtime.status = { kind: 'NEEDS_ATTENTION', reason: 'Offline — changes saved locally' };
    } else if (fatalSyncError) {
      runtime.status = { kind: 'NEEDS_ATTENTION', reason: fatalSyncError };
    } else if (pendingCount > 0) {
      runtime.status = { kind: 'SYNCING', pendingCount };
    } else if (s.lastSyncAt > 0 || listenerHandle) {
      runtime.status = { kind: 'SYNCED', lastSyncAt: s.lastSyncAt };
    } else {
      runtime.status = { kind: 'CONNECTING' };
    }
  }

  function getUiState() {
    const DB = window.CashmemoDB;
    const s = store.getState();
    const bills = DB ? DB.getAllMemos({ raw: true }) : [];
    const settings = DB ? DB.getBusinessProfile() : { nextMemoNumber: 1001, nextOrderNumber: 101 };
    const outbox = store.getOutbox();

    return {
      syncEnabled: Boolean(s.syncEnabled),
      hasFirebaseConfig: Boolean(s.firebaseConfig && s.firebaseConfig.projectId),
      firebaseConfig: s.firebaseConfig,
      firebaseProjectId: String(s.firebaseConfig?.projectId || ''),
      initialSetupDone: Boolean(s.initialSetupDone),
      deviceId: s.deviceId,
      auth: { ...runtime.auth },
      connection: runtime.connection,
      status: { ...runtime.status },
      pendingCount: outbox.length,
      lastSyncAt: Number(s.lastSyncAt) || 0,
      isSigningIn: runtime.isSigningIn,
      signInError: runtime.signInError,
      isManualSyncing: runtime.isManualSyncing,
      isLoadingDryRun: runtime.isLoadingDryRun,
      dryRunError: runtime.dryRunError,
      dryRun: runtime.dryRun,
      isRunningFirstTime: runtime.isRunningFirstTime,
      firstTimeError: runtime.firstTimeError,
      firstTimeSummary: runtime.firstTimeSummary,
      showFirstTimeModal: runtime.showFirstTimeModal,
      conflicts: runtime.conflicts,
      liveNextMemoNumber: Math.max(s.mirroredCounters.nextMemoNo, Number(settings.nextMemoNumber) || 1001),
      liveNextOrderNumber: Math.max(s.mirroredCounters.nextOrderNo, Number(settings.nextOrderNumber) || 101),
      billMetaById: s.syncEnabled ? store.getBillSyncMetaUiMap(bills) : {}
    };
  }

  function notifyUi() {
    refreshDerivedUiState();
    const snapshot = getUiState();
    uiSubscribers.forEach(cb => {
      try { cb(snapshot); } catch (_e) {}
    });
  }

  function notifyRemoteEvents(events) {
    if (!events || events.length === 0) return;
    remoteEventSubscribers.forEach(cb => {
      events.forEach(ev => {
        try { cb(ev); } catch (_e) {}
      });
    });
  }

  function notifyDataChanged() {
    dataChangedSubscribers.forEach(cb => {
      try { cb(); } catch (_e) {}
    });
  }

  function stopListeners() {
    if (listenerHandle) {
      try { listenerHandle.remove(); } catch (_e) {}
      listenerHandle = null;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function attachListenersIfEligible() {
    if (!canActOnline() || !isVisibleForeground()) return;
    const eng = ensureEngine();
    if (!eng) return;
    if (listenerHandle) return;
    const cursors = store.getCursors();
    listenerHandle = remoteStore.startForegroundListeners(cursors, {
      onBills: (batch) => {
        const res = eng.applyBatch({ bills: batch });
        store.setLastSyncAt(Date.now());
        notifyRemoteEvents(res.billEvents);
        notifyUi();
      },
      onCustomers: (batch) => {
        eng.applyBatch({ customers: batch });
        store.setLastSyncAt(Date.now());
        notifyUi();
      },
      onPlantRates: (batch) => {
        eng.applyBatch({ plantRates: batch });
        store.setLastSyncAt(Date.now());
        notifyUi();
      },
      onPayments: (batch) => {
        eng.applyBatch({ payments: batch });
        store.setLastSyncAt(Date.now());
        notifyUi();
      },
      onNotes: (batch) => {
        eng.applyBatch({ notes: batch });
        store.setLastSyncAt(Date.now());
        notifyUi();
      },
      onTodos: (batch) => {
        eng.applyBatch({ todos: batch });
        store.setLastSyncAt(Date.now());
        notifyUi();
      },
      onShopSettings: (env) => {
        eng.applyBatch({ shopSettings: env });
        store.setLastSyncAt(Date.now());
        notifyUi();
      },
      onCounters: (counters) => {
        eng.applyBatch({ counters });
        notifyUi();
      },
      onError: (err) => {
        const msg = RemoteMod.mapFirestoreError(err);
        if (!RemoteMod.isTransientError(err)) {
          fatalSyncError = msg;
        }
        runtime.status = { kind: 'NEEDS_ATTENTION', reason: msg };
        notifyUi();
      }
    });
  }

  function scheduleRetry() {
    if (!canActOnline() || !isVisibleForeground()) return;
    if (retryTimer) clearTimeout(retryTimer);
    const exp = Math.min(5, Math.max(0, consecutiveFailures));
    const delayMs = Math.min(60000, 2000 * (1 << exp));
    retryTimer = setTimeout(() => {
      retryTimer = null;
      flushOutbox();
    }, delayMs);
  }

  async function flushOutbox() {
    const eng = ensureEngine();
    if (!eng || !canActOnline()) {
      notifyUi();
      return;
    }
    const res = await eng.flushOutbox({ canActOnline: true });
    if (res.conflictEvents && res.conflictEvents.length > 0) {
      notifyRemoteEvents(res.conflictEvents);
    }
    if (res.error) {
      consecutiveFailures++;
      scheduleRetry();
    } else {
      consecutiveFailures = 0;
    }
    notifyUi();
  }

  function initFirebaseIfConfigured() {
    const s = store.getState();
    if (!s.syncEnabled || !s.firebaseConfig) return false;
    try {
      remoteStore.ensureInitialized(s.firebaseConfig);
      remoteStore.subscribeAuth((authState) => {
        runtime.auth = authState;
        fatalSyncError = '';
        if (authState.kind === 'SIGNED_IN') {
          attachListenersIfEligible();
          flushOutbox();
        } else {
          stopListeners();
        }
        notifyUi();
      });
      return true;
    } catch (err) {
      fatalSyncError = err.message || 'Firebase setup error';
      notifyUi();
      return false;
    }
  }

  function bindDbHooks() {
    if (!window.CashmemoDB) return;
    window.CashmemoDB.registerSyncHooks({
      onBillSaved(memo, _isNew, _numChanged, ts) {
        if (!store.isSyncEnabled() || !memo?.id) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'BILL',
          entityId: String(memo.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts || memo.updatedAt || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      },
      onBillDeleted(billId, ts) {
        if (!store.isSyncEnabled() || !billId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'BILL',
          entityId: String(billId),
          op: Models.SYNC_OP.DELETE,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: true
        });
        notifyUi();
        flushOutbox();
      },
      onCustomerSaved(custId, ts) {
        if (!store.isSyncEnabled() || !custId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'CUSTOMER',
          entityId: String(custId),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      },
      onCustomerDeleted(custId, ts) {
        if (!store.isSyncEnabled() || !custId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'CUSTOMER',
          entityId: String(custId),
          op: Models.SYNC_OP.DELETE,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: true
        });
        notifyUi();
        flushOutbox();
      },
      onPaymentSaved(payId, ts) {
        if (!store.isSyncEnabled() || !payId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'PAYMENT',
          entityId: String(payId),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      },
      onPaymentDeleted(payId, ts) {
        if (!store.isSyncEnabled() || !payId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'PAYMENT',
          entityId: String(payId),
          op: Models.SYNC_OP.DELETE,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: true
        });
        notifyUi();
        flushOutbox();
      },
      onPlantRateSaved(rateId, ts) {
        if (!store.isSyncEnabled() || !rateId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'PLANT_RATE',
          entityId: String(rateId),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      },
      onPlantRateDeleted(rateId, ts) {
        if (!store.isSyncEnabled() || !rateId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'PLANT_RATE',
          entityId: String(rateId),
          op: Models.SYNC_OP.DELETE,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: true
        });
        notifyUi();
        flushOutbox();
      },
      onNoteSaved(noteId, ts) {
        if (!store.isSyncEnabled() || !noteId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'NOTE',
          entityId: String(noteId),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      },
      onNoteDeleted(noteId, ts) {
        if (!store.isSyncEnabled() || !noteId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'NOTE',
          entityId: String(noteId),
          op: Models.SYNC_OP.DELETE,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: true
        });
        notifyUi();
        flushOutbox();
      },
      onTodoSaved(todoId, ts) {
        if (!store.isSyncEnabled() || !todoId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'TODO',
          entityId: String(todoId),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      },
      onTodoDeleted(todoId, ts) {
        if (!store.isSyncEnabled() || !todoId) return;
        store.enqueueOutboxAndBumpMeta({
          entityType: 'TODO',
          entityId: String(todoId),
          op: Models.SYNC_OP.DELETE,
          updatedAt: ts || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: true
        });
        notifyUi();
        flushOutbox();
      },
      onShopSettingsSaved(_settings, ts) {
        if (!store.isSyncEnabled()) return;
        const now = ts || Date.now();
        store.setSettingsUpdatedAt(now);
        store.enqueueOutboxAndBumpMeta({
          entityType: 'SETTINGS',
          entityId: 'shop',
          op: Models.SYNC_OP.UPSERT,
          updatedAt: now,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        notifyUi();
        flushOutbox();
      }
    });
  }

  function initialize() {
    if (initialized) return;
    initialized = true;
    store.getOrCreateDeviceId();
    ensureEngine();
    bindDbHooks();

    window.addEventListener('online', () => {
      runtime.connection = 'ONLINE';
      attachListenersIfEligible();
      flushOutbox();
      notifyUi();
    });
    window.addEventListener('offline', () => {
      runtime.connection = 'OFFLINE';
      stopListeners();
      notifyUi();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        stopListeners();
      } else if (canActOnline()) {
        attachListenersIfEligible();
        flushOutbox();
      }
    });

    if (store.isSyncEnabled() && store.getState().firebaseConfig) {
      startedOrchestration = true;
      initFirebaseIfConfigured();
    }
    notifyUi();
  }

  async function saveFirebaseConfig(rawText) {
    const parsed = Models.parseFirebaseConfig(rawText);
    if (parsed.error || !parsed.config) {
      return { ok: false, error: parsed.error || 'Invalid Firebase config' };
    }
    const prev = store.getState().firebaseConfig;
    const changed = !prev || prev.projectId !== parsed.config.projectId || prev.apiKey !== parsed.config.apiKey;
    if (changed) {
      stopListeners();
      await remoteStore.dispose();
      runtime.auth = { kind: 'SIGNED_OUT', email: '' };
    }
    store.setFirebaseConfig(parsed.config);
    fatalSyncError = '';
    if (store.isSyncEnabled()) {
      initFirebaseIfConfigured();
    }
    notifyUi();
    return { ok: true, config: parsed.config };
  }

  async function clearFirebaseConfig() {
    stopListeners();
    await remoteStore.dispose();
    store.setFirebaseConfig(null);
    store.setSyncEnabled(false);
    runtime.auth = { kind: 'SIGNED_OUT', email: '' };
    notifyUi();
  }

  async function setEnabled(enabled) {
    fatalSyncError = '';
    store.setSyncEnabled(Boolean(enabled));
    if (!enabled) {
      stopListeners();
      runtime.showFirstTimeModal = false;
      notifyUi();
      return;
    }
    if (!startedOrchestration || !remoteStore.auth) {
      startedOrchestration = true;
      initFirebaseIfConfigured();
    } else if (canActOnline()) {
      attachListenersIfEligible();
      flushOutbox();
    }
    notifyUi();
  }

  async function signIn(email, password) {
    const s = store.getState();
    if (!s.firebaseConfig) {
      runtime.signInError = 'Save Firebase Web App Config JSON above first.';
      notifyUi();
      return { ok: false, error: runtime.signInError };
    }
    runtime.isSigningIn = true;
    runtime.signInError = '';
    notifyUi();
    try {
      initFirebaseIfConfigured();
      const signedEmail = await remoteStore.signIn(email, password);
      runtime.auth = { kind: 'SIGNED_IN', email: signedEmail };
      runtime.isSigningIn = false;
      runtime.signInError = '';
      attachListenersIfEligible();
      if (!store.getState().initialSetupDone) {
        await openFirstTimeSetup();
      } else {
        await syncNow();
      }
      notifyUi();
      return { ok: true, email: signedEmail };
    } catch (err) {
      runtime.isSigningIn = false;
      runtime.signInError = err.message || 'Sign-in failed.';
      runtime.auth = { kind: 'ERROR', email: '' };
      notifyUi();
      return { ok: false, error: runtime.signInError };
    }
  }

  async function signOut() {
    stopListeners();
    await remoteStore.signOut();
    runtime.auth = { kind: 'SIGNED_OUT', email: '' };
    runtime.dryRun = null;
    runtime.firstTimeSummary = null;
    runtime.showFirstTimeModal = false;
    notifyUi();
  }

  async function openFirstTimeSetup() {
    runtime.showFirstTimeModal = true;
    runtime.isLoadingDryRun = true;
    runtime.dryRunError = '';
    runtime.firstTimeError = '';
    runtime.firstTimeSummary = null;
    notifyUi();
    try {
      const eng = ensureEngine();
      const dryRun = await eng.dryRunFirstTime();
      runtime.dryRun = dryRun;
      runtime.isLoadingDryRun = false;
      notifyUi();
      return { ok: true, dryRun };
    } catch (err) {
      runtime.isLoadingDryRun = false;
      runtime.dryRunError = RemoteMod.mapFirestoreError(err);
      notifyUi();
      return { ok: false, error: runtime.dryRunError };
    }
  }

  function closeFirstTimeSetup() {
    runtime.showFirstTimeModal = false;
    notifyUi();
  }

  async function runFirstTimeSetup(mode) {
    const eng = ensureEngine();
    if (!eng) return { ok: false, error: 'Database not ready' };
    runtime.isRunningFirstTime = true;
    runtime.firstTimeError = '';
    notifyUi();
    try {
      stopListeners();
      const summary = await eng.runFirstTime(mode);
      store.setSyncEnabled(true);
      fatalSyncError = '';
      runtime.isRunningFirstTime = false;
      runtime.firstTimeSummary = summary;
      if (summary.billEvents && summary.billEvents.length) {
        notifyRemoteEvents(summary.billEvents);
      }
      attachListenersIfEligible();
      await flushOutbox();
      notifyUi();
      return { ok: true, summary };
    } catch (err) {
      runtime.isRunningFirstTime = false;
      runtime.firstTimeError = RemoteMod.mapFirestoreError(err);
      notifyUi();
      return { ok: false, error: runtime.firstTimeError };
    }
  }

  async function syncNow() {
    if (!store.isSyncEnabled()) return { ok: false, error: 'Sync is off' };
    if (!store.getState().firebaseConfig) return { ok: false, error: 'Configure Firebase first' };
    if (runtime.auth.kind !== 'SIGNED_IN') return { ok: false, error: 'Sign in first' };
    if (!isOnline()) return { ok: false, error: 'Offline — changes saved safely on this device' };

    const eng = ensureEngine();
    runtime.isManualSyncing = true;
    notifyUi();
    try {
      await flushOutbox();
      const pullRes = await eng.pullChangesSinceCursors();
      notifyRemoteEvents(pullRes.billEvents);
      store.setLastSyncAt(Date.now());
      fatalSyncError = '';
      runtime.isManualSyncing = false;
      attachListenersIfEligible();
      notifyUi();
      return { ok: true, appliedCount: pullRes.appliedCount };
    } catch (err) {
      runtime.isManualSyncing = false;
      const msg = RemoteMod.mapFirestoreError(err);
      if (!RemoteMod.isTransientError(err)) fatalSyncError = msg;
      notifyUi();
      return { ok: false, error: msg };
    }
  }

  async function claimNumberAndSave({ bill, series, mode, expectedUiNumber, linkedOrderId = null }) {
    const DB = window.CashmemoDB;
    const eng = ensureEngine();
    const res = await eng.claimNumberAndSave({
      bill,
      series,
      mode,
      expectedUiNumber,
      canActOnline: canActOnline(),
      onSaveLocalBill: (payload, opts) => DB.saveMemo(payload, linkedOrderId, opts)
    });
    if (res.kind === 'SAVED' && linkedOrderId) {
      // Push delivered order update cleanly via hook when online or queued
      const ord = DB.getMemoById(linkedOrderId);
      if (ord && store.isSyncEnabled()) {
        store.enqueueOutboxAndBumpMeta({
          entityType: 'BILL',
          entityId: String(ord.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ord.updatedAt || Date.now(),
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        flushOutbox();
      }
    }
    notifyUi();
    return res;
  }

  async function resolveConflict(billId, newNumber = null) {
    const DB = window.CashmemoDB;
    const eng = ensureEngine();
    const res = await eng.resolveConflict({
      billId,
      newNumber,
      canActOnline: canActOnline(),
      onSaveLocalBill: (payload, opts) => DB.saveMemo(payload, null, opts)
    });
    notifyUi();
    notifyDataChanged();
    return res;
  }

  function keepConflictAsIs(billId) {
    const eng = ensureEngine();
    eng.keepConflictAsIs(billId);
    notifyUi();
  }

  async function lookupConflictingBillOwner(series, number, excludeBillId = null) {
    const eng = ensureEngine();
    if (!eng) return null;
    try {
      return await eng.lookupConflictingBillOwner(series, number, excludeBillId);
    } catch (_e) {
      return null;
    }
  }

  window.CashmemoSyncController = {
    initialize,
    isEnabled: () => store.isSyncEnabled(),
    isUnconfirmedBill: (billId) => {
      const meta = store.getMeta('BILL', String(billId || ''));
      return Boolean(meta && meta.numberState === Models.NUMBER_STATE.PROVISIONAL);
    },
    getUiState,
    subscribeUi(cb) {
      uiSubscribers.add(cb);
      return () => uiSubscribers.delete(cb);
    },
    subscribeRemoteBillEvents(cb) {
      remoteEventSubscribers.add(cb);
      return () => remoteEventSubscribers.delete(cb);
    },
    subscribeDataChanged(cb) {
      dataChangedSubscribers.add(cb);
      return () => dataChangedSubscribers.delete(cb);
    },
    saveFirebaseConfig,
    clearFirebaseConfig,
    setEnabled,
    signIn,
    signOut,
    syncNow,
    openFirstTimeSetup,
    closeFirstTimeSetup,
    runFirstTimeSetup,
    claimNumberAndSave,
    resolveConflict,
    keepConflictAsIs,
    lookupConflictingBillOwner
  };
})(window);
