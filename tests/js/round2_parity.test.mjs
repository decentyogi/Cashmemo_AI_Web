import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, '..', '..');

const RollForward = require(path.join(ROOT, 'js', 'rollForward.js'));

function makeRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

test('CashmemoDomain.round2 matches CashmemoRollForward.round2 on 300,000 seeded values and half-paisa edges', () => {
  const domainSrc = fs.readFileSync(path.join(ROOT, 'js', 'domain.js'), 'utf8');
  const win = {};
  new Function('window', domainSrc)(win);
  assert.equal(typeof win.CashmemoDomain?.round2, 'function');

  const exactEdges = [
    0, -0, NaN, Infinity, -Infinity,
    74.835, -74.835, -847.585, 847.585, 8655.505, -8655.505,
    1.005, -1.005, 2.675, -2.675, -0.001, 0.001, 0.0049, 0.005, -0.005,
    1e21, -1e21, 1e-8, -1e-8
  ];
  for (const v of exactEdges) {
    assert.ok(
      Object.is(win.CashmemoDomain.round2(v), RollForward.round2(v)),
      `Mismatch on edge ${v}: domain=${win.CashmemoDomain.round2(v)}, rf=${RollForward.round2(v)}`
    );
  }
  assert.equal(win.CashmemoDomain.round2(74.835), 74.84);
  assert.equal(win.CashmemoDomain.round2(-847.585), -847.59);
  assert.equal(win.CashmemoDomain.round2(8655.505), 8655.51);

  const rand = makeRng(20261214);
  for (let i = 0; i < 300000; i++) {
    const sign = (i % 3 === 0) ? -1 : 1;
    let val;
    if (i % 4 === 0) {
      // Half-paisa constructed cleanly: N.XY5
      const base = Math.floor(rand() * 1000000);
      val = sign * Number(`${Math.floor(base / 100)}.${String(base % 100).padStart(2, '0')}5`);
    } else {
      val = sign * (rand() * 1e6) / (1 + Math.floor(rand() * 1000));
    }
    const got = win.CashmemoDomain.round2(val);
    const want = RollForward.round2(val);
    if (!Object.is(got, want)) {
      assert.fail(`Mismatch at #${i} val=${val}: domain=${got}, rf=${want}`);
    }
  }
});

test('billRenderer.round2 delegates to CashmemoDomain.round2 when present and matches RollForward.round2 standalone', () => {
  const billRendererSrc = fs.readFileSync(path.join(ROOT, 'js', 'billRenderer.js'), 'utf8');
  const domainSrc = fs.readFileSync(path.join(ROOT, 'js', 'domain.js'), 'utf8');
  const win = { self: undefined };
  win.self = win;
  new Function('window', 'self', domainSrc)(win, win);
  new Function('window', 'self', billRendererSrc)(win, win);

  for (const v of [74.835, -847.585, 8655.505, -0.001, 1.005, -1.005]) {
    assert.ok(Object.is(win.CashmemoBillRenderer._test.round2(v), RollForward.round2(v)));
  }

  // Also test standalone BillRenderer (no CashmemoDomain)
  const soloWin = {};
  soloWin.self = soloWin;
  new Function('window', 'self', billRendererSrc)(soloWin, soloWin);
  for (const v of [74.835, -847.585, 8655.505, -0.001, 1.005, -1.005]) {
    assert.ok(Object.is(soloWin.CashmemoBillRenderer._test.round2(v), RollForward.round2(v)));
  }
});
