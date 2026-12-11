/**
 * Isolated browser-local storage for Central Sync state, outbox queue, entity metadata & cursors.
 * Mirrors data/sync/SyncPreferencesStore.kt + Room SyncMeta/SyncOutbox DAOs.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('../domain.js') : null);
  const Models = root.CashmemoSyncModels || (typeof require === 'function' ? require('./syncModels.js') : null);

  const SYNC_STORAGE_KEYS = {
    STATE: 'cashmemo_central_sync_state_v1',
    OUTBOX: 'cashmemo_central_sync_outbox_v1',
    META: 'cashmemo_central_sync_meta_v1'
  };

  function generateDeviceId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    if (Domain && typeof Domain.newId === 'function') {
      return Domain.newId('web');
    }
    return 'web_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  }

  function defaultCursor() {
    return { seconds: 0, nanoseconds: 0 };
  }

  function createDefaultSyncState() {
    return {
      syncEnabled: false,
      firebaseConfig: null,
      deviceId: '',
      initialSetupDone: false,
      lastSyncAt: 0,
      settingsUpdatedAt: 0,
      mirroredCounters: { nextMemoNo: 1001, nextOrderNo: 101 },
      cursors: {
        BILL: defaultCursor(),
        CUSTOMER: defaultCursor(),
        PLANT_RATE: defaultCursor(),
        PAYMENT: defaultCursor(),
        NOTE: defaultCursor(),
        TODO: defaultCursor(),
        SETTINGS: defaultCursor()
      }
    };
  }

  function createMemoryStorage() {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => { map.set(k, String(v)); },
      removeItem: (k) => { map.delete(k); }
    };
  }

  class SyncStore {
    constructor(storage) {
      this.storage = storage || (typeof localStorage !== 'undefined' ? localStorage : createMemoryStorage());
    }

    _readJson(key, fallback) {
      try {
        const raw = this.storage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
      } catch (_) {
        return fallback;
      }
    }

    _writeJson(key, value) {
      try {
        this.storage.setItem(key, JSON.stringify(value));
      } catch (_) {}
    }

    getState() {
      const def = createDefaultSyncState();
      const raw = this._readJson(SYNC_STORAGE_KEYS.STATE, null);
      if (!raw || typeof raw !== 'object') {
        const fresh = { ...def, deviceId: generateDeviceId() };
        this._writeJson(SYNC_STORAGE_KEYS.STATE, fresh);
        return fresh;
      }
      const cursors = { ...def.cursors, ...(raw.cursors || {}) };
      const mirrored = {
        nextMemoNo: Math.max(1, Number(raw.mirroredCounters?.nextMemoNo) || 1001),
        nextOrderNo: Math.max(1, Number(raw.mirroredCounters?.nextOrderNo) || 101)
      };
      const devId = String(raw.deviceId || '').trim() || generateDeviceId();
      const normalized = {
        syncEnabled: Boolean(raw.syncEnabled),
        firebaseConfig: raw.firebaseConfig && typeof raw.firebaseConfig === 'object' ? raw.firebaseConfig : null,
        deviceId: devId,
        initialSetupDone: Boolean(raw.initialSetupDone),
        lastSyncAt: Number(raw.lastSyncAt) || 0,
        settingsUpdatedAt: Number(raw.settingsUpdatedAt) || 0,
        mirroredCounters: mirrored,
        cursors
      };
      if (!raw.deviceId) this._writeJson(SYNC_STORAGE_KEYS.STATE, normalized);
      return normalized;
    }

    updateState(patch) {
      const cur = this.getState();
      const next = { ...cur, ...(patch || {}) };
      this._writeJson(SYNC_STORAGE_KEYS.STATE, next);
      return next;
    }

    getOrCreateDeviceId() {
      return this.getState().deviceId;
    }

    isSyncEnabled() {
      return Boolean(this.getState().syncEnabled);
    }

    setSyncEnabled(enabled) {
      return this.updateState({ syncEnabled: Boolean(enabled) });
    }

    setFirebaseConfig(config) {
      return this.updateState({ firebaseConfig: config || null });
    }

    setInitialSetupDone(done) {
      return this.updateState({ initialSetupDone: Boolean(done) });
    }

    setLastSyncAt(epochMs) {
      return this.updateState({ lastSyncAt: Number(epochMs) || 0 });
    }

    setSettingsUpdatedAt(epochMs) {
      return this.updateState({ settingsUpdatedAt: Number(epochMs) || 0 });
    }

    getMirroredCounters() {
      return { ...this.getState().mirroredCounters };
    }

    updateMirroredCounters(incoming) {
      const cur = this.getState();
      const prev = cur.mirroredCounters;
      const merged = {
        nextMemoNo: Math.max(prev.nextMemoNo, Number(incoming?.nextMemoNo) || 1001),
        nextOrderNo: Math.max(prev.nextOrderNo, Number(incoming?.nextOrderNo) || 101)
      };
      this.updateState({ mirroredCounters: merged });
      return merged;
    }

    getCursors() {
      return { ...this.getState().cursors };
    }

    advanceCursor(entityWireName, cursor) {
      if (!cursor) return;
      const cur = this.getState();
      const existing = cur.cursors[entityWireName] || defaultCursor();
      if (Models.compareCursors(cursor, existing) > 0) {
        const nextCursors = {
          ...cur.cursors,
          [entityWireName]: {
            seconds: Number(cursor.seconds) || 0,
            nanoseconds: Number(cursor.nanoseconds) || 0
          }
        };
        this.updateState({ cursors: nextCursors });
      }
    }

    resetCursors() {
      const def = createDefaultSyncState();
      this.updateState({ cursors: def.cursors });
    }

    // --- Outbox FIFO queue ---
    getOutbox() {
      const raw = this._readJson(SYNC_STORAGE_KEYS.OUTBOX, []);
      return Array.isArray(raw) ? raw : [];
    }

    saveOutbox(list) {
      this._writeJson(SYNC_STORAGE_KEYS.OUTBOX, Array.isArray(list) ? list : []);
    }

    clearOutbox() {
      this.saveOutbox([]);
    }

    enqueueOutbox(entityType, entityId, op, createdAt = Date.now()) {
      const list = this.getOutbox();
      const et = String(entityType || '');
      const eid = String(entityId || '');
      if (!et || !eid) return null;

      const existingIdx = list.findIndex(x => x.entityType === et && x.entityId === eid);
      if (existingIdx !== -1) {
        const prev = list[existingIdx];
        // Preserve CLAIM if updated with UPSERT; DELETE always overrides
        const nextOp = op === Models.SYNC_OP.DELETE
          ? Models.SYNC_OP.DELETE
          : (prev.op === Models.SYNC_OP.CLAIM ? Models.SYNC_OP.CLAIM : op);
        const updated = {
          ...prev,
          op: nextOp,
          createdAt: Math.max(Number(prev.createdAt) || 0, Number(createdAt) || Date.now()),
          lastError: ''
        };
        list[existingIdx] = updated;
        this.saveOutbox(list);
        return updated;
      }

      const item = {
        id: (Domain && typeof Domain.newId === 'function')
          ? Domain.newId('ob')
          : ('ob_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)),
        entityType: et,
        entityId: eid,
        op: op || Models.SYNC_OP.UPSERT,
        createdAt: Number(createdAt) || Date.now(),
        attempts: 0,
        lastError: ''
      };
      list.push(item);
      this.saveOutbox(list);
      return item;
    }

    deleteOutboxById(outboxId) {
      this.saveOutbox(this.getOutbox().filter(x => x.id !== outboxId));
    }

    deleteOutboxForEntity(entityType, entityId) {
      this.saveOutbox(
        this.getOutbox().filter(x => !(x.entityType === entityType && x.entityId === entityId))
      );
    }

    updateOutboxAttempt(outboxId, attempts, errorMsg) {
      const list = this.getOutbox().map(x =>
        x.id === outboxId ? { ...x, attempts: Number(attempts) || 0, lastError: String(errorMsg || '') } : x
      );
      this.saveOutbox(list);
    }

    // --- Entity Sync Meta ---
    getAllMeta() {
      const raw = this._readJson(SYNC_STORAGE_KEYS.META, {});
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    }

    saveAllMeta(map) {
      this._writeJson(SYNC_STORAGE_KEYS.META, map && typeof map === 'object' ? map : {});
    }

    _metaKey(entityType, entityId) {
      return `${entityType}:${entityId}`;
    }

    getMeta(entityType, entityId) {
      const map = this.getAllMeta();
      return map[this._metaKey(entityType, entityId)] || null;
    }

    upsertMeta(entry) {
      if (!entry || !entry.entityType || !entry.entityId) return;
      const map = this.getAllMeta();
      map[this._metaKey(entry.entityType, entry.entityId)] = {
        entityType: String(entry.entityType),
        entityId: String(entry.entityId),
        localUpdatedAt: Number(entry.localUpdatedAt) || 0,
        serverUpdatedAt: Number(entry.serverUpdatedAt) || 0,
        deleted: Boolean(entry.deleted),
        pending: Boolean(entry.pending),
        numberState: String(entry.numberState || Models.NUMBER_STATE.CONFIRMED),
        claimOwner: String(entry.claimOwner || '')
      };
      this.saveAllMeta(map);
    }

    upsertMetas(entries) {
      const map = this.getAllMeta();
      for (const entry of (entries || [])) {
        if (!entry || !entry.entityType || !entry.entityId) continue;
        map[this._metaKey(entry.entityType, entry.entityId)] = {
          entityType: String(entry.entityType),
          entityId: String(entry.entityId),
          localUpdatedAt: Number(entry.localUpdatedAt) || 0,
          serverUpdatedAt: Number(entry.serverUpdatedAt) || 0,
          deleted: Boolean(entry.deleted),
          pending: Boolean(entry.pending),
          numberState: String(entry.numberState || Models.NUMBER_STATE.CONFIRMED),
          claimOwner: String(entry.claimOwner || '')
        };
      }
      this.saveAllMeta(map);
    }

    enqueueOutboxAndBumpMeta({ entityType, entityId, op, updatedAt, numberState, deleted }) {
      const item = this.enqueueOutbox(entityType, entityId, op, updatedAt);
      const prev = this.getMeta(entityType, entityId);
      this.upsertMeta({
        entityType,
        entityId,
        localUpdatedAt: Math.max(Number(prev?.localUpdatedAt) || 0, Number(updatedAt) || Date.now()),
        serverUpdatedAt: Number(prev?.serverUpdatedAt) || 0,
        deleted: Boolean(deleted),
        pending: true,
        numberState: numberState || prev?.numberState || Models.NUMBER_STATE.CONFIRMED,
        claimOwner: prev?.claimOwner || ''
      });
      return item;
    }

    /**
     * Resolve ConflictBillInfo list matching SyncController.kt conflicts flow.
     */
    getConflictBills(memos, liveNextCounters, allBillsByNumber = null) {
      const metaMap = this.getAllMeta();
      const memoById = new Map((memos || []).map(m => [String(m.id), m]));
      const conflicts = [];

      Object.values(metaMap).forEach(meta => {
        if (meta.entityType !== 'BILL' || meta.deleted || meta.numberState !== Models.NUMBER_STATE.CONFLICT) {
          return;
        }
        const memo = memoById.get(String(meta.entityId));
        if (!memo) return;
        const series = Models.seriesForMemo(memo);
        const num = Models.parseNumericMemoNumber(memo.memoNumber) || 0;
        const nextCounter = series === Models.NUMBER_SERIES.ORDER
          ? (Number(liveNextCounters?.nextOrderNo) || 101)
          : (Number(liveNextCounters?.nextMemoNo) || 1001);
        const suggestedNumber = Math.max(nextCounter, num + 1);
        const otherBill = allBillsByNumber
          ? allBillsByNumber.find(b =>
            String(b.id) !== String(memo.id) &&
            Models.seriesForMemo(b) === series &&
            String(b.memoNumber || '').trim() === String(memo.memoNumber || '').trim()
          )
          : null;

        conflicts.push({
          billId: String(memo.id),
          memoNumber: String(memo.memoNumber || ''),
          series,
          customerName: String(memo.customerName || ''),
          date: String(memo.date || ''),
          grandTotal: Number(memo.grandTotal) || 0,
          numberState: meta.numberState,
          claimedBy: String(meta.claimOwner || ''),
          suggestedNumber,
          otherCustomerName: String(otherBill?.customerName || ''),
          otherDate: String(otherBill?.date || '')
        });
      });

      return conflicts;
    }

    getBillSyncMetaUiMap(memos) {
      const metaMap = this.getAllMeta();
      const out = {};
      for (const memo of (memos || [])) {
        const idStr = String(memo.id || '');
        if (!idStr) continue;
        const meta = metaMap[this._metaKey('BILL', idStr)];
        if (meta && meta.numberState === Models.NUMBER_STATE.CONFLICT) {
          out[idStr] = {
            billId: idStr,
            badge: Models.BILL_SYNC_BADGE.DUPLICATE,
            claimOwner: meta.claimOwner || '',
            numberState: Models.NUMBER_STATE.CONFLICT
          };
        } else if ((meta && (meta.pending || meta.numberState === Models.NUMBER_STATE.PROVISIONAL)) || memo.isSynced === false) {
          out[idStr] = {
            billId: idStr,
            badge: Models.BILL_SYNC_BADGE.PENDING,
            claimOwner: '',
            numberState: meta?.numberState || Models.NUMBER_STATE.PROVISIONAL
          };
        } else {
          out[idStr] = {
            billId: idStr,
            badge: Models.BILL_SYNC_BADGE.SYNCED,
            claimOwner: '',
            numberState: Models.NUMBER_STATE.CONFIRMED
          };
        }
      }
      return out;
    }
  }

  const exported = {
    SYNC_STORAGE_KEYS,
    generateDeviceId,
    createDefaultSyncState,
    SyncStore
  };

  root.CashmemoSyncStore = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
