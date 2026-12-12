/**
 * Pure UI string/spec resolvers and state helpers for Central Sync UI.
 * Mirrors strings.xml, SyncStatusChip.kt, CentralSyncSettingsSection.kt, SyncEditorAndHistoryComponents.kt.
 */
(function (root) {
  'use strict';

  function formatSyncTimestamp(epochMs, nowMs = Date.now()) {
    const ms = Number(epochMs) || 0;
    if (ms <= 0) return 'Never';
    const diff = nowMs - ms;
    if (diff >= 0 && diff < 60000) return 'Just now';
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return 'Never';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dd = String(d.getDate()).padStart(2, '0');
    const mon = months[d.getMonth()];
    let hr = d.getHours();
    const ap = hr >= 12 ? 'PM' : 'AM';
    hr = hr % 12 || 12;
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd} ${mon}, ${String(hr).padStart(2, '0')}:${min} ${ap}`;
  }

  function resolvePlainStatusLine(syncUiState) {
    if (!syncUiState || !syncUiState.syncEnabled) return 'Sync is off';
    if (syncUiState.connection === 'OFFLINE') {
      return 'Offline — changes saved safely on this device';
    }
    const status = syncUiState.status || { kind: 'OFF' };
    switch (status.kind) {
      case 'CONNECTING':
        return 'Connecting to cloud…';
      case 'SYNCED':
        return 'All changes synced across devices';
      case 'SYNCING':
        return `Uploading ${Number(status.pendingCount) || 0} local changes…`;
      case 'NEEDS_ATTENTION':
        return status.reason ? `Needs attention: ${status.reason}` : 'Needs attention';
      default:
        return 'Sync is off';
    }
  }

  function resolveSectionSummary(syncUiState) {
    if (!syncUiState || !syncUiState.syncEnabled) return 'Off — Local Device Only';
    if (!syncUiState.auth || syncUiState.auth.kind !== 'SIGNED_IN') {
      return 'On — Sign In Required';
    }
    if (!syncUiState.hasFirebaseConfig) {
      return 'On — Firebase Setup Required';
    }
    return resolvePlainStatusLine(syncUiState);
  }

  function resolveChipSpec(syncUiState) {
    if (!syncUiState || !syncUiState.syncEnabled || syncUiState.status?.kind === 'OFF') {
      return { visible: false, kind: 'OFF', label: 'Off', tone: 'neutral' };
    }
    if (syncUiState.connection === 'OFFLINE') {
      return { visible: true, kind: 'OFFLINE', label: 'Offline', tone: 'neutral' };
    }
    const status = syncUiState.status || { kind: 'CONNECTING' };
    switch (status.kind) {
      case 'CONNECTING':
        return { visible: true, kind: 'CONNECTING', label: 'Connecting…', tone: 'green' };
      case 'SYNCING': {
        const count = Number(status.pendingCount) || 0;
        return {
          visible: true,
          kind: 'SYNCING',
          label: count > 0 ? `Syncing (${count})` : 'Syncing…',
          tone: 'amber'
        };
      }
      case 'ATTENTION':
      case 'NEEDS_ATTENTION':
        return { visible: true, kind: 'ATTENTION', label: 'Needs Attention', tone: 'red' };
      case 'SYNCED':
      default:
        return { visible: true, kind: 'SYNCED', label: 'Synced', tone: 'green' };
    }
  }

  function createDefaultCentralSyncUiState() {
    return {
      syncEnabled: false,
      hasFirebaseConfig: false,
      auth: { kind: 'SIGNED_OUT', email: '' },
      connection: 'ONLINE',
      status: { kind: 'OFF' },
      pendingCount: 0,
      lastSyncAt: 0,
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
      conflicts: [],
      liveNextMemoNumber: 1001,
      liveNextOrderNumber: 101,
      billMetaById: {}
    };
  }

  const exported = {
    formatSyncTimestamp,
    resolvePlainStatusLine,
    resolveSectionSummary,
    resolveChipSpec,
    createDefaultCentralSyncUiState
  };

  root.CashmemoSyncUiHelpers = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
