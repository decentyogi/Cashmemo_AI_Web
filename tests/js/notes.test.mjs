import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Domain = require('../../js/domain.js');
const NotesLogic = require('../../js/notesLogic.js');

test('filterAndSortNotes keeps pinned notes first and searches title, body, customerName', () => {
  const notes = [
    { id: 'n1', title: 'Soil mix', body: 'Red clay 40%', customerName: 'Amit', isPinned: false, updatedAt: 5000 },
    { id: 'n2', title: 'Delivery trucks', body: 'Call driver', customerName: 'Babloo', isPinned: true, updatedAt: 1000 },
    { id: 'n3', title: 'Watering schedule', body: 'Morning only', customerName: '', isPinned: true, updatedAt: 3000 }
  ];

  const sortedAll = NotesLogic.filterAndSortNotes(notes, '');
  assert.deepEqual(sortedAll.map(n => n.id), ['n3', 'n2', 'n1']);

  const searchCust = NotesLogic.filterAndSortNotes(notes, 'amit');
  assert.deepEqual(searchCust.map(n => n.id), ['n1']);
});

test('filterAndSortTodos & bucketTodosForDisplay sort Overdue/Today/Tomorrow/Upcoming/NoDue/Done cleanly', () => {
  const todayDay = Domain.DateUtils.parseDdMmYyyyEpochDay('10/12/2026');
  const todos = [
    { id: 't_done', title: 'Completed job', dueDate: '01/12/2026', priority: 'HIGH', isDone: true, doneAt: 9000, createdAt: 100 },
    { id: 't_nodue', title: 'No date low', dueDate: '', priority: 'LOW', isDone: false, createdAt: 200 },
    { id: 't_up', title: 'Next week', dueDate: '16/12/2026', priority: 'MEDIUM', isDone: false, createdAt: 300 },
    { id: 't_tom', title: 'Tomorrow task', dueDate: '11/12/2026', priority: 'LOW', isDone: false, createdAt: 400 },
    { id: 't_tod_low', title: 'Today low', dueDate: '10/12/2026', priority: 'LOW', isDone: false, createdAt: 500 },
    { id: 't_tod_hi', title: 'Today high', dueDate: '10/12/2026', priority: 'HIGH', isDone: false, createdAt: 450 },
    { id: 't_over', title: 'Overdue task', dueDate: '08/12/2026', priority: 'MEDIUM', isDone: false, createdAt: 600 }
  ];

  const counts = NotesLogic.computeNotesCounts([{}, {}], todos, todayDay);
  assert.equal(counts.totalNotesCount, 2);
  assert.equal(counts.pendingTodosCount, 6);
  assert.equal(counts.overdueTodosCount, 1);

  const sortedAll = NotesLogic.filterAndSortTodos(todos, '', 'ALL', todayDay);
  assert.deepEqual(
    sortedAll.map(t => t.id),
    ['t_over', 't_tod_hi', 't_tod_low', 't_tom', 't_up', 't_nodue', 't_done']
  );

  const sections = NotesLogic.bucketTodosForDisplay(sortedAll, todayDay);
  assert.deepEqual(sections.map(s => s.key), ['overdue', 'today', 'tomorrow', 'upcoming', 'nodue', 'done']);
  assert.deepEqual(sections[0].tasks.map(t => t.id), ['t_over']);
  assert.deepEqual(sections[1].tasks.map(t => t.id), ['t_tod_hi', 't_tod_low']);
  assert.deepEqual(sections[5].tasks.map(t => t.id), ['t_done']);

  const overdueOnly = NotesLogic.filterAndSortTodos(todos, '', 'OVERDUE', todayDay);
  assert.deepEqual(overdueOnly.map(t => t.id), ['t_over']);
  const doneOnly = NotesLogic.filterAndSortTodos(todos, '', 'DONE', todayDay);
  assert.deepEqual(doneOnly.map(t => t.id), ['t_done']);
});

test('formatAppendDateLine and buildOrderReminderFields match Kotlin NotesScreen/NotesViewModel', () => {
  assert.equal(NotesLogic.formatAppendDateLine('', '10/12/2026'), '10/12/2026 — ');
  assert.equal(NotesLogic.formatAppendDateLine('First line  \n', '10/12/2026'), 'First line\n10/12/2026 — ');

  const rem = NotesLogic.buildOrderReminderFields({
    memoNumber: '104',
    customerName: 'Kishan Verma',
    dueDate: '12/12/2026'
  });
  assert.equal(rem.title, 'Follow up Order #104 (Kishan Verma)');
  assert.equal(rem.dueDate, '12/12/2026');
  assert.equal(rem.priority, 'HIGH');
  assert.equal(rem.customerName, 'Kishan Verma');
});
