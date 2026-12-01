/**
 * Pure Review Editor Item-Reorder & Tier-Rate helpers.
 * Mirrors ReviewEditorScreen.kt & CashmemoViewModel.kt; zero DOM dependencies.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);

  function moveItemRow(items, fromIndex, toIndex) {
    const list = Array.isArray(items) ? [...items] : [];
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= list.length || toIndex >= list.length) {
      return list;
    }
    const [moved] = list.splice(fromIndex, 1);
    list.splice(toIndex, 0, moved);
    return list.map((it, idx) => ({ ...it, serialNo: idx + 1 }));
  }

  function resolveExpandedItemId(items, currentExpandedId, { pendingExpandNewRow = false } = {}) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return null;
    if (pendingExpandNewRow) {
      return list[list.length - 1]?.id || null;
    }
    if (currentExpandedId && list.some(it => String(it?.id) === String(currentExpandedId))) {
      return currentExpandedId;
    }
    return list[0]?.id || null;
  }

  function computeReorderDragStep({ dragOffsetY = 0, stepPx = 54, currentIndex = 0, itemCount = 0 }) {
    let idx = Number(currentIndex) || 0;
    let offset = Number(dragOffsetY) || 0;
    const step = Math.max(12, Number(stepPx) || 54);
    const halfStep = step * 0.5;
    const maxIdx = Math.max(0, (Number(itemCount) || 0) - 1);
    let swapped = false;

    while (offset > halfStep && idx < maxIdx) {
      idx++;
      offset -= step;
      swapped = true;
    }
    while (offset < -halfStep && idx > 0) {
      idx--;
      offset += step;
      swapped = true;
    }

    return {
      toIndex: idx,
      newOffsetY: offset,
      swapped
    };
  }

  function computeEdgeAutoScrollStep({
    visualCenterInViewport = 0,
    viewportHeight = 0,
    edgeThresholdPx = 64,
    scrollSpeedPx = 12
  }) {
    if (!Number.isFinite(viewportHeight) || viewportHeight <= 0) return 0;
    if (visualCenterInViewport < edgeThresholdPx) return -Math.abs(scrollSpeedPx);
    if (visualCenterInViewport > viewportHeight - edgeThresholdPx) return Math.abs(scrollSpeedPx);
    return 0;
  }

  function getRateRowStatus(item, rates, isWholesale) {
    if (!item) return { status: 'none', plant: null, text: '' };
    const list = Array.isArray(rates) ? rates : [];
    const descClean = String(item.description || '').trim().toLowerCase();
    const plant = item.linkedRateId
      ? list.find(r => String(r?.id) === String(item.linkedRateId))
      : (descClean ? list.find(r => String(r?.name || '').trim().toLowerCase() === descClean) : null);

    if (!plant) return { status: 'none', plant: null, text: '' };

    const tierLabel = isWholesale ? 'wholesale' : 'retail';
    const hasTier = Domain.hasPriceForTier(plant, isWholesale);
    if (!hasTier) {
      return {
        status: 'missing_tier',
        plant,
        tierLabel,
        savedTierPrice: 0,
        text: `No ${tierLabel} rate saved yet`
      };
    }

    const savedTierPrice = Domain.priceForTier(plant, isWholesale);
    const curRate = Number(item.rate) || 0;
    const isCustom = Boolean(item.isCustomPrice) && Math.abs(curRate - savedTierPrice) > 0.009 ||
      Math.abs(curRate - savedTierPrice) > 0.009;

    if (isCustom) {
      return {
        status: 'custom',
        plant,
        tierLabel,
        savedTierPrice,
        text: `Custom — saved ${tierLabel}`
      };
    }
    return {
      status: 'saved',
      plant,
      tierLabel,
      savedTierPrice,
      text: `Saved ${tierLabel}`
    };
  }

  function buildQuickSaveRatePayload(name, rateAmount, isWholesale, nowMs = Date.now()) {
    const cleanName = String(name || '').trim();
    const val = Domain.round2(Math.max(0, Number(rateAmount) || 0));
    return {
      name: cleanName,
      category: '',
      retailPrice: isWholesale ? 0 : val,
      wholesalePrice: isWholesale ? val : 0,
      updatedAt: nowMs
    };
  }

  function applyTierSwitchToItems(items, rates, isWholesale) {
    const rateList = Array.isArray(rates) ? rates : [];
    let updatedCount = 0;
    let customKeptCount = 0;

    const updatedItems = (Array.isArray(items) ? items : []).map(raw => {
      const item = { ...raw };
      if (item.isCustomPrice) {
        customKeptCount++;
        return item;
      }

      let matchedRate = item.linkedRateId
        ? rateList.find(r => String(r?.id) === String(item.linkedRateId))
        : null;

      if (!matchedRate && String(item.description || '').trim()) {
        const cleanDescLower = String(item.description || '').trim().toLowerCase();
        const candidate = rateList.find(r =>
          String(r?.name || '').trim().toLowerCase() === cleanDescLower ||
          Domain.PlantNameMatcher.matches(r?.name, item.description)
        );
        if (candidate) {
          const curRate = Number(item.rate) || 0;
          const rPrice = Number(candidate.retailPrice) || 0;
          const wPrice = Number(candidate.wholesalePrice) || 0;
          if (curRate === 0 || Math.abs(curRate - rPrice) <= 0.009 || (wPrice > 0 && Math.abs(curRate - wPrice) <= 0.009)) {
            matchedRate = candidate;
            item.linkedRateId = candidate.id;
            item.isCustomPrice = false;
          } else {
            item.linkedRateId = candidate.id;
            item.isCustomPrice = true;
            customKeptCount++;
            return item;
          }
        }
      }

      if (matchedRate && Domain.hasPriceForTier(matchedRate, isWholesale)) {
        const nextPrice = Domain.priceForTier(matchedRate, isWholesale);
        item.rate = nextPrice;
        item.amount = Domain.round2((Number(item.quantity) || 0) * nextPrice);
        updatedCount++;
      }

      return item;
    });

    return {
      items: updatedItems,
      updatedCount,
      customKeptCount
    };
  }

  const exported = {
    moveItemRow,
    resolveExpandedItemId,
    computeReorderDragStep,
    computeEdgeAutoScrollStep,
    getRateRowStatus,
    buildQuickSaveRatePayload,
    applyTierSwitchToItems
  };

  root.CashmemoReorderLogic = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
