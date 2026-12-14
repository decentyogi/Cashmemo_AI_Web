/**
 * Pure platform-free Central Sync Engine for Cashmemo Web.
 * Mirrors FirstTimeSyncRunner.kt, RemoteSyncApplier.kt, and SyncController.kt core orchestration
 * so all sync behavior is testable cleanly in Node against FakeRemoteStore.
 */
(function (root) {
  'use strict';

  const Models = root.CashmemoSyncModels || (typeof require === 'function' ? require('./syncModels.js') : null);
  const Lww = root.CashmemoLwwResolver || (typeof require === 'function' ? require('./lwwResolver.js') : null);
  const Numbering = root.CashmemoSyncNumbering || (typeof require === 'function' ? require('./syncNumberingCoordinator.js') : null);
  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('../domain.js') : null);
  const Photo = root.CashmemoPhoto || (typeof require === 'function' ? require('../customerPhoto.js') : null);

  function getValidPhotoEntry(entry) {
    if (!entry || !entry.photoBase64) return null;
    if (!Photo || typeof Photo.decodeValidSyncedPhotoBytes !== 'function') return null;
    const bytes = Photo.decodeValidSyncedPhotoBytes(String(entry.photoBase64));
    if (!bytes) return null;
    return {
      photoBase64: Photo.encodeBase64(bytes),
      updatedAt: Number(entry.updatedAt) || 0
    };
  }

  function decodeValidSyncedB64(rawB64) {
    if (!rawB64 || typeof rawB64 !== 'string' || !rawB64.trim()) return null;
    if (!Photo || typeof Photo.decodeValidSyncedPhotoBytes !== 'function') return null;
    const bytes = Photo.decodeValidSyncedPhotoBytes(rawB64.trim());
    return bytes ? Photo.encodeBase64(bytes) : null;
  }

  class SyncEngine {
    /**
     * @param {Object} opts
     * @param {import('./syncStore').SyncStore} opts.store
     * @param {Object} opts.remoteStore
     * @param {Object} opts.adapter - { getSnapshot(), applyRemotePatch(patch), markBillSynced(id, numStr, isSynced), takeSafetySnapshot() }
     */
    constructor({ store, remoteStore, adapter }) {
      this.store = store;
      this.remoteStore = remoteStore;
      this.adapter = adapter;
      this.coordinator = new Numbering.SyncNumberingCoordinator(remoteStore);
      this._flushing = false;
      this._flushAgain = false;
    }

    _readCombinedCounters() {
      const snap = this.adapter.getSnapshot();
      const s = snap.settings || {};
      const mirrored = this.store.getMirroredCounters();
      return {
        nextMemoNo: Math.max(Number(mirrored.nextMemoNo) || 1001, Number(s.nextMemoNumber) || 1001),
        nextOrderNo: Math.max(Number(mirrored.nextOrderNo) || 101, Number(s.nextOrderNumber) || 101)
      };
    }

    _mirrorNumberAdvance(series, assignedNumber) {
      const n = Number(assignedNumber) || 0;
      if (n <= 0) return;
      const cur = this._readCombinedCounters();
      const updated = Numbering.countersWithNext(
        cur,
        series,
        Math.max(Numbering.counterForSeries(cur, series), n + 1)
      );
      const merged = this.store.updateMirroredCounters(updated);
      this._mirrorCountersToSettings(merged);
    }

    _mirrorCountersToSettings(mergedCounters) {
      const curSettings = this.adapter.getSnapshot().settings || {};
      const nextMemo = Math.max(Number(curSettings.nextMemoNumber) || 1001, mergedCounters.nextMemoNo);
      const nextOrder = Math.max(Number(curSettings.nextOrderNumber) || 101, mergedCounters.nextOrderNo);
      if (nextMemo !== Number(curSettings.nextMemoNumber) || nextOrder !== Number(curSettings.nextOrderNumber)) {
        this.adapter.applyRemotePatch({
          settings: {
            ...curSettings,
            nextMemoNumber: nextMemo,
            nextOrderNumber: nextOrder
          }
        });
      }
    }

    /**
     * Dry run counts comparison before First-Time Setup.
     */
    async dryRunFirstTime() {
      const snap = this.adapter.getSnapshot();
      const [rBills, rCustomers, rRates, rPayments, rNotes, rTodos] = await Promise.all([
        this.remoteStore.fetchAllBills(false),
        this.remoteStore.fetchAllCustomers(false),
        this.remoteStore.fetchAllPlantRates(false),
        this.remoteStore.fetchAllPayments(false),
        this.remoteStore.fetchAllNotes(false),
        this.remoteStore.fetchAllTodos(false)
      ]);
      return {
        localCounts: {
          bills: (snap.bills || []).length,
          customers: (snap.customers || []).length,
          plantRates: (snap.rates || []).length,
          payments: (snap.payments || []).length,
          notes: (snap.notes || []).length,
          todos: (snap.todos || []).length
        },
        remoteCounts: {
          bills: rBills.length,
          customers: rCustomers.length,
          plantRates: rRates.length,
          payments: rPayments.length,
          notes: rNotes.length,
          todos: rTodos.length
        }
      };
    }

    /**
     * Execute UPLOAD_THIS_DEVICE or JOIN onboarding.
     */
    async runFirstTime(mode) {
      if (mode === Models.FIRST_TIME_MODE.UPLOAD_THIS_DEVICE) {
        return this._runUploadThisDevice();
      }
      return this._runJoin();
    }

    async _runUploadThisDevice() {
      const deviceId = this.store.getOrCreateDeviceId();
      const now = Date.now();
      const snap = this.adapter.getSnapshot();
      const settings = snap.settings || {};
      const bills = snap.bills || [];
      const customers = snap.customers || [];
      const rates = snap.rates || [];
      const payments = snap.payments || [];
      const notes = snap.notes || [];
      const todos = snap.todos || [];

      const existingClaimsList = await this.remoteStore.fetchAllClaims();
      const existingClaims = new Map(existingClaimsList.map(c => [Models.claimDocId(c.series, c.number), c]));
      const remoteCounters = await this.remoteStore.fetchCounters();

      const ops = [];
      const metas = [];
      let conflictsCount = 0;
      let maxCashNum = 0;
      let maxOrderNum = 0;

      for (const bill of bills) {
        const series = Models.seriesForMemo(bill);
        const parsedNum = Models.parseNumericMemoNumber(bill.memoNumber) || 0;
        if (parsedNum > 0) {
          if (series === Models.NUMBER_SERIES.ORDER) maxOrderNum = Math.max(maxOrderNum, parsedNum);
          else maxCashNum = Math.max(maxCashNum, parsedNum);
        }
        const updatedAt = Math.max(Number(bill.updatedAt) || 0, Number(bill.createdAt) || 0, now);
        ops.push({
          kind: 'SetBill',
          envelope: {
            id: String(bill.id),
            data: { ...bill, updatedAt },
            updatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          }
        });

        const key = parsedNum > 0 ? Models.claimDocId(series, parsedNum) : '';
        const existingClaim = key ? existingClaims.get(key) : null;
        if (existingClaim && existingClaim.billId !== String(bill.id)) {
          conflictsCount++;
          metas.push({
            entityType: 'BILL',
            entityId: String(bill.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: updatedAt,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFLICT,
            claimOwner: existingClaim.deviceId || ''
          });
        } else {
          if (parsedNum > 0 && !existingClaim) {
            const newClaim = {
              billId: String(bill.id),
              series,
              number: parsedNum,
              deviceId
            };
            existingClaims.set(key, newClaim);
            ops.push({ kind: 'SetClaim', claim: newClaim });
          }
          metas.push({
            entityType: 'BILL',
            entityId: String(bill.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: updatedAt,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
        }
      }

      customers.forEach(c => {
        const photoEntry = getValidPhotoEntry((snap.customerPhotos || {})[String(c.id)]);
        const updatedAt = Math.max(
          Number(c.lastTransactionAt) || 0,
          Number(c.createdAt) || 0,
          photoEntry ? photoEntry.updatedAt : 0,
          now
        );
        ops.push({
          kind: 'SetCustomer',
          envelope: {
            id: String(c.id),
            data: Lww.sanitizeCustomerForRemote(c, photoEntry ? photoEntry.photoBase64 : null),
            updatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          }
        });
        metas.push({
          entityType: 'CUSTOMER',
          entityId: String(c.id),
          localUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
          deleted: false,
          pending: false,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          claimOwner: ''
        });
      });

      rates.forEach(r => {
        const updatedAt = Math.max(Number(r.updatedAt) || 0, now);
        ops.push({
          kind: 'SetPlantRate',
          envelope: {
            id: String(r.id),
            data: { ...r, updatedAt },
            updatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          }
        });
        metas.push({
          entityType: 'PLANT_RATE',
          entityId: String(r.id),
          localUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
          deleted: false,
          pending: false,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          claimOwner: ''
        });
      });

      payments.forEach(p => {
        const updatedAt = Math.max(Number(p.createdAt) || 0, now);
        ops.push({
          kind: 'SetPayment',
          envelope: {
            id: String(p.id),
            data: { ...p },
            updatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          }
        });
        metas.push({
          entityType: 'PAYMENT',
          entityId: String(p.id),
          localUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
          deleted: false,
          pending: false,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          claimOwner: ''
        });
      });

      notes.forEach(n => {
        const updatedAt = Math.max(Number(n.updatedAt) || 0, Number(n.createdAt) || 0, now);
        ops.push({
          kind: 'SetNote',
          envelope: {
            id: String(n.id),
            data: { ...n, updatedAt },
            updatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          }
        });
        metas.push({
          entityType: 'NOTE',
          entityId: String(n.id),
          localUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
          deleted: false,
          pending: false,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          claimOwner: ''
        });
      });

      todos.forEach(t => {
        const updatedAt = Math.max(Number(t.updatedAt) || 0, Number(t.createdAt) || 0, now);
        ops.push({
          kind: 'SetTodo',
          envelope: {
            id: String(t.id),
            data: { ...t, updatedAt },
            updatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          }
        });
        metas.push({
          entityType: 'TODO',
          entityId: String(t.id),
          localUpdatedAt: updatedAt,
          serverUpdatedAt: updatedAt,
          deleted: false,
          pending: false,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          claimOwner: ''
        });
      });

      ops.push({
        kind: 'SetShopSettings',
        envelope: {
          id: 'shop',
          data: Models.toShopSettings(settings),
          updatedAt: now,
          deleted: false,
          deletedAt: 0,
          deviceId
        }
      });
      metas.push({
        entityType: 'SETTINGS',
        entityId: 'shop',
        localUpdatedAt: now,
        serverUpdatedAt: now,
        deleted: false,
        pending: false,
        numberState: Models.NUMBER_STATE.CONFIRMED,
        claimOwner: ''
      });

      const mergedCounters = {
        nextMemoNo: Math.max(
          Number(settings.nextMemoNumber) || 1001,
          Number(remoteCounters?.nextMemoNo) || 1001,
          maxCashNum > 0 ? maxCashNum + 1 : 0
        ),
        nextOrderNo: Math.max(
          Number(settings.nextOrderNumber) || 101,
          Number(remoteCounters?.nextOrderNo) || 101,
          maxOrderNum > 0 ? maxOrderNum + 1 : 0
        )
      };
      ops.push({ kind: 'SetCounters', counters: mergedCounters });

      await this.remoteStore.commitBatchChunked(ops, 450);

      this.store.clearOutbox();
      this.store.upsertMetas(metas);
      bills.forEach(b => this.adapter.markBillSynced(String(b.id), null, true));
      this.store.setSettingsUpdatedAt(now);
      const mergedStored = this.store.updateMirroredCounters(mergedCounters);
      this._mirrorCountersToSettings(mergedStored);
      this.store.setInitialSetupDone(true);
      this.store.setLastSyncAt(now);

      const uploadedCount = bills.length + customers.length + rates.length + payments.length + notes.length + todos.length + 1;
      return {
        mode: Models.FIRST_TIME_MODE.UPLOAD_THIS_DEVICE,
        uploadedCount,
        downloadedCount: 0,
        mergedCount: 0,
        conflictsCount,
        safetySnapshotPath: '',
        message: conflictsCount > 0
          ? `Uploaded ${uploadedCount} items; ${conflictsCount} bill numbers collided with existing server claims.`
          : `Uploaded ${uploadedCount} items to central sync.`
      };
    }

    async _runJoin() {
      const snapshotInfo = this.adapter.takeSafetySnapshot ? await this.adapter.takeSafetySnapshot() : '';
      const now = Date.now();

      const [
        remoteCounters,
        remoteSettings,
        remoteBills,
        remoteCustomers,
        remoteRates,
        remotePayments,
        remoteNotes,
        remoteTodos,
        remoteClaimsList
      ] = await Promise.all([
        this.remoteStore.fetchCounters(),
        this.remoteStore.fetchShopSettings(),
        this.remoteStore.fetchAllBills(true),
        this.remoteStore.fetchAllCustomers(true),
        this.remoteStore.fetchAllPlantRates(true),
        this.remoteStore.fetchAllPayments(true),
        this.remoteStore.fetchAllNotes(true),
        this.remoteStore.fetchAllTodos(true),
        this.remoteStore.fetchAllClaims()
      ]);

      const remoteClaims = new Map(remoteClaimsList.map(c => [Models.claimDocId(c.series, c.number), c]));
      const snap = this.adapter.getSnapshot();
      const localBills = snap.bills || [];
      const localCustomers = snap.customers || [];
      const localRates = snap.rates || [];
      const localPayments = snap.payments || [];
      const localNotes = snap.notes || [];
      const localTodos = snap.todos || [];
      const localPhotos = snap.customerPhotos || {};

      const matchedLocalBillIds = new Set();
      const matchedLocalCustomerIds = new Set();
      const matchedLocalRateIds = new Set();
      const matchedLocalPaymentIds = new Set();
      const matchedLocalNoteIds = new Set();
      const matchedLocalTodoIds = new Set();

      const deletedBillIds = [];
      const deletedCustomerIds = [];
      const deletedRateIds = [];
      const deletedPaymentIds = [];
      const deletedNoteIds = [];
      const deletedTodoIds = [];
      const deletedCustomerPhotoIds = [];
      const localWinnerPatch = {
        bills: [],
        customers: [],
        rates: [],
        payments: [],
        notes: [],
        todos: [],
        customerPhotos: []
      };
      const skipRemoteIds = {
        BILL: new Set(),
        CUSTOMER: new Set(),
        PLANT_RATE: new Set(),
        PAYMENT: new Set(),
        NOTE: new Set(),
        TODO: new Set()
      };
      const localWinnerUpserts = [];
      let mergedDuplicatesCount = 0;

      const entityLocalTimestamp = (entity, meta, includeLastTx = false, extraPhotoTs = 0) => Math.max(
        Number(meta?.localUpdatedAt) || 0,
        Number(entity?.updatedAt) || 0,
        Number(entity?.createdAt) || 0,
        includeLastTx ? (Number(entity?.lastTransactionAt) || 0) : 0,
        Number(extraPhotoTs) || 0
      );

      const handleJoinMatched = ({ env, match, entityType, matchedIdSet, deletedIdList, winnerList, skipSet, includeLastTx = false, extraPhotoTs = 0, mapWinner }) => {
        matchedIdSet.add(String(match.id));
        const meta = this.store.getMeta(entityType, String(match.id));
        const localTs = entityLocalTimestamp(match, meta, includeLastTx, extraPhotoTs);
        const remoteTs = Number(env.updatedAt) || 0;
        const remoteWins = Lww.shouldRemoteWin(localTs, localDeviceId, remoteTs, env.deviceId);
        const adoptedDifferentId = String(match.id) !== String(env.id);
        if (adoptedDifferentId) {
          deletedIdList.push(String(match.id));
          mergedDuplicatesCount++;
        }
        if (!remoteWins && localTs > remoteTs) {
          const nextUpdatedAt = Math.max(localTs, now);
          skipSet.add(String(env.id));
          winnerList.push(mapWinner(match, String(env.id), nextUpdatedAt));
          localWinnerUpserts.push({
            entityType,
            entityId: String(env.id),
            op: Models.SYNC_OP.UPSERT,
            updatedAt: nextUpdatedAt,
            serverUpdatedAt: remoteTs,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            deleted: false
          });
        }
      };

      const localDeviceId = this.store.getOrCreateDeviceId();

      remoteBills.filter(e => !e.deleted && e.data).forEach(env => {
        const match = Lww.LegacyRecordMatcher.findMatchingBill(env.data, localBills);
        if (match) {
          handleJoinMatched({
            env,
            match,
            entityType: 'BILL',
            matchedIdSet: matchedLocalBillIds,
            deletedIdList: deletedBillIds,
            winnerList: localWinnerPatch.bills,
            skipSet: skipRemoteIds.BILL,
            mapWinner: (m, newId, nextTs) => ({ ...m, id: newId, updatedAt: nextTs })
          });
        }
      });

      remoteCustomers.filter(e => !e.deleted && e.data).forEach(env => {
        const match = Lww.LegacyRecordMatcher.findMatchingCustomer(env.data, localCustomers);
        if (match) {
          const oldId = String(match.id);
          const newId = String(env.id);
          const localPhoto = getValidPhotoEntry(localPhotos[oldId]);
          const localPhotoTs = localPhoto ? localPhoto.updatedAt : 0;
          handleJoinMatched({
            env,
            match,
            entityType: 'CUSTOMER',
            matchedIdSet: matchedLocalCustomerIds,
            deletedIdList: deletedCustomerIds,
            winnerList: localWinnerPatch.customers,
            skipSet: skipRemoteIds.CUSTOMER,
            includeLastTx: true,
            extraPhotoTs: localPhotoTs,
            mapWinner: (c, targetId, nextTs) => ({ ...c, id: targetId, updatedAt: nextTs })
          });
          if (oldId !== newId && localPhoto) {
            deletedCustomerPhotoIds.push(oldId);
            const remotePhotoValid = decodeValidSyncedB64(env.data?.photoBase64);
            const existingTargetPhoto = getValidPhotoEntry(localPhotos[newId]);
            const targetTs = Math.max(Number(env.updatedAt) || 0, existingTargetPhoto ? existingTargetPhoto.updatedAt : 0);
            if (!remotePhotoValid || localPhotoTs >= targetTs) {
              localWinnerPatch.customerPhotos.push({
                customerId: newId,
                photoBase64: localPhoto.photoBase64,
                updatedAt: localPhotoTs
              });
            }
          }
        }
      });

      remoteRates.filter(e => !e.deleted && e.data).forEach(env => {
        const match = Lww.LegacyRecordMatcher.findMatchingPlantRate(env.data, localRates);
        if (match) {
          handleJoinMatched({
            env,
            match,
            entityType: 'PLANT_RATE',
            matchedIdSet: matchedLocalRateIds,
            deletedIdList: deletedRateIds,
            winnerList: localWinnerPatch.rates,
            skipSet: skipRemoteIds.PLANT_RATE,
            mapWinner: (r, newId, nextTs) => ({ ...r, id: newId, updatedAt: nextTs })
          });
        }
      });

      remotePayments.filter(e => !e.deleted && e.data).forEach(env => {
        const match = localPayments.find(p => String(p.id) === String(env.id));
        if (match) {
          handleJoinMatched({
            env,
            match,
            entityType: 'PAYMENT',
            matchedIdSet: matchedLocalPaymentIds,
            deletedIdList: deletedPaymentIds,
            winnerList: localWinnerPatch.payments,
            skipSet: skipRemoteIds.PAYMENT,
            mapWinner: (p, newId) => ({ ...p, id: newId })
          });
        }
      });

      remoteNotes.filter(e => !e.deleted && e.data).forEach(env => {
        const match = localNotes.find(n => String(n.id) === String(env.id));
        if (match) {
          handleJoinMatched({
            env,
            match,
            entityType: 'NOTE',
            matchedIdSet: matchedLocalNoteIds,
            deletedIdList: deletedNoteIds,
            winnerList: localWinnerPatch.notes,
            skipSet: skipRemoteIds.NOTE,
            mapWinner: (n, newId, nextTs) => ({ ...n, id: newId, updatedAt: nextTs })
          });
        }
      });

      remoteTodos.filter(e => !e.deleted && e.data).forEach(env => {
        const match = localTodos.find(t => String(t.id) === String(env.id));
        if (match) {
          handleJoinMatched({
            env,
            match,
            entityType: 'TODO',
            matchedIdSet: matchedLocalTodoIds,
            deletedIdList: deletedTodoIds,
            winnerList: localWinnerPatch.todos,
            skipSet: skipRemoteIds.TODO,
            mapWinner: (t, newId, nextTs) => ({ ...t, id: newId, updatedAt: nextTs })
          });
        }
      });

      if (
        deletedBillIds.length || deletedCustomerIds.length || deletedRateIds.length ||
        deletedPaymentIds.length || deletedNoteIds.length || deletedTodoIds.length ||
        deletedCustomerPhotoIds.length || localWinnerPatch.customerPhotos.length ||
        localWinnerPatch.bills.length || localWinnerPatch.customers.length || localWinnerPatch.rates.length ||
        localWinnerPatch.payments.length || localWinnerPatch.notes.length || localWinnerPatch.todos.length
      ) {
        this.adapter.applyRemotePatch({
          deletedBillIds,
          deletedCustomerIds,
          deletedRateIds,
          deletedPaymentIds,
          deletedNoteIds,
          deletedTodoIds,
          deletedCustomerPhotoIds,
          customerPhotos: localWinnerPatch.customerPhotos,
          bills: localWinnerPatch.bills,
          customers: localWinnerPatch.customers,
          rates: localWinnerPatch.rates,
          payments: localWinnerPatch.payments,
          notes: localWinnerPatch.notes,
          todos: localWinnerPatch.todos
        });
      }

      const applyRes = this.applyBatch({
        bills: remoteBills,
        customers: remoteCustomers,
        plantRates: remoteRates,
        payments: remotePayments,
        notes: remoteNotes,
        todos: remoteTodos,
        shopSettings: remoteSettings,
        counters: remoteCounters,
        skipIdsByType: skipRemoteIds
      });

      let conflictsCount = 0;
      let queuedLocalCount = 0;

      for (const up of localWinnerUpserts) {
        this.store.enqueueOutboxAndBumpMeta({
          entityType: up.entityType,
          entityId: up.entityId,
          op: up.op,
          updatedAt: up.updatedAt,
          serverUpdatedAt: up.serverUpdatedAt,
          numberState: up.numberState,
          deleted: false
        });
        queuedLocalCount++;
      }

      localBills.filter(b => !matchedLocalBillIds.has(String(b.id))).forEach(b => {
        const series = Models.seriesForMemo(b);
        const parsedNum = Models.parseNumericMemoNumber(b.memoNumber) || 0;
        const claimKey = parsedNum > 0 ? Models.claimDocId(series, parsedNum) : '';
        const existingClaim = claimKey ? remoteClaims.get(claimKey) : null;
        const updatedAt = Math.max(Number(b.updatedAt) || 0, Number(b.createdAt) || 0, now);
        if (existingClaim && existingClaim.billId !== String(b.id)) {
          conflictsCount++;
          this.store.upsertMeta({
            entityType: 'BILL',
            entityId: String(b.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFLICT,
            claimOwner: existingClaim.deviceId || ''
          });
        } else {
          this.store.enqueueOutboxAndBumpMeta({
            entityType: 'BILL',
            entityId: String(b.id),
            op: Models.SYNC_OP.CLAIM,
            updatedAt,
            numberState: Models.NUMBER_STATE.PROVISIONAL,
            deleted: false
          });
          queuedLocalCount++;
        }
      });

      localCustomers.filter(c => !matchedLocalCustomerIds.has(String(c.id))).forEach(c => {
        const photoEntry = getValidPhotoEntry(localPhotos[String(c.id)]);
        const ts = Math.max(
          Number(c.lastTransactionAt) || 0,
          Number(c.createdAt) || 0,
          photoEntry ? photoEntry.updatedAt : 0,
          now
        );
        this.store.enqueueOutboxAndBumpMeta({
          entityType: 'CUSTOMER',
          entityId: String(c.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        queuedLocalCount++;
      });

      localRates.filter(r => !matchedLocalRateIds.has(String(r.id))).forEach(r => {
        const ts = Math.max(Number(r.updatedAt) || 0, now);
        this.store.enqueueOutboxAndBumpMeta({
          entityType: 'PLANT_RATE',
          entityId: String(r.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        queuedLocalCount++;
      });

      localPayments.filter(p => !matchedLocalPaymentIds.has(String(p.id))).forEach(p => {
        const ts = Math.max(Number(p.createdAt) || 0, now);
        this.store.enqueueOutboxAndBumpMeta({
          entityType: 'PAYMENT',
          entityId: String(p.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        queuedLocalCount++;
      });

      localNotes.filter(n => !matchedLocalNoteIds.has(String(n.id))).forEach(n => {
        const ts = Math.max(Number(n.updatedAt) || 0, Number(n.createdAt) || 0, now);
        this.store.enqueueOutboxAndBumpMeta({
          entityType: 'NOTE',
          entityId: String(n.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        queuedLocalCount++;
      });

      localTodos.filter(t => !matchedLocalTodoIds.has(String(t.id))).forEach(t => {
        const ts = Math.max(Number(t.updatedAt) || 0, Number(t.createdAt) || 0, now);
        this.store.enqueueOutboxAndBumpMeta({
          entityType: 'TODO',
          entityId: String(t.id),
          op: Models.SYNC_OP.UPSERT,
          updatedAt: ts,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          deleted: false
        });
        queuedLocalCount++;
      });

      this.store.setInitialSetupDone(true);
      this.store.setLastSyncAt(now);

      return {
        mode: Models.FIRST_TIME_MODE.JOIN,
        uploadedCount: queuedLocalCount,
        downloadedCount: applyRes.appliedCount,
        mergedCount: mergedDuplicatesCount,
        conflictsCount,
        safetySnapshotPath: String(snapshotInfo || 'Safety snapshot saved'),
        message: `Joined shop sync (backup saved). Applied ${applyRes.appliedCount} items, queued ${queuedLocalCount} local-only items.`,
        billEvents: applyRes.billEvents
      };
    }

    /**
     * Apply remote batch transactionally with LWW checks and never fire outbound sync hooks.
     */
    applyBatch({
      bills = [],
      customers = [],
      plantRates = [],
      payments = [],
      notes = [],
      todos = [],
      shopSettings = null,
      counters = null,
      skipIdsByType = null
    } = {}) {
      const entityLocalTimestamp = (entity, meta, includeLastTx = false, extraPhotoTs = 0) => Math.max(
        Number(meta?.localUpdatedAt) || 0,
        Number(entity?.updatedAt) || 0,
        Number(entity?.createdAt) || 0,
        includeLastTx ? (Number(entity?.lastTransactionAt) || 0) : 0,
        Number(extraPhotoTs) || 0
      );
      const localDeviceId = this.store.getOrCreateDeviceId();
      const snap = this.adapter.getSnapshot();
      const photoById = snap.customerPhotos || {};
      const billById = new Map((snap.bills || []).map(x => [String(x.id), x]));
      const custById = new Map((snap.customers || []).map(x => [String(x.id), x]));
      const rateById = new Map((snap.rates || []).map(x => [String(x.id), x]));
      const payById = new Map((snap.payments || []).map(x => [String(x.id), x]));
      const noteById = new Map((snap.notes || []).map(x => [String(x.id), x]));
      const todoById = new Map((snap.todos || []).map(x => [String(x.id), x]));

      const patch = {
        bills: [],
        deletedBillIds: [],
        customers: [],
        deletedCustomerIds: [],
        customerPhotos: [],
        deletedCustomerPhotoIds: [],
        rates: [],
        deletedRateIds: [],
        payments: [],
        deletedPaymentIds: [],
        notes: [],
        deletedNoteIds: [],
        todos: [],
        deletedTodoIds: [],
        settings: null
      };

      const metas = [];
      const billEvents = [];
      let appliedCount = 0;
      let maxCashNumberSeen = 0;
      let maxOrderNumberSeen = 0;

      // 1. Bills & Orders
      for (const env of (bills || [])) {
        if (skipIdsByType?.BILL?.has(String(env.id))) continue;
        const existing = billById.get(String(env.id));
        const meta = this.store.getMeta('BILL', String(env.id));
        const localUpdatedAt = entityLocalTimestamp(existing, meta);
        const shouldApply = Lww.shouldApplyPull(
          localUpdatedAt,
          localDeviceId,
          meta?.pending === true,
          env.updatedAt,
          env.deviceId
        );
        if (!shouldApply) continue;

        this.store.deleteOutboxForEntity('BILL', String(env.id));
        if (env.deleted) {
          if (existing) {
            patch.deletedBillIds.push(String(env.id));
            billEvents.push({
              billId: String(env.id),
              series: Models.seriesForMemo(existing),
              kind: Models.REMOTE_CHANGE_KIND.DELETED,
              timestamp: Date.now()
            });
          }
          const eff = Math.max(Number(env.updatedAt) || 0, Number(env.deletedAt) || 0);
          metas.push({
            entityType: 'BILL',
            entityId: String(env.id),
            localUpdatedAt: eff,
            serverUpdatedAt: eff,
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        } else if (env.data) {
          const updatedAt = Math.max(Number(env.data.updatedAt) || 0, Number(env.updatedAt) || 0);
          const cleanBill = {
            ...env.data,
            id: String(env.id),
            updatedAt,
            isSynced: true
          };
          patch.bills.push(cleanBill);
          metas.push({
            entityType: 'BILL',
            entityId: String(env.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: Number(env.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          const parsedNum = Models.parseNumericMemoNumber(cleanBill.memoNumber) || 0;
          if (parsedNum > 0) {
            if (Models.seriesForMemo(cleanBill) === Models.NUMBER_SERIES.ORDER) {
              maxOrderNumberSeen = Math.max(maxOrderNumberSeen, parsedNum);
            } else {
              maxCashNumberSeen = Math.max(maxCashNumberSeen, parsedNum);
            }
          }
          billEvents.push({
            billId: String(env.id),
            series: Models.seriesForMemo(cleanBill),
            kind: Models.REMOTE_CHANGE_KIND.UPDATED,
            timestamp: Date.now()
          });
          appliedCount++;
        }
      }

      // 2. Customers (never trust remote derived ledger totals)
      for (const env of (customers || [])) {
        if (skipIdsByType?.CUSTOMER?.has(String(env.id))) continue;
        const existing = custById.get(String(env.id));
        const existingPhoto = getValidPhotoEntry(photoById[String(env.id)]);
        const meta = this.store.getMeta('CUSTOMER', String(env.id));
        const localUpdatedAt = entityLocalTimestamp(existing, meta, true, existingPhoto ? existingPhoto.updatedAt : 0);
        const shouldApply = Lww.shouldApplyPull(
          localUpdatedAt,
          localDeviceId,
          meta?.pending === true,
          env.updatedAt,
          env.deviceId
        );
        if (!shouldApply) continue;

        this.store.deleteOutboxForEntity('CUSTOMER', String(env.id));
        if (env.deleted) {
          if (existing) patch.deletedCustomerIds.push(String(env.id));
          patch.deletedCustomerPhotoIds.push(String(env.id));
          const eff = Math.max(Number(env.updatedAt) || 0, Number(env.deletedAt) || 0);
          metas.push({
            entityType: 'CUSTOMER',
            entityId: String(env.id),
            localUpdatedAt: eff,
            serverUpdatedAt: eff,
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        } else if (env.data) {
          const mergedCust = Lww.mergeRemoteCustomerPreservingDerived(env.data, existing);
          mergedCust.id = String(env.id);
          const rawPhotoB64 = env.data.photoBase64;
          if (!rawPhotoB64 || !String(rawPhotoB64).trim()) {
            patch.deletedCustomerPhotoIds.push(String(env.id));
          } else {
            const validPhotoB64 = decodeValidSyncedB64(rawPhotoB64);
            if (validPhotoB64) {
              patch.customerPhotos.push({
                customerId: String(env.id),
                photoBase64: validPhotoB64,
                updatedAt: Number(env.updatedAt) || 0
              });
            }
          }
          delete mergedCust.photoBase64;
          patch.customers.push(mergedCust);
          metas.push({
            entityType: 'CUSTOMER',
            entityId: String(env.id),
            localUpdatedAt: Number(env.updatedAt) || 0,
            serverUpdatedAt: Number(env.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        }
      }

      // 3. Plant Rates
      for (const env of (plantRates || [])) {
        if (skipIdsByType?.PLANT_RATE?.has(String(env.id))) continue;
        const existing = rateById.get(String(env.id));
        const meta = this.store.getMeta('PLANT_RATE', String(env.id));
        const localUpdatedAt = entityLocalTimestamp(existing, meta);
        const shouldApply = Lww.shouldApplyPull(
          localUpdatedAt,
          localDeviceId,
          meta?.pending === true,
          env.updatedAt,
          env.deviceId
        );
        if (!shouldApply) continue;

        this.store.deleteOutboxForEntity('PLANT_RATE', String(env.id));
        if (env.deleted) {
          if (existing) patch.deletedRateIds.push(String(env.id));
          const eff = Math.max(Number(env.updatedAt) || 0, Number(env.deletedAt) || 0);
          metas.push({
            entityType: 'PLANT_RATE',
            entityId: String(env.id),
            localUpdatedAt: eff,
            serverUpdatedAt: eff,
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        } else if (env.data) {
          const updatedAt = Math.max(Number(env.data.updatedAt) || 0, Number(env.updatedAt) || 0);
          patch.rates.push({ ...env.data, id: String(env.id), updatedAt });
          metas.push({
            entityType: 'PLANT_RATE',
            entityId: String(env.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: Number(env.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        }
      }

      // 4. Payments
      for (const env of (payments || [])) {
        if (skipIdsByType?.PAYMENT?.has(String(env.id))) continue;
        const existing = payById.get(String(env.id));
        const meta = this.store.getMeta('PAYMENT', String(env.id));
        const localUpdatedAt = entityLocalTimestamp(existing, meta);
        const shouldApply = Lww.shouldApplyPull(
          localUpdatedAt,
          localDeviceId,
          meta?.pending === true,
          env.updatedAt,
          env.deviceId
        );
        if (!shouldApply) continue;

        this.store.deleteOutboxForEntity('PAYMENT', String(env.id));
        if (env.deleted) {
          if (existing) patch.deletedPaymentIds.push(String(env.id));
          const eff = Math.max(Number(env.updatedAt) || 0, Number(env.deletedAt) || 0);
          metas.push({
            entityType: 'PAYMENT',
            entityId: String(env.id),
            localUpdatedAt: eff,
            serverUpdatedAt: eff,
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        } else if (env.data) {
          patch.payments.push({ ...env.data, id: String(env.id) });
          metas.push({
            entityType: 'PAYMENT',
            entityId: String(env.id),
            localUpdatedAt: Number(env.updatedAt) || 0,
            serverUpdatedAt: Number(env.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        }
      }

      // 5. Notes
      for (const env of (notes || [])) {
        if (skipIdsByType?.NOTE?.has(String(env.id))) continue;
        const existing = noteById.get(String(env.id));
        const meta = this.store.getMeta('NOTE', String(env.id));
        const localUpdatedAt = entityLocalTimestamp(existing, meta);
        const shouldApply = Lww.shouldApplyPull(
          localUpdatedAt,
          localDeviceId,
          meta?.pending === true,
          env.updatedAt,
          env.deviceId
        );
        if (!shouldApply) continue;

        this.store.deleteOutboxForEntity('NOTE', String(env.id));
        if (env.deleted) {
          if (existing) patch.deletedNoteIds.push(String(env.id));
          const eff = Math.max(Number(env.updatedAt) || 0, Number(env.deletedAt) || 0);
          metas.push({
            entityType: 'NOTE',
            entityId: String(env.id),
            localUpdatedAt: eff,
            serverUpdatedAt: eff,
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        } else if (env.data) {
          const updatedAt = Math.max(Number(env.data.updatedAt) || 0, Number(env.updatedAt) || 0);
          patch.notes.push({ ...env.data, id: String(env.id), updatedAt });
          metas.push({
            entityType: 'NOTE',
            entityId: String(env.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: Number(env.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        }
      }

      // 6. Todos
      for (const env of (todos || [])) {
        if (skipIdsByType?.TODO?.has(String(env.id))) continue;
        const existing = todoById.get(String(env.id));
        const meta = this.store.getMeta('TODO', String(env.id));
        const localUpdatedAt = entityLocalTimestamp(existing, meta);
        const shouldApply = Lww.shouldApplyPull(
          localUpdatedAt,
          localDeviceId,
          meta?.pending === true,
          env.updatedAt,
          env.deviceId
        );
        if (!shouldApply) continue;

        this.store.deleteOutboxForEntity('TODO', String(env.id));
        if (env.deleted) {
          if (existing) patch.deletedTodoIds.push(String(env.id));
          const eff = Math.max(Number(env.updatedAt) || 0, Number(env.deletedAt) || 0);
          metas.push({
            entityType: 'TODO',
            entityId: String(env.id),
            localUpdatedAt: eff,
            serverUpdatedAt: eff,
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        } else if (env.data) {
          const updatedAt = Math.max(Number(env.data.updatedAt) || 0, Number(env.updatedAt) || 0);
          patch.todos.push({ ...env.data, id: String(env.id), updatedAt });
          metas.push({
            entityType: 'TODO',
            entityId: String(env.id),
            localUpdatedAt: updatedAt,
            serverUpdatedAt: Number(env.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          appliedCount++;
        }
      }

      // 7. Shop Settings (strict allowlist; never overwrite geminiApiKey/firebaseConfig/counters)
      const localSettings = snap.settings || {};
      if (shopSettings && shopSettings.data && !shopSettings.deleted) {
        const settingsMeta = this.store.getMeta('SETTINGS', 'shop');
        const localTs = Math.max(this.store.getState().settingsUpdatedAt, Number(settingsMeta?.localUpdatedAt) || 0);
        const shouldApplySettings = Lww.shouldApplyPull(
          localTs,
          localDeviceId,
          settingsMeta?.pending === true,
          shopSettings.updatedAt,
          shopSettings.deviceId
        );
        if (shouldApplySettings) {
          patch.settings = Models.mergeShopSettingsIntoLocal(shopSettings.data, localSettings);
          this.store.setSettingsUpdatedAt(shopSettings.updatedAt);
          this.store.deleteOutboxForEntity('SETTINGS', 'shop');
          metas.push({
            entityType: 'SETTINGS',
            entityId: 'shop',
            localUpdatedAt: Number(shopSettings.updatedAt) || 0,
            serverUpdatedAt: Number(shopSettings.updatedAt) || 0,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          if (!shopSettings.hasPendingWrites && shopSettings.serverCursor) {
            this.store.advanceCursor('SETTINGS', shopSettings.serverCursor);
          }
          appliedCount++;
        }
      }

      // Counter mirroring: max(local, server, seenBills)
      const baseForCounter = patch.settings || localSettings;
      const candidateMemo = Math.max(
        Number(baseForCounter.nextMemoNumber) || 1001,
        Number(counters?.nextMemoNo) || 1001,
        maxCashNumberSeen > 0 ? maxCashNumberSeen + 1 : 0
      );
      const candidateOrder = Math.max(
        Number(baseForCounter.nextOrderNumber) || 101,
        Number(counters?.nextOrderNo) || 101,
        maxOrderNumberSeen > 0 ? maxOrderNumberSeen + 1 : 0
      );
      const mergedCounters = this.store.updateMirroredCounters({
        nextMemoNo: candidateMemo,
        nextOrderNo: candidateOrder
      });
      if (mergedCounters.nextMemoNo !== (Number(baseForCounter.nextMemoNumber) || 1001) ||
          mergedCounters.nextOrderNo !== (Number(baseForCounter.nextOrderNumber) || 101)) {
        patch.settings = {
          ...(patch.settings || localSettings),
          nextMemoNumber: mergedCounters.nextMemoNo,
          nextOrderNumber: mergedCounters.nextOrderNo
        };
      }

      if (metas.length > 0) this.store.upsertMetas(metas);

      // Advance server-confirmed cursors only (never from pending local writes!)
      const cBill = Models.highestCursor(bills);
      if (cBill) this.store.advanceCursor('BILL', cBill);
      const cCust = Models.highestCursor(customers);
      if (cCust) this.store.advanceCursor('CUSTOMER', cCust);
      const cRate = Models.highestCursor(plantRates);
      if (cRate) this.store.advanceCursor('PLANT_RATE', cRate);
      const cPay = Models.highestCursor(payments);
      if (cPay) this.store.advanceCursor('PAYMENT', cPay);
      const cNote = Models.highestCursor(notes);
      if (cNote) this.store.advanceCursor('NOTE', cNote);
      const cTodo = Models.highestCursor(todos);
      if (cTodo) this.store.advanceCursor('TODO', cTodo);

      const hasDataChanges = patch.settings ||
        patch.bills.length || patch.deletedBillIds.length ||
        patch.customers.length || patch.deletedCustomerIds.length ||
        patch.rates.length || patch.deletedRateIds.length ||
        patch.payments.length || patch.deletedPaymentIds.length ||
        patch.notes.length || patch.deletedNoteIds.length ||
        patch.todos.length || patch.deletedTodoIds.length;

      if (hasDataChanges) {
        this.adapter.applyRemotePatch(patch);
      }

      return { appliedCount, billEvents };
    }

    /**
     * Cursor-based incremental sync pull + outbox flush.
     */
    async pullChangesSinceCursors() {
      const cursors = this.store.getCursors();
      const [bills, customers, plantRates, payments, notes, todos, settings, counters] = await Promise.all([
        this.remoteStore.fetchChangesSince('BILL', cursors.BILL),
        this.remoteStore.fetchChangesSince('CUSTOMER', cursors.CUSTOMER),
        this.remoteStore.fetchChangesSince('PLANT_RATE', cursors.PLANT_RATE),
        this.remoteStore.fetchChangesSince('PAYMENT', cursors.PAYMENT),
        this.remoteStore.fetchChangesSince('NOTE', cursors.NOTE),
        this.remoteStore.fetchChangesSince('TODO', cursors.TODO),
        this.remoteStore.fetchShopSettings(),
        this.remoteStore.fetchCounters()
      ]);

      return this.applyBatch({
        bills,
        customers,
        plantRates,
        payments,
        notes,
        todos,
        shopSettings: settings,
        counters
      });
    }

    /**
     * Online-first ticket-booking save path matching SyncController.claimNumberAndSave.
     */
    async claimNumberAndSave({ bill, series, mode, expectedUiNumber = null, canActOnline = true, onSaveLocalBill }) {
      const now = Date.now();
      const syncOn = this.store.isSyncEnabled();

      if (!syncOn) {
        const assigned = this._resolveLocalNumber(bill, series, mode);
        const saved = await onSaveLocalBill({ ...bill, memoNumber: String(assigned), updatedAt: now }, { skipSyncHooks: true, isSynced: false });
        this.store.upsertMeta({
          entityType: 'BILL',
          entityId: String(saved.id),
          localUpdatedAt: now,
          serverUpdatedAt: 0,
          deleted: false,
          pending: false,
          numberState: Models.NUMBER_STATE.CONFIRMED,
          claimOwner: ''
        });
        this._mirrorNumberAdvance(series, assigned);
        return { kind: 'SAVED', number: assigned, wasBumped: false, bill: saved };
      }

      const deviceId = this.store.getOrCreateDeviceId();
      if (!canActOnline) {
        return this._saveProvisionalOffline(bill, series, mode, now, onSaveLocalBill);
      }

      const initialCounters = this._readCombinedCounters();
      try {
        const result = await this.coordinator.claimNumberAndSave({
          bill: { ...bill, updatedAt: now },
          series,
          mode,
          deviceId,
          localUpdatedAt: now,
          initialLocalCounters: initialCounters,
          expectedUiNumber
        });

        if (result.kind === 'SAVED') {
          const savedMemo = await onSaveLocalBill(
            { ...bill, memoNumber: String(result.number), updatedAt: now, isSynced: true },
            { skipSyncHooks: true, isSynced: true }
          );
          this.store.deleteOutboxForEntity('BILL', String(savedMemo.id));
          this.store.upsertMeta({
            entityType: 'BILL',
            entityId: String(savedMemo.id),
            localUpdatedAt: now,
            serverUpdatedAt: now,
            deleted: false,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          this._mirrorNumberAdvance(series, result.number);
          this.store.setLastSyncAt(now);
          return { ...result, bill: savedMemo };
        }
        if (result.kind === 'TAKEN') {
          return result;
        }
        return this._saveProvisionalOffline(bill, series, mode, now, onSaveLocalBill);
      } catch (err) {
        if (this.remoteStore.isTransientError && !this.remoteStore.isTransientError(err)) {
          return {
            kind: 'FAILED',
            reason: this.remoteStore.mapFirestoreError ? this.remoteStore.mapFirestoreError(err) : (err.message || 'Sync failed')
          };
        }
        return this._saveProvisionalOffline(bill, series, mode, now, onSaveLocalBill);
      }
    }

    async _saveProvisionalOffline(bill, series, mode, now, onSaveLocalBill) {
      const provisionalNum = this._resolveLocalNumber(bill, series, mode);
      const savedMemo = await onSaveLocalBill(
        { ...bill, memoNumber: String(provisionalNum), updatedAt: now, isSynced: false },
        { skipSyncHooks: true, isSynced: false }
      );
      const op = mode && mode.type === 'KEEP' ? Models.SYNC_OP.UPSERT : Models.SYNC_OP.CLAIM;
      this.store.enqueueOutboxAndBumpMeta({
        entityType: 'BILL',
        entityId: String(savedMemo.id),
        op,
        updatedAt: now,
        numberState: Models.NUMBER_STATE.PROVISIONAL,
        deleted: false
      });
      this._mirrorNumberAdvance(series, provisionalNum);
      return { kind: 'OFFLINE', number: provisionalNum, bill: savedMemo };
    }

    _resolveLocalNumber(bill, series, mode) {
      const counters = this._readCombinedCounters();
      const modeType = mode && mode.type ? mode.type : 'AUTO';
      if (modeType === 'EXACT') return Math.max(1, Number(mode.number) || 1);
      if (modeType === 'KEEP') {
        const parsed = Models.parseNumericMemoNumber(bill.memoNumber);
        return parsed || Numbering.counterForSeries(counters, series);
      }
      return Numbering.counterForSeries(counters, series);
    }

    /**
     * Resolve a duplicate-number CONFLICT bill with a chosen new number (or next auto number).
     */
    async resolveConflict({ billId, newNumber = null, canActOnline = true, onSaveLocalBill }) {
      const snap = this.adapter.getSnapshot();
      const memo = (snap.bills || []).find(b => String(b.id) === String(billId));
      if (!memo) return { kind: 'FAILED', reason: 'Bill not found.' };
      const series = Models.seriesForMemo(memo);
      const mode = newNumber != null && Number(newNumber) > 0
        ? { type: 'EXACT', number: Number(newNumber) }
        : { type: 'AUTO' };
      const expectedUiNumber = Models.parseNumericMemoNumber(memo.memoNumber);
      const res = await this.claimNumberAndSave({
        bill: memo,
        series,
        mode,
        expectedUiNumber,
        canActOnline,
        onSaveLocalBill
      });
      if (res.kind === 'SAVED') {
        this.store.deleteOutboxForEntity('BILL', String(billId));
      }
      return res;
    }

    keepConflictAsIs(billId) {
      const existing = this.store.getMeta('BILL', String(billId));
      if (!existing) return;
      this.store.upsertMeta({
        ...existing,
        numberState: Models.NUMBER_STATE.CONFIRMED,
        claimOwner: '',
        pending: false
      });
    }

    async lookupConflictingBillOwner(series, number, excludeBillId = null) {
      const num = Number(number) || 0;
      if (num <= 0) return null;
      const snap = this.adapter.getSnapshot();
      const localMatch = (snap.bills || []).find(b =>
        String(b.id) !== String(excludeBillId || '') &&
        Models.seriesForMemo(b) === series &&
        Models.parseNumericMemoNumber(b.memoNumber) === num
      );
      if (localMatch) {
        return {
          billId: String(localMatch.id),
          memoNumber: String(localMatch.memoNumber || ''),
          series,
          customerName: String(localMatch.customerName || ''),
          date: String(localMatch.date || ''),
          claimedByDeviceId: ''
        };
      }
      if (this.remoteStore.fetchClaim) {
        const claim = await this.remoteStore.fetchClaim(series, num);
        if (claim && claim.billId !== String(excludeBillId || '')) {
          const remoteBill = this.remoteStore.fetchBillById ? await this.remoteStore.fetchBillById(claim.billId) : null;
          return {
            billId: claim.billId,
            memoNumber: String(num),
            series,
            customerName: String(remoteBill?.data?.customerName || ''),
            date: String(remoteBill?.data?.date || ''),
            claimedByDeviceId: claim.deviceId || ''
          };
        }
      }
      return null;
    }

    /**
     * Flush queued outbox mutations sequentially FIFO. Returns { flushedAll, conflictEvents, error }.
     */
    async flushOutbox({ canActOnline = true } = {}) {
      if (!this.store.isSyncEnabled() || !canActOnline) {
        return { flushedAll: false, conflictEvents: [], error: null };
      }
      if (this._flushing) {
        this._flushAgain = true;
        return { flushedAll: true, conflictEvents: [], error: null };
      }
      this._flushing = true;
      const conflictEvents = [];
      let error = null;

      try {
        do {
          this._flushAgain = false;
          const queue = this.store.getOutbox().sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0));
          for (const item of queue) {
            const res = await this._processOutboxItem(item);
            if (res.conflictEvent) conflictEvents.push(res.conflictEvent);
            if (!res.ok) {
              error = res.error || 'Sync failed';
              return { flushedAll: false, conflictEvents, error };
            }
          }
        } while (this._flushAgain);

        return { flushedAll: true, conflictEvents, error: null };
      } finally {
        this._flushing = false;
      }
    }

    async _processOutboxItem(item) {
      const deviceId = this.store.getOrCreateDeviceId();
      const entityType = item.entityType;
      const entityId = item.entityId;
      const op = item.op;
      const meta = this.store.getMeta(entityType, entityId);
      const effectiveUpdatedAt = Math.max(Number(item.createdAt) || 0, Number(meta?.localUpdatedAt) || 0);
      const snap = this.adapter.getSnapshot();

      try {
        if (op === Models.SYNC_OP.DELETE) {
          if (entityType === 'SETTINGS') {
            this.store.deleteOutboxById(item.id);
            return { ok: true };
          }
          await this.coordinator.pushDeleteTombstoneWithLww(
            entityType,
            entityId,
            effectiveUpdatedAt,
            deviceId,
            async (tx) => {
              await tx.setDeletedTombstone(entityType, entityId, effectiveUpdatedAt, deviceId);
            }
          );
          this.store.deleteOutboxById(item.id);
          this.store.upsertMeta({
            entityType,
            entityId,
            localUpdatedAt: effectiveUpdatedAt,
            serverUpdatedAt: Math.max(Number(meta?.serverUpdatedAt) || 0, effectiveUpdatedAt),
            deleted: true,
            pending: false,
            numberState: Models.NUMBER_STATE.CONFIRMED,
            claimOwner: ''
          });
          this.store.setLastSyncAt(Date.now());
          return { ok: true };
        }

        if (entityType === 'BILL' && op === Models.SYNC_OP.CLAIM) {
          const bill = (snap.bills || []).find(b => String(b.id) === String(entityId));
          if (!bill) {
            this.store.deleteOutboxById(item.id);
            return { ok: true };
          }
          const series = Models.seriesForMemo(bill);
          const provisionalNum = Models.parseNumericMemoNumber(bill.memoNumber);
          const mode = provisionalNum ? { type: 'EXACT', number: provisionalNum } : { type: 'AUTO' };
          const initialCounters = this._readCombinedCounters();
          const ts = Math.max(Number(bill.updatedAt) || 0, effectiveUpdatedAt);

          const claimRes = await this.coordinator.claimNumberAndSave({
            bill: { ...bill, updatedAt: ts },
            series,
            mode,
            deviceId,
            localUpdatedAt: ts,
            initialLocalCounters: initialCounters,
            expectedUiNumber: provisionalNum
          });

          if (claimRes.kind === 'SAVED') {
            this.adapter.markBillSynced(String(bill.id), String(claimRes.number), true);
            this.store.deleteOutboxById(item.id);
            this.store.upsertMeta({
              entityType: 'BILL',
              entityId: String(bill.id),
              localUpdatedAt: ts,
              serverUpdatedAt: ts,
              deleted: false,
              pending: false,
              numberState: Models.NUMBER_STATE.CONFIRMED,
              claimOwner: ''
            });
            this._mirrorNumberAdvance(series, claimRes.number);
            this.store.setLastSyncAt(Date.now());
            return { ok: true };
          }

          if (claimRes.kind === 'TAKEN') {
            // Flag CONFLICT, preserve printed local number, and continue outbox queue
            this.store.deleteOutboxById(item.id);
            this.store.upsertMeta({
              entityType: 'BILL',
              entityId: String(bill.id),
              localUpdatedAt: ts,
              serverUpdatedAt: Number(meta?.serverUpdatedAt) || 0,
              deleted: false,
              pending: false,
              numberState: Models.NUMBER_STATE.CONFLICT,
              claimOwner: claimRes.claimedByDeviceId || ''
            });
            return {
              ok: true,
              conflictEvent: {
                billId: String(bill.id),
                series,
                kind: Models.REMOTE_CHANGE_KIND.CONFLICT,
                timestamp: Date.now()
              }
            };
          }

          const reason = claimRes.reason || 'Claim paused while offline';
          this.store.updateOutboxAttempt(item.id, (Number(item.attempts) || 0) + 1, reason);
          return { ok: false, error: reason };
        }

        // Standard LWW UPSERT
        if (entityType === 'BILL') {
          if (meta?.numberState === Models.NUMBER_STATE.CONFLICT) {
            this.store.deleteOutboxById(item.id);
            return { ok: true };
          }
          const bill = (snap.bills || []).find(b => String(b.id) === String(entityId));
          if (!bill) {
            this.store.deleteOutboxById(item.id);
            return { ok: true };
          }
          const ts = Math.max(Number(bill.updatedAt) || 0, effectiveUpdatedAt);
          await this.coordinator.pushUpsertWithLww('BILL', String(bill.id), ts, deviceId, async (tx) => {
            await tx.setBill(String(bill.id), {
              id: String(bill.id),
              data: { ...bill, updatedAt: ts },
              updatedAt: ts,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this.adapter.markBillSynced(String(bill.id), null, true);
          this._markOutboxDone(item.id, 'BILL', String(bill.id), ts, meta?.serverUpdatedAt);
          return { ok: true };
        }

        if (entityType === 'CUSTOMER') {
          const c = (snap.customers || []).find(x => String(x.id) === String(entityId));
          if (!c) { this.store.deleteOutboxById(item.id); return { ok: true }; }
          const photoEntry = getValidPhotoEntry((snap.customerPhotos || {})[String(c.id)]);
          const sanitized = Lww.sanitizeCustomerForRemote(c, photoEntry ? photoEntry.photoBase64 : null);
          const pushTs = Math.max(effectiveUpdatedAt, photoEntry ? photoEntry.updatedAt : 0);
          await this.coordinator.pushUpsertWithLww('CUSTOMER', String(c.id), pushTs, deviceId, async (tx) => {
            await tx.setCustomer(String(c.id), {
              id: String(c.id),
              data: sanitized,
              updatedAt: pushTs,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this._markOutboxDone(item.id, 'CUSTOMER', String(c.id), pushTs, meta?.serverUpdatedAt);
          return { ok: true };
        }

        if (entityType === 'PLANT_RATE') {
          const r = (snap.rates || []).find(x => String(x.id) === String(entityId));
          if (!r) { this.store.deleteOutboxById(item.id); return { ok: true }; }
          const ts = Math.max(Number(r.updatedAt) || 0, effectiveUpdatedAt);
          await this.coordinator.pushUpsertWithLww('PLANT_RATE', String(r.id), ts, deviceId, async (tx) => {
            await tx.setPlantRate(String(r.id), {
              id: String(r.id),
              data: { ...r, updatedAt: ts },
              updatedAt: ts,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this._markOutboxDone(item.id, 'PLANT_RATE', String(r.id), ts, meta?.serverUpdatedAt);
          return { ok: true };
        }

        if (entityType === 'PAYMENT') {
          const p = (snap.payments || []).find(x => String(x.id) === String(entityId));
          if (!p) { this.store.deleteOutboxById(item.id); return { ok: true }; }
          const ts = Math.max(Number(p.createdAt) || 0, effectiveUpdatedAt);
          await this.coordinator.pushUpsertWithLww('PAYMENT', String(p.id), ts, deviceId, async (tx) => {
            await tx.setPayment(String(p.id), {
              id: String(p.id),
              data: { ...p },
              updatedAt: ts,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this._markOutboxDone(item.id, 'PAYMENT', String(p.id), ts, meta?.serverUpdatedAt);
          return { ok: true };
        }

        if (entityType === 'NOTE') {
          const n = (snap.notes || []).find(x => String(x.id) === String(entityId));
          if (!n) { this.store.deleteOutboxById(item.id); return { ok: true }; }
          const ts = Math.max(Number(n.updatedAt) || 0, effectiveUpdatedAt);
          await this.coordinator.pushUpsertWithLww('NOTE', String(n.id), ts, deviceId, async (tx) => {
            await tx.setNote(String(n.id), {
              id: String(n.id),
              data: { ...n, updatedAt: ts },
              updatedAt: ts,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this._markOutboxDone(item.id, 'NOTE', String(n.id), ts, meta?.serverUpdatedAt);
          return { ok: true };
        }

        if (entityType === 'TODO') {
          const t = (snap.todos || []).find(x => String(x.id) === String(entityId));
          if (!t) { this.store.deleteOutboxById(item.id); return { ok: true }; }
          const ts = Math.max(Number(t.updatedAt) || 0, effectiveUpdatedAt);
          await this.coordinator.pushUpsertWithLww('TODO', String(t.id), ts, deviceId, async (tx) => {
            await tx.setTodo(String(t.id), {
              id: String(t.id),
              data: { ...t, updatedAt: ts },
              updatedAt: ts,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this._markOutboxDone(item.id, 'TODO', String(t.id), ts, meta?.serverUpdatedAt);
          return { ok: true };
        }

        if (entityType === 'SETTINGS') {
          const ts = Math.max(this.store.getState().settingsUpdatedAt, effectiveUpdatedAt);
          await this.coordinator.pushUpsertWithLww('SETTINGS', 'shop', ts, deviceId, async (tx) => {
            await tx.setShopSettings({
              id: 'shop',
              data: Models.toShopSettings(snap.settings || {}),
              updatedAt: ts,
              deleted: false,
              deletedAt: 0,
              deviceId
            });
          });
          this._markOutboxDone(item.id, 'SETTINGS', 'shop', ts, meta?.serverUpdatedAt);
          return { ok: true };
        }

        this.store.deleteOutboxById(item.id);
        return { ok: true };
      } catch (err) {
        const msg = this.remoteStore.mapFirestoreError ? this.remoteStore.mapFirestoreError(err) : (err.message || 'Sync error');
        this.store.updateOutboxAttempt(item.id, (Number(item.attempts) || 0) + 1, msg);
        return { ok: false, error: msg };
      }
    }

    _markOutboxDone(outboxId, entityType, entityId, localUpdatedAt, prevServerUpdatedAt) {
      this.store.deleteOutboxById(outboxId);
      this.store.upsertMeta({
        entityType,
        entityId,
        localUpdatedAt,
        serverUpdatedAt: Math.max(Number(prevServerUpdatedAt) || 0, localUpdatedAt),
        deleted: false,
        pending: false,
        numberState: Models.NUMBER_STATE.CONFIRMED,
        claimOwner: ''
      });
      this.store.setLastSyncAt(Date.now());
    }
  }

  const exported = {
    SyncEngine
  };

  root.CashmemoSyncEngine = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
