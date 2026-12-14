/**
 * Deterministic LWW conflict resolution and legacy content-matching for Cashmemo Central Sync.
 * Mirrors domain/sync/LwwResolver.kt & domain/sync/LegacyRecordMatcher.kt verbatim.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('../domain.js') : null);
  const Models = root.CashmemoSyncModels || (typeof require === 'function' ? require('./syncModels.js') : null);
  const Photo = root.CashmemoPhoto || (typeof require === 'function' ? require('../customerPhoto.js') : null);

  function sanitizeValidPhotoBase64(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (!Photo || typeof Photo.decodeValidSyncedPhotoBytes !== 'function') return '';
    const bytes = Photo.decodeValidSyncedPhotoBytes(trimmed);
    return bytes ? Photo.encodeBase64(bytes) : '';
  }

  function shouldRemoteWin(localUpdatedAt, localDeviceId, remoteUpdatedAt, remoteDeviceId) {
    const lu = Number(localUpdatedAt) || 0;
    const ru = Number(remoteUpdatedAt) || 0;
    if (ru !== lu) return ru > lu;
    const lDev = String(localDeviceId || '');
    const rDev = String(remoteDeviceId || '');
    if (!rDev && !lDev) return false;
    return rDev > lDev;
  }

  function shouldApplyPull(localUpdatedAt, localDeviceId, localHasPending, remoteUpdatedAt, remoteDeviceId) {
    const lu = Number(localUpdatedAt) || 0;
    const ru = Number(remoteUpdatedAt) || 0;
    if (ru !== lu) return ru > lu;
    const lDev = String(localDeviceId || '');
    const rDev = String(remoteDeviceId || '');
    if (!localHasPending && rDev === lDev) return true;
    return rDev > lDev;
  }

  /**
   * Customer derived fields are NEVER uploaded as truth; recomputed locally on each device.
   * Optional photoBase64 is attached only when a valid <= 40 KB photo is present, omitted otherwise.
   */
  function sanitizeCustomerForRemote(customer, photoBase64 = null) {
    const c = customer || {};
    const out = {
      id: String(c.id || ''),
      name: String(c.name || ''),
      phoneNumber: String(c.phoneNumber || ''),
      address: String(c.address || ''),
      outstandingBalance: 0.0,
      totalPurchased: 0.0,
      totalPaid: 0.0,
      lastPromiseNote: '',
      lastTransactionAt: 0,
      createdAt: Number(c.createdAt) || 0
    };
    const candidateB64 = photoBase64 != null ? photoBase64 : c.photoBase64;
    const cleanB64 = sanitizeValidPhotoBase64(candidateB64);
    if (cleanB64) out.photoBase64 = cleanB64;
    return out;
  }

  /**
   * Merge remote customer identity fields while preserving existing local derived ledger totals
   * until recalculateCustomers recomputes from bills + payments.
   */
  function mergeRemoteCustomerPreservingDerived(remote, existingLocal) {
    const r = remote || {};
    const ex = existingLocal || null;
    const rCreated = Number(r.createdAt) || 0;
    const lCreated = Number(ex?.createdAt) || 0;
    const out = {
      id: String(r.id || ''),
      name: String(r.name || ''),
      phoneNumber: String(r.phoneNumber || ''),
      address: String(r.address || ''),
      outstandingBalance: Number(ex?.outstandingBalance) || 0.0,
      totalPurchased: Number(ex?.totalPurchased) || 0.0,
      totalPaid: Number(ex?.totalPaid) || 0.0,
      lastPromiseNote: String(ex?.lastPromiseNote || 'Fully Paid') || 'Fully Paid',
      lastTransactionAt: Number(ex?.lastTransactionAt) || 0,
      createdAt: rCreated > 0 ? rCreated : lCreated
    };
    if (Object.prototype.hasOwnProperty.call(r, 'photoBase64')) {
      out.photoBase64 = r.photoBase64;
    }
    return out;
  }

  function resolveMergedCounter(localCounter, serverCounter) {
    return Math.max(Number(localCounter) || 0, Number(serverCounter) || 0);
  }

  /**
   * JOIN deduplication matching rules from LegacyRecordMatcher.kt.
   */
  const LegacyRecordMatcher = {
    findMatchingBill(remoteBill, localList) {
      if (!remoteBill) return null;
      const list = Array.isArray(localList) ? localList : [];
      const byId = list.find(b => String(b.id) === String(remoteBill.id));
      if (byId) return byId;

      const rNum = String(remoteBill.memoNumber || '').trim();
      const rDate = String(remoteBill.date || '').trim();
      const rName = String(remoteBill.customerName || '').trim().toLowerCase();
      const rType = String(remoteBill.memoType || 'CASH').trim().toUpperCase() === 'ORDER' ? 'ORDER' : 'CASH';

      return list.find(b => {
        const bType = Domain
          ? Domain.parseMemoType(b.memoType)
          : (String(b.memoType || 'CASH').trim().toUpperCase() === 'ORDER' ? 'ORDER' : 'CASH');
        return (
          String(b.memoNumber || '').trim() === rNum &&
          String(b.date || '').trim() === rDate &&
          String(b.customerName || '').trim().toLowerCase() === rName &&
          bType === rType
        );
      }) || null;
    },

    findMatchingCustomer(remoteCust, localList) {
      if (!remoteCust) return null;
      const list = Array.isArray(localList) ? localList : [];
      const byId = list.find(c => String(c.id) === String(remoteCust.id));
      if (byId) return byId;
      if (Domain && Domain.CustomerMatcher) {
        return Domain.CustomerMatcher.findMatch(list, remoteCust.name, remoteCust.phoneNumber);
      }
      return null;
    },

    findMatchingPlantRate(remoteRate, localList) {
      if (!remoteRate) return null;
      const list = Array.isArray(localList) ? localList : [];
      const byId = list.find(r => String(r.id) === String(remoteRate.id));
      if (byId) return byId;
      if (Domain && Domain.PlantNameMatcher) {
        return list.find(r => Domain.PlantNameMatcher.matches(r.name, remoteRate.name)) || null;
      }
      return null;
    }
  };

  /**
   * Content map comparison helper for push LWW & envelope normalization.
   */
  function normalizeUpdatedTimestamp(candidate, fallback) {
    const n = Number(candidate) || 0;
    const f = Number(fallback) || 0;
    return n > f ? n : f;
  }

  const exported = {
    shouldRemoteWin,
    shouldApplyPull,
    sanitizeCustomerForRemote,
    mergeRemoteCustomerPreservingDerived,
    resolveMergedCounter,
    LegacyRecordMatcher,
    normalizeUpdatedTimestamp,
    Models
  };

  root.CashmemoLwwResolver = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
