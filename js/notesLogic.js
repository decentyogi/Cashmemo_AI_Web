/**
 * Pure Notes & To-Do Tasks logic.
 * Mirrors NotesScreen.kt, NotesViewModel.kt, and NotesRepository.kt; zero DOM dependencies.
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);

  function priorityRank(priority) {
    const p = Domain.parseTodoPriority(priority);
    if (p === 'HIGH') return 3;
    if (p === 'LOW') return 1;
    return 2;
  }

  function filterAndSortNotes(notes, query = '') {
    const list = Array.isArray(notes) ? [...notes] : [];
    const q = String(query || '').trim().toLowerCase();
    const filtered = !q
      ? list
      : list.filter(n =>
        String(n?.title || '').toLowerCase().includes(q) ||
        String(n?.body || '').toLowerCase().includes(q) ||
        String(n?.customerName || '').toLowerCase().includes(q)
      );
    filtered.sort((a, b) => {
      const pinDiff = (b?.isPinned ? 1 : 0) - (a?.isPinned ? 1 : 0);
      if (pinDiff !== 0) return pinDiff;
      return (Number(b?.updatedAt) || 0) - (Number(a?.updatedAt) || 0);
    });
    return filtered;
  }

  function filterAndSortTodos(todos, query = '', filter = 'ALL', todayEpochDay = Domain.DateUtils.todayEpochDay()) {
    const list = Array.isArray(todos) ? todos : [];
    const f = String(filter || 'ALL').toUpperCase();
    const q = String(query || '').trim().toLowerCase();

    const filtered = list.filter(task => {
      const isDone = Boolean(task?.isDone);
      const dueDate = String(task?.dueDate || '').trim();
      let matchesFilter = true;
      if (f === 'PENDING') matchesFilter = !isDone;
      else if (f === 'OVERDUE') matchesFilter = !isDone && Domain.DateUtils.isOverdue(dueDate, todayEpochDay);
      else if (f === 'DONE') matchesFilter = isDone;
      if (!matchesFilter) return false;
      if (!q) return true;
      return (
        String(task?.title || '').toLowerCase().includes(q) ||
        String(task?.customerName || '').toLowerCase().includes(q) ||
        dueDate.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      const doneDiff = (a?.isDone ? 1 : 0) - (b?.isDone ? 1 : 0);
      if (doneDiff !== 0) return doneDiff;

      if (!a?.isDone && !b?.isDone) {
        const keyA = Domain.DateUtils.dateSortKey(a?.dueDate);
        const keyB = Domain.DateUtils.dateSortKey(b?.dueDate);
        if (keyA !== keyB) return keyA - keyB;

        const priDiff = priorityRank(b?.priority) - priorityRank(a?.priority);
        if (priDiff !== 0) return priDiff;
      }

      const tsA = a?.isDone ? (Number(a?.doneAt) || 0) : (Number(a?.createdAt) || 0);
      const tsB = b?.isDone ? (Number(b?.doneAt) || 0) : (Number(b?.createdAt) || 0);
      return tsB - tsA;
    });
  }

  function bucketTodosForDisplay(sortedTodos, todayEpochDay = Domain.DateUtils.todayEpochDay()) {
    const overdue = [];
    const today = [];
    const tomorrow = [];
    const upcoming = [];
    const nodue = [];
    const done = [];

    for (const task of (Array.isArray(sortedTodos) ? sortedTodos : [])) {
      if (task?.isDone) {
        done.push(task);
        continue;
      }
      const due = String(task?.dueDate || '').trim();
      if (!due) {
        nodue.push(task);
      } else if (Domain.DateUtils.isOverdue(due, todayEpochDay)) {
        overdue.push(task);
      } else if (Domain.DateUtils.isToday(due, todayEpochDay)) {
        today.push(task);
      } else if (Domain.DateUtils.isTomorrow(due, todayEpochDay)) {
        tomorrow.push(task);
      } else {
        upcoming.push(task);
      }
    }

    return [
      { key: 'overdue', title: 'Overdue', tone: 'red', tasks: overdue },
      { key: 'today', title: 'Today', tone: 'green', tasks: today },
      { key: 'tomorrow', title: 'Tomorrow', tone: 'amber', tasks: tomorrow },
      { key: 'upcoming', title: 'Upcoming', tone: 'maroon', tasks: upcoming },
      { key: 'nodue', title: 'No Due Date', tone: 'muted', tasks: nodue },
      { key: 'done', title: 'Completed', tone: 'muted', tasks: done }
    ].filter(s => s.tasks.length > 0);
  }

  function computeNotesCounts(notes, todos, todayEpochDay = Domain.DateUtils.todayEpochDay()) {
    const nList = Array.isArray(notes) ? notes : [];
    const tList = Array.isArray(todos) ? todos : [];
    const pendingTodosCount = tList.filter(t => !t?.isDone).length;
    const overdueTodosCount = tList.filter(t => !t?.isDone && Domain.DateUtils.isOverdue(t?.dueDate, todayEpochDay)).length;
    return {
      totalNotesCount: nList.length,
      pendingTodosCount,
      overdueTodosCount
    };
  }

  function formatAppendDateLine(body, todayStr = Domain.DateUtils.todayDdMmYyyy()) {
    const raw = String(body || '');
    const prefix = `${todayStr} — `;
    if (!raw.trim()) return prefix;
    return `${raw.replace(/\s+$/, '')}\n${prefix}`;
  }

  function buildOrderReminderFields(order) {
    const cust = String(order?.customerName || '').trim();
    const num = String(order?.memoNumber || '').trim();
    const title = cust ? `Follow up Order #${num} (${cust})` : `Follow up Order #${num}`;
    return {
      title,
      dueDate: String(order?.dueDate || '').trim(),
      priority: 'HIGH',
      customerName: cust
    };
  }

  const exported = {
    priorityRank,
    filterAndSortNotes,
    filterAndSortTodos,
    bucketTodosForDisplay,
    computeNotesCounts,
    formatAppendDateLine,
    buildOrderReminderFields
  };

  root.CashmemoNotesLogic = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
