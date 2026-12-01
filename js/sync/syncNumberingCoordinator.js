/**
 * Pure JS transactional numbering & LWW push orchestrator backed by RemoteStore.
 * Strictly executes all transaction reads before all transaction writes.
 * Mirrors domain/sync/SyncNumberingCoordinator.kt verbatim.
 */
(function (root) {
  'use strict';

  const Models = root.CashmemoSyncModels || (typeof require === 'function' ? require('./syncModels.js') : null);
  const Lww = root.CashmemoLwwResolver || (typeof require === 'function' ? require('./lwwResolver.js') : null);

  function countersWithNext(counters, series, value) {
    const nextMemoNo = Number(counters?.nextMemoNo) || 1001;
    const nextOrderNo = Number(counters?.nextOrderNo) || 101;
    if (series === Models.NUMBER_SERIES.ORDER) {
      return { nextMemoNo, nextOrderNo: value };
    }
    return { nextMemoNo: value, nextOrderNo };
  }

  function counterForSeries(counters, series) {
    return series === Models.NUMBER_SERIES.ORDER
      ? (Number(counters?.nextOrderNo) || 101)
      : (Number(counters?.nextMemoNo) || 1001);
  }

  class SyncNumberingCoordinator {
    constructor(remoteStore) {
      this.remoteStore = remoteStore;
    }

    /**
     * @param {Object} opts
     * @param {Object} opts.bill
     * @param {'cash'|'order'} opts.series
     * @param {{ type: 'AUTO' } | { type: 'EXACT', number: number } | { type: 'KEEP' }} opts.mode
     * @param {string} opts.deviceId
     * @param {number} opts.localUpdatedAt
     * @param {{ nextMemoNo: number, nextOrderNo: number }} opts.initialLocalCounters
     * @param {number|null} [opts.expectedUiNumber]
     */
    async claimNumberAndSave({
      bill,
      series,
      mode,
      deviceId,
      localUpdatedAt,
      initialLocalCounters,
      expectedUiNumber = null
    }) {
      return this.remoteStore.runTransaction(async (tx) => {
        // --- 1. ALL READS FIRST ---
        const existingBill = await tx.getBill(bill.id);
        const existingCounters = await tx.getCounters();

        const baseCounters = existingCounters || initialLocalCounters || { nextMemoNo: 1001, nextOrderNo: 101 };
        const initialCountersMissing = existingCounters == null;
        const modeType = mode && mode.type ? mode.type : 'AUTO';

        if (modeType === 'KEEP') {
          const existingNum = Models.parseNumericMemoNumber(bill.memoNumber) ||
            Models.parseNumericMemoNumber(existingBill?.data?.memoNumber) || 0;

          if (existingBill && Lww.shouldRemoteWin(
            localUpdatedAt,
            deviceId,
            existingBill.updatedAt,
            existingBill.deviceId
          )) {
            const winnerNum = Models.parseNumericMemoNumber(existingBill.data?.memoNumber) || existingNum;
            return { kind: 'SAVED', number: winnerNum, wasBumped: false };
          }

          // --- 2. ALL WRITES AFTER READS ---
          if (initialCountersMissing) {
            const curNext = counterForSeries(baseCounters, series);
            const bumpedNext = Math.max(curNext, existingNum > 0 ? existingNum + 1 : curNext);
            await tx.setCounters(countersWithNext(baseCounters, series, bumpedNext));
          }
          await tx.setBill(bill.id, {
            id: bill.id,
            data: { ...bill, updatedAt: localUpdatedAt },
            updatedAt: localUpdatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          });
          return { kind: 'SAVED', number: existingNum, wasBumped: false };
        }

        if (modeType === 'AUTO') {
          const alreadyAssigned = Models.parseNumericMemoNumber(existingBill?.data?.memoNumber);
          if (existingBill && !existingBill.deleted && alreadyAssigned && alreadyAssigned > 0) {
            const wasBumped = expectedUiNumber != null && alreadyAssigned !== Number(expectedUiNumber);
            return { kind: 'SAVED', number: alreadyAssigned, wasBumped };
          }

          const assigned = Math.max(1, counterForSeries(baseCounters, series));
          const existingClaim = await tx.getClaim(series, assigned);
          if (existingClaim && existingClaim.billId !== bill.id) {
            await tx.setCounters(countersWithNext(baseCounters, series, assigned + 1));
            return { kind: 'FAILED', reason: `Counter collision at ${assigned}; retry needed` };
          }

          // --- 2. ALL WRITES AFTER READS ---
          if (!existingClaim) {
            await tx.setClaim({
              billId: bill.id,
              series,
              number: assigned,
              deviceId
            });
          }
          const updatedBill = {
            ...bill,
            memoNumber: String(assigned),
            updatedAt: localUpdatedAt
          };
          await tx.setBill(bill.id, {
            id: bill.id,
            data: updatedBill,
            updatedAt: localUpdatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          });
          await tx.setCounters(countersWithNext(baseCounters, series, assigned + 1));

          const wasBumped = expectedUiNumber != null && assigned !== Number(expectedUiNumber);
          return { kind: 'SAVED', number: assigned, wasBumped };
        }

        if (modeType === 'EXACT') {
          const requested = Number(mode.number);
          if (!Number.isFinite(requested) || requested <= 0) {
            throw new Error('Memo number must be positive');
          }

          const existingClaim = await tx.getClaim(series, requested);
          if (existingClaim && existingClaim.billId !== bill.id) {
            return {
              kind: 'TAKEN',
              requested,
              suggestion: Math.max(counterForSeries(baseCounters, series), requested + 1),
              claimedByDeviceId: existingClaim.deviceId || ''
            };
          }

          if (existingBill &&
              String(existingBill.data?.memoNumber || '') === String(requested) &&
              Lww.shouldRemoteWin(localUpdatedAt, deviceId, existingBill.updatedAt, existingBill.deviceId)) {
            return { kind: 'SAVED', number: requested, wasBumped: false };
          }

          // --- 2. ALL WRITES AFTER READS ---
          if (!existingClaim) {
            await tx.setClaim({
              billId: bill.id,
              series,
              number: requested,
              deviceId
            });
          }
          const updatedBill = {
            ...bill,
            memoNumber: String(requested),
            updatedAt: localUpdatedAt
          };
          await tx.setBill(bill.id, {
            id: bill.id,
            data: updatedBill,
            updatedAt: localUpdatedAt,
            deleted: false,
            deletedAt: 0,
            deviceId
          });
          await tx.setCounters(
            countersWithNext(
              baseCounters,
              series,
              Math.max(counterForSeries(baseCounters, series), requested + 1)
            )
          );
          return { kind: 'SAVED', number: requested, wasBumped: false };
        }

        throw new Error(`Unsupported NumberMode: ${modeType}`);
      });
    }

    async pushUpsertWithLww(entityType, docId, localUpdatedAt, deviceId, writeToTx) {
      return this.remoteStore.runTransaction(async (tx) => {
        const existing = await tx.getEntityMeta(entityType, docId);
        if (existing && Lww.shouldRemoteWin(localUpdatedAt, deviceId, existing.updatedAt, existing.deviceId)) {
          return 'DROPPED_REMOTE_WINS';
        }
        await writeToTx(tx);
        return 'APPLIED';
      });
    }

    async pushDeleteTombstoneWithLww(entityType, docId, deletedAt, deviceId, writeTombstone) {
      return this.remoteStore.runTransaction(async (tx) => {
        const existing = await tx.getEntityMeta(entityType, docId);
        if (existing && Lww.shouldRemoteWin(deletedAt, deviceId, existing.updatedAt, existing.deviceId)) {
          return 'DROPPED_REMOTE_WINS';
        }
        await writeTombstone(tx);
        return 'APPLIED';
      });
    }
  }

  const exported = {
    SyncNumberingCoordinator,
    countersWithNext,
    counterForSeries
  };

  root.CashmemoSyncNumbering = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
