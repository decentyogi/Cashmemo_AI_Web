/**
 * Pure History Dashboard logic for Sales (Cash Memos) & Orders pager tabs.
 * Mirrors HistoryDashboardScreen.kt & CashmemoViewModel.kt; zero DOM dependencies.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);
  const RF = root.CashmemoRollForward || (typeof require === 'function' ? require('./rollForward.js') : null);

  function resolveTargets(memos, targetsOrOpts) {
    if (!targetsOrOpts) return {};
    if (Array.isArray(targetsOrOpts.customers)) {
      return RF ? RF.computeAcrossMemos(memos, targetsOrOpts.customers) : {};
    }
    if (targetsOrOpts.targets && typeof targetsOrOpts.targets === 'object') {
      return targetsOrOpts.targets;
    }
    return typeof targetsOrOpts === 'object' ? targetsOrOpts : {};
  }

  function computeDashboardStats(cashMemos, payments, rollForwardTargets = {}) {
    const memos = (Array.isArray(cashMemos) ? cashMemos : []).filter(
      m => Domain.parseMemoType(m?.memoType) !== 'ORDER'
    );
    const targets = resolveTargets(memos, rollForwardTargets);
    const payList = Array.isArray(payments) ? payments : [];
    const totalSales = Domain.round2(memos.reduce((sum, m) => sum + (Number(m?.grandTotal) || 0), 0));
    const directPaid = memos.reduce((sum, m) => sum + (Number(m?.paidAmount) || 0), 0);
    const laterPaidSum = payList.reduce((sum, p) => sum + (Number(p?.amount) || 0), 0);
    const totalCollected = Domain.round2(directPaid + laterPaidSum);
    const totalPendingDues = Domain.round2(
      memos.reduce((sum, m) => sum + (RF ? RF.effectiveDueOf(m, targets) : Domain.effectiveDue(m)), 0)
    );
    return {
      totalMemos: memos.length,
      totalSales,
      totalCollected,
      totalPendingDues
    };
  }

  function computeOrderStats(orders) {
    const list = (Array.isArray(orders) ? orders : []).filter(
      o => Domain.parseMemoType(o?.memoType) === 'ORDER'
    );
    const active = list.filter(o => Domain.parseOrderStatus(o?.orderStatus) !== 'CANCELLED');
    const pending = list.filter(o => Domain.parseOrderStatus(o?.orderStatus) === 'PENDING');
    return {
      totalOrders: list.length,
      pendingCount: pending.length,
      advanceCollected: Domain.round2(active.reduce((sum, o) => sum + (Number(o?.paidAmount) || 0), 0)),
      pendingBalance: Domain.round2(pending.reduce((sum, o) => sum + (Number(o?.balanceDue) || 0), 0))
    };
  }

  function matchesQueryAndDate(memo, query = '', selectedDate = '') {
    const q = String(query || '').trim().toLowerCase();
    const d = String(selectedDate || '').trim();
    if (d && String(memo?.date || '').trim() !== d) return false;
    if (!q) return true;
    const fields = [
      memo?.memoNumber,
      memo?.customerName,
      memo?.customerMobile,
      memo?.customerAddress,
      memo?.date,
      memo?.dueDate
    ];
    if (fields.some(f => String(f || '').toLowerCase().includes(q))) return true;
    const items = Array.isArray(memo?.items) ? memo.items : [];
    return items.some(it => String(it?.description || '').toLowerCase().includes(q));
  }

  function filterMemos(cashMemos, query = '', selectedDate = '', filter = 'ALL', rollForwardTargets = {}) {
    const f = String(filter || 'ALL').toUpperCase();
    const memos = (Array.isArray(cashMemos) ? cashMemos : [])
      .filter(m => Domain.parseMemoType(m?.memoType) !== 'ORDER');
    const targets = resolveTargets(memos, rollForwardTargets);
    return memos.filter(m => {
      const pending = RF ? RF.isBillPendingDue(m, targets) : Domain.hasEffectivePendingDue(m);
      if (f === 'PENDING_DUE' && !pending) return false;
      if (f === 'PAID' && pending) return false;
      return matchesQueryAndDate(m, query, selectedDate);
    });
  }

  function orderStatusSortRank(order) {
    const st = Domain.parseOrderStatus(order?.orderStatus);
    if (st === 'PENDING') return 0;
    if (st === 'DELIVERED') return 1;
    return 2;
  }

  function filterOrders(orders, query = '', selectedDate = '', filter = 'ALL') {
    const f = String(filter || 'ALL').toUpperCase();
    return (Array.isArray(orders) ? orders : [])
      .filter(o => Domain.parseMemoType(o?.memoType) === 'ORDER')
      .filter(o => {
        const st = Domain.parseOrderStatus(o?.orderStatus);
        if (f !== 'ALL' && st !== f) return false;
        return matchesQueryAndDate(o, query, selectedDate);
      })
      .sort((a, b) => {
        const rankDiff = orderStatusSortRank(a) - orderStatusSortRank(b);
        if (rankDiff !== 0) return rankDiff;
        const aPending = Domain.parseOrderStatus(a?.orderStatus) === 'PENDING';
        const bPending = Domain.parseOrderStatus(b?.orderStatus) === 'PENDING';
        if (aPending && bPending) {
          const aDue = Domain.DateUtils.dateSortKey(a?.dueDate);
          const bDue = Domain.DateUtils.dateSortKey(b?.dueDate);
          if (aDue !== bDue) return aDue - bDue;
        }
        return (Number(b?.createdAt) || 0) - (Number(a?.createdAt) || 0);
      });
  }

  function groupMemosByDate(filteredMemos, rollForwardTargets = {}) {
    const list = Array.isArray(filteredMemos) ? filteredMemos : [];
    const targets = resolveTargets(list, rollForwardTargets);
    const map = new Map();
    for (const m of list) {
      const key = String(m?.date || '').trim() || 'Undated';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(m);
    }

    const groups = [];
    for (const [dateKey, dayMemos] of map.entries()) {
      const daySales = Domain.round2(dayMemos.reduce((s, m) => s + (Number(m?.grandTotal) || 0), 0));
      const dayCollected = Domain.round2(dayMemos.reduce((s, m) => s + Domain.effectivePaid(m), 0));
      const dayDue = Domain.round2(
        dayMemos.reduce((s, m) => s + (RF ? RF.effectiveDueOf(m, targets) : Domain.effectiveDue(m)), 0)
      );
      const maxCreated = dayMemos.reduce((mx, m) => Math.max(mx, Number(m?.createdAt) || 0), 0);
      const epochDay = Domain.DateUtils.parseDdMmYyyyEpochDay(dateKey);
      groups.push({
        dateKey,
        bills: dayMemos,
        daySales,
        dayCollected,
        dayDue,
        maxCreated,
        epochDay
      });
    }

    groups.sort((a, b) => {
      const aDay = a.epochDay === null ? Number.MIN_SAFE_INTEGER : a.epochDay;
      const bDay = b.epochDay === null ? Number.MIN_SAFE_INTEGER : b.epochDay;
      if (bDay !== aDay) return bDay - aDay;
      return b.maxCreated - a.maxCreated;
    });

    return groups;
  }

  function isOrderOverdue(order, todayEpochDay = Domain.DateUtils.todayEpochDay()) {
    return (
      Domain.parseOrderStatus(order?.orderStatus) === 'PENDING' &&
      Domain.DateUtils.isOverdue(order?.dueDate, todayEpochDay)
    );
  }

  const exported = {
    computeDashboardStats,
    computeOrderStats,
    matchesQueryAndDate,
    filterMemos,
    filterOrders,
    groupMemosByDate,
    isOrderOverdue
  };

  root.CashmemoHistoryLogic = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
