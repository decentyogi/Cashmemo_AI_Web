import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const WEB_ROOT = path.resolve(path.dirname(__filename), '..', '..');

const Panels = require(path.join(WEB_ROOT, 'js', 'panelsLogic.js'));

test('Customers badge turns on only when search query or non-ALL due filter is active', () => {
  assert.equal(Panels.isCustomersFilterActive('', 0), false);
  assert.equal(Panels.isCustomersFilterActive('   ', 'ALL'), false);
  assert.equal(Panels.isCustomersFilterActive('Mango', 'ALL'), true);
  assert.equal(Panels.isCustomersFilterActive('', 1), true);
  assert.equal(Panels.isCustomersFilterActive('', 'DUE'), true);
  assert.equal(Panels.isCustomersFilterActive('Ramesh', 'DUE'), true);
});

test('Plant Rates badge turns on when a non-All category is selected', () => {
  assert.equal(Panels.isPlantRatesCategoryActive('All'), false);
  assert.equal(Panels.isPlantRatesCategoryActive('ALL'), false);
  assert.equal(Panels.isPlantRatesCategoryActive('Flower'), true);
  assert.equal(Panels.isPlantRatesCategoryActive('Timber'), true);
});

test('History badge reflects only currently visible Sales/Orders tab filter (PanelBadgeLogicTest)', () => {
  assert.equal(Panels.isHistoryFilterActive(0, 'ALL', 'PENDING'), false);
  assert.equal(Panels.isHistoryFilterActive('sales', 'PENDING_DUE', 'ALL'), true);
  assert.equal(Panels.isHistoryFilterActive('sales', 'PAID', 'ALL'), true);

  assert.equal(Panels.isHistoryFilterActive(1, 'PENDING_DUE', 'ALL'), false);
  assert.equal(Panels.isHistoryFilterActive('orders', 'ALL', 'PENDING'), true);
  assert.equal(Panels.isHistoryFilterActive('orders', 'ALL', 'DELIVERED'), true);
  assert.equal(Panels.isHistoryFilterActive('orders', 'ALL', 'CANCELLED'), true);
});

test('resolveToggleMeta hides dot badge when panel is expanded and updates accessible labels', () => {
  const collapsedWithFilter = Panels.resolveToggleMeta({
    expanded: false,
    hasActiveFilter: true,
    expandLabel: 'Show Customer Filters',
    collapseLabel: 'Hide Customer Filters'
  });
  assert.equal(collapsedWithFilter.showBadgeDot, true);
  assert.equal(collapsedWithFilter.ariaLabel, 'Show Customer Filters');
  assert.equal(collapsedWithFilter.ariaExpanded, 'false');

  const expandedWithFilter = Panels.resolveToggleMeta({
    expanded: true,
    hasActiveFilter: true,
    expandLabel: 'Show Customer Filters',
    collapseLabel: 'Hide Customer Filters'
  });
  assert.equal(expandedWithFilter.showBadgeDot, false);
  assert.equal(expandedWithFilter.ariaLabel, 'Hide Customer Filters');
  assert.equal(expandedWithFilter.ariaExpanded, 'true');
});

test('Panel expand state defaults collapsed and persists within sessionStorage', () => {
  const map = new Map();
  const fakeSession = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v))
  };

  assert.equal(Panels.readPanelExpanded(Panels.PANEL_KEYS.HISTORY_FILTERS, fakeSession), false);
  Panels.writePanelExpanded(Panels.PANEL_KEYS.HISTORY_FILTERS, true, fakeSession);
  assert.equal(Panels.readPanelExpanded(Panels.PANEL_KEYS.HISTORY_FILTERS, fakeSession), true);
  assert.equal(Panels.readPanelExpanded(Panels.PANEL_KEYS.CUSTOMERS_FILTERS, fakeSession), false);
});
