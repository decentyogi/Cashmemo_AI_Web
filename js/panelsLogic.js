/**
 * Pure state & badge predicates for Collapsible Filter Panels across
 * History, Ledger -> Customers, and Ledger -> Plant Rates.
 * Mirrors PanelToggleButton.kt, PanelBadgeLogicTest.kt, CatalogLedgerScreen.kt,
 * and HistoryDashboardScreen.kt (session-scoped expand state + dot badge).
 */
(function (root) {
  'use strict';

  const SESSION_PREFIX = 'cashmemo.panel.';
  const PANEL_KEYS = Object.freeze({
    HISTORY_FILTERS: 'historyFilters',
    CUSTOMERS_FILTERS: 'customersFilters',
    PLANT_RATES_TOOLS: 'plantRatesTools'
  });

  function isCustomersFilterActive(searchQuery, filterMode) {
    if (String(searchQuery || '').trim().length > 0) return true;
    if (filterMode === undefined || filterMode === null || filterMode === 0) return false;
    const str = String(filterMode).trim().toUpperCase();
    return str !== '' && str !== 'ALL' && str !== '0';
  }

  function isPlantRatesCategoryActive(selectedCategory) {
    const clean = String(selectedCategory || 'ALL').trim();
    if (!clean) return false;
    return clean.toUpperCase() !== 'ALL';
  }

  function isHistoryFilterActive(tabOrPage, memoFilter, orderFilter) {
    const isOrders = tabOrPage === 1 || String(tabOrPage || '').trim().toLowerCase() === 'orders';
    if (isOrders) {
      return String(orderFilter || 'ALL').trim().toUpperCase() !== 'ALL';
    }
    return String(memoFilter || 'ALL').trim().toUpperCase() !== 'ALL';
  }

  function resolveToggleMeta({
    expanded = false,
    hasActiveFilter = false,
    expandLabel = 'Show Filters',
    collapseLabel = 'Hide Filters'
  } = {}) {
    const exp = Boolean(expanded);
    const active = Boolean(hasActiveFilter);
    return {
      expanded: exp,
      showBadgeDot: active && !exp,
      ariaLabel: exp ? collapseLabel : expandLabel,
      ariaExpanded: exp ? 'true' : 'false',
      stateLabel: exp ? 'Expanded' : 'Collapsed'
    };
  }

  function defaultSessionStorage() {
    try {
      return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
    } catch (_e) {
      return null;
    }
  }

  function readPanelExpanded(key, storage = defaultSessionStorage()) {
    if (!storage) return false;
    try {
      return storage.getItem(SESSION_PREFIX + String(key)) === '1';
    } catch (_e) {
      return false;
    }
  }

  function writePanelExpanded(key, expanded, storage = defaultSessionStorage()) {
    const val = Boolean(expanded);
    if (!storage) return val;
    try {
      storage.setItem(SESSION_PREFIX + String(key), val ? '1' : '0');
    } catch (_e) {}
    return val;
  }

  const exported = {
    SESSION_PREFIX,
    PANEL_KEYS,
    isCustomersFilterActive,
    isPlantRatesCategoryActive,
    isHistoryFilterActive,
    resolveToggleMeta,
    readPanelExpanded,
    writePanelExpanded
  };

  root.CashmemoPanelsLogic = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
