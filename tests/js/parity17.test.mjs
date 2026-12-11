import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LedgerLogic = require('../../js/ledgerLogic.js');
const AiParser = require('../../js/aiParser.js');
const BillRenderer = require('../../js/billRenderer.js');

test('Rate Import Review classifies new, update, duplicate, missing name/price, W > R warning & swaps W/R', () => {
  const existing = [
    { id: 'r1', name: 'Genda (गेंदा)', category: 'Flower', retailPrice: 30, wholesalePrice: 20 }
  ];

  const parsed = AiParser.parseRateList([
    'Genda (गेंदा) | Flower | 20 | 35',   // Will update (R 30 -> 35)
    'Mango | Fruit | 80 | 120',            // New
    '? | 40 | 60',                         // Name missing
    'Neem | 0 | 0',                        // Missing price
    'Tulsi | Herb | 90 | 50',              // Wholesale higher than retail warning
    'Rose | Flower | 20 | 30',             // Duplicate 1
    'Rose | Flower | 25 | 35'              // Duplicate 2
  ].join('\n'));

  assert.equal(parsed.length, 7);
  const rows = LedgerLogic.buildRateReviewRows(parsed, existing);

  // Initial check: valid unique rows selected; missing name, missing price, duplicates unchecked
  assert.equal(rows[0].selected, true);
  assert.equal(rows[1].selected, true);
  assert.equal(rows[2].selected, false);
  assert.equal(rows[3].selected, false);
  assert.equal(rows[4].selected, true);
  assert.equal(rows[5].selected, false);
  assert.equal(rows[6].selected, false);

  const summary = LedgerLogic.classifyRateReviewRows(rows, existing);
  assert.equal(summary.updateCount, 1);
  assert.equal(summary.newCount, 3); // Mango + 2 Rose rows count as not yet in catalog (duplicates flagged visually)
  assert.equal(summary.needCheckCount, 3); // missing name, missing price, wholesale > retail

  assert.match(summary.rows[0].statusLabel, /^Will update/);
  assert.equal(summary.rows[1].statusLabel, 'New');
  assert.equal(summary.rows[2].statusLabel, 'Name missing');
  assert.equal(summary.rows[2].canSelect, false);
  assert.equal(summary.rows[3].statusLabel, 'Missing price');
  assert.equal(summary.rows[3].canSelect, false);
  assert.equal(summary.rows[4].statusLabel, 'Check: wholesale higher than retail');
  assert.equal(summary.rows[5].statusLabel, 'Duplicate in list');

  const swapped = LedgerLogic.swapWholesaleRetailRows([rows[4]]);
  assert.equal(swapped[0].wholesalePrice, 50);
  assert.equal(swapped[0].retailPrice, 90);
});

function createRecordingQrDeps() {
  const qrUris = [];
  const noop = () => {};
  const ctx = {
    font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter',
    textBaseline: 'alphabetic', textAlign: 'left', imageSmoothingEnabled: true, imageSmoothingQuality: 'low',
    setTransform: noop, fillRect: noop, strokeRect: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    arcTo: noop, arc: noop, ellipse: noop, bezierCurveTo: noop, closePath: noop, fill: noop, stroke: noop,
    save: noop, restore: noop, translate: noop, rotate: noop, drawImage: noop, fillText: noop,
    measureText: (txt) => ({ width: Array.from(String(txt || '')).length * 10 })
  };
  return {
    qrUris,
    deps: {
      createCanvas: (w, h) => ({ width: w, height: h, getContext: () => ctx }),
      qr: (uri) => { qrUris.push(uri); return { count: 21, isDark: () => false }; }
    }
  };
}

test('BillRenderer uses settings.upiDefaultNote when present and falls back to Bill <no> when blank', () => {
  const memo = {
    memoNumber: '1042',
    memoType: 'CASH',
    date: '14/05/2026',
    customerName: 'Asha Devi',
    items: [{ description: 'Rose', quantity: 2, rate: 50, amount: 100 }],
    grandTotal: 100,
    totalPayable: 100,
    paidAmount: 100,
    balanceDue: 0
  };

  const withDefault = createRecordingQrDeps();
  BillRenderer.renderBillCanvases(memo, {
    shopNameEnglish: 'Test Nursery',
    upiVpa: 'nursery@sbi',
    upiDefaultNote: 'Counter QR Note'
  }, 'classic_nursery', { deps: withDefault.deps });
  assert.equal(withDefault.qrUris.length, 1);
  assert.match(withDefault.qrUris[0], /tn=Counter%20QR%20Note/);

  const withoutDefault = createRecordingQrDeps();
  BillRenderer.renderBillCanvases(memo, {
    shopNameEnglish: 'Test Nursery',
    upiVpa: 'nursery@sbi',
    upiDefaultNote: ''
  }, 'classic_nursery', { deps: withoutDefault.deps });
  assert.equal(withoutDefault.qrUris.length, 1);
  assert.match(withoutDefault.qrUris[0], /tn=Bill%201042/);
});
