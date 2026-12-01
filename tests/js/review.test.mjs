import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Domain = require('../../js/domain.js');
const ReorderLogic = require('../../js/reorderLogic.js');

test('moveItemRow & resolveExpandedItemId keep active item identity across drag reordering', () => {
  const items = [
    { id: 'itm_a', serialNo: 1, description: 'Mango', quantity: 1, rate: 100, amount: 100 },
    { id: 'itm_b', serialNo: 2, description: 'Guava', quantity: 2, rate: 80, amount: 160 },
    { id: 'itm_c', serialNo: 3, description: 'Rose', quantity: 3, rate: 50, amount: 150 }
  ];

  // Expand itm_b before dragging it down to position 2
  const expanded = ReorderLogic.resolveExpandedItemId(items, 'itm_b');
  assert.equal(expanded, 'itm_b');

  const moved = ReorderLogic.moveItemRow(items, 1, 2);
  assert.deepEqual(moved.map(i => i.id), ['itm_a', 'itm_c', 'itm_b']);
  assert.deepEqual(moved.map(i => i.serialNo), [1, 2, 3]);

  // Active expanded ID remains itm_b at its new index 2
  assert.equal(ReorderLogic.resolveExpandedItemId(moved, 'itm_b'), 'itm_b');

  // If removed, falls back to first; if pendingExpandNewRow, expands last row
  const withoutB = moved.filter(i => i.id !== 'itm_b');
  assert.equal(ReorderLogic.resolveExpandedItemId(withoutB, 'itm_b'), 'itm_a');
  assert.equal(ReorderLogic.resolveExpandedItemId(withoutB, 'itm_a', { pendingExpandNewRow: true }), 'itm_c');
});

test('computeReorderDragStep & computeEdgeAutoScrollStep calculate swaps and scroll velocity', () => {
  const stepDown = ReorderLogic.computeReorderDragStep({ dragOffsetY: 35, stepPx: 54, currentIndex: 0, itemCount: 3 });
  assert.equal(stepDown.swapped, true);
  assert.equal(stepDown.toIndex, 1);
  assert.equal(stepDown.newOffsetY, 35 - 54);

  const stepUp = ReorderLogic.computeReorderDragStep({ dragOffsetY: -60, stepPx: 54, currentIndex: 2, itemCount: 3 });
  assert.equal(stepUp.swapped, true);
  assert.equal(stepUp.toIndex, 1);
  assert.equal(stepUp.newOffsetY, -60 + 54);

  assert.equal(ReorderLogic.computeEdgeAutoScrollStep({ visualCenterInViewport: 20, viewportHeight: 700 }), -12);
  assert.equal(ReorderLogic.computeEdgeAutoScrollStep({ visualCenterInViewport: 680, viewportHeight: 700 }), 12);
  assert.equal(ReorderLogic.computeEdgeAutoScrollStep({ visualCenterInViewport: 350, viewportHeight: 700 }), 0);
});

test('tier-aware rate save, missing-tier hint, and tier switch preserve custom prices', () => {
  // Active-tier-only quick save: Wholesale saves only wholesalePrice, Retail = 0
  const whPayload = ReorderLogic.buildQuickSaveRatePayload('Ashoka', 45, true, 1234);
  assert.equal(whPayload.retailPrice, 0);
  assert.equal(whPayload.wholesalePrice, 45);

  const retPayload = ReorderLogic.buildQuickSaveRatePayload('Ashoka', 70, false, 1234);
  assert.equal(retPayload.retailPrice, 70);
  assert.equal(retPayload.wholesalePrice, 0);

  const rates = [
    { id: 'r_retail_only', name: 'Teak', retailPrice: 100, wholesalePrice: 0 },
    { id: 'r_both', name: 'Mango', retailPrice: 150, wholesalePrice: 110 }
  ];

  // Switching to wholesale shows missing_tier message when wholesalePrice == 0
  const statusMissing = ReorderLogic.getRateRowStatus(
    { id: 'i1', description: 'Teak', rate: 100, linkedRateId: 'r_retail_only' },
    rates,
    true
  );
  assert.equal(statusMissing.status, 'missing_tier');
  assert.equal(statusMissing.text, 'No wholesale rate saved yet');

  // Matching tier -> saved; custom price -> custom
  const statusSaved = ReorderLogic.getRateRowStatus(
    { id: 'i2', description: 'Mango', rate: 110, linkedRateId: 'r_both' },
    rates,
    true
  );
  assert.equal(statusSaved.status, 'saved');

  const statusCustom = ReorderLogic.getRateRowStatus(
    { id: 'i2', description: 'Mango', rate: 125, linkedRateId: 'r_both', isCustomPrice: true },
    rates,
    true
  );
  assert.equal(statusCustom.status, 'custom');

  // applyTierSwitchToItems switches Mango (150->110), skips Teak (no wholesalePrice), keeps custom item
  globalThis.CashmemoDomain = Domain;
  const switched = ReorderLogic.applyTierSwitchToItems(
    [
      { id: 'i1', description: 'Teak', quantity: 2, rate: 100, amount: 200, linkedRateId: 'r_retail_only', isCustomPrice: false },
      { id: 'i2', description: 'Mango', quantity: 3, rate: 150, amount: 450, linkedRateId: 'r_both', isCustomPrice: false },
      { id: 'i3', description: 'Mango', quantity: 1, rate: 199, amount: 199, linkedRateId: 'r_both', isCustomPrice: true }
    ],
    rates,
    true
  );
  assert.equal(switched.updatedCount, 1);
  assert.equal(switched.customKeptCount, 1);
  assert.equal(switched.items[0].rate, 100); // untouched when wholesalePrice == 0
  assert.equal(switched.items[1].rate, 110); // updated to wholesale
  assert.equal(switched.items[2].rate, 199); // custom preserved
});
