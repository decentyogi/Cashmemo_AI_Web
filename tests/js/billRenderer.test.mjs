// Unit tests for the pure helpers of js/billRenderer.js.  Run:  npm run test:js
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const R = require(path.join(here, '..', '..', 'js', 'billRenderer.js'));
const T = R._test;

// Fixed-width fake measurer: every grapheme is 10px wide at any size (bold included).
const fake = { width: (text) => Array.from(text).length * 10 };
const P = { size: 40 };

test('round2 is symmetric half-away-from-zero and never returns -0', () => {
  assert.equal(T.round2(1.005), 1.01);
  assert.equal(T.round2(-1.005), -1.01);
  assert.equal(T.round2(2.675), 2.68);
  assert.equal(T.round2(-2.675), -2.68);
  assert.equal(T.round2(-0.001), 0);
  assert.ok(Object.is(T.round2(-0.001), 0));
  assert.equal(T.round2(NaN), 0);
});

test('Indian grouping and money formatting', () => {
  assert.equal(T.groupIndian('1234567'), '12,34,567');
  assert.equal(T.groupIndian('999'), '999');
  assert.equal(T.groupIndian('1000'), '1,000');
  assert.equal(T.formatPlainMoney(1234567.5), '12,34,567.50');
  assert.equal(T.formatPlainMoney(0), '0.00');
  assert.deepEqual(T.splitRupeesPaise(1250), ['1,250', '--']);
  assert.deepEqual(T.splitRupeesPaise(1250.5), ['1,250', '50']);
  assert.deepEqual(T.splitRupeesPaise(100129043.02), ['10,01,29,043', '02']);
});

test('amount in words (Indian system)', () => {
  assert.equal(T.convertToIndianRupees(0), 'Zero Rupees Only');
  assert.equal(T.convertToIndianRupees(101), 'One Hundred One Rupees Only');
  assert.equal(
    T.convertToIndianRupees(123456.5),
    'One Lakh Twenty Three Thousand Four Hundred Fifty Six Rupees and Fifty Paise Only'
  );
  assert.equal(T.convertToIndianRupees(10000000), 'One Crore Rupees Only');
  assert.equal(T.convertToIndianRupees(0.5), 'Fifty Paise Only');
});

test('UPI URI matches Java URLEncoder semantics', () => {
  assert.equal(
    T.buildUpiUri('a@b', 'Vishal Nursery', 150, 'Bill 12'),
    'upi://pay?pa=a@b&pn=Vishal%20Nursery&am=150.00&cu=INR&tn=Bill%2012'
  );
  assert.equal(T.buildUpiUri('a@b', 'X', 0, ''), 'upi://pay?pa=a@b&pn=X&cu=INR');
  assert.equal(T.buildUpiUri('nan', 'X', 10, 'n'), '');
  assert.equal(T.buildUpiUri('', 'X', 10, 'n'), '');
  assert.equal(T.buildUpiUri('a@b', '', 10, 'n').includes('pn=Merchant'), true);
  assert.equal(T.buildUpiUri('a@b', "A&B (x)'", 1, 'n').includes('pn=A%26B%20%28x%29%27'), true);
});

test('validators', () => {
  assert.equal(T.isValidUpiVpa('x@ybl'), true);
  assert.equal(T.isValidUpiVpa('NaN'), false);
  assert.equal(T.isValidUpiVpa('noat'), false);
  assert.equal(T.isValidGstin('10ABCDE1234F1Z5'), true);
  assert.equal(T.isValidGstin('NaN'), false);
  assert.equal(T.isValidGstin('n/a'), false);
  assert.equal(T.isValidGstin(''), false);
});

test('QR amount priority: due > paid > total > 0', () => {
  assert.equal(T.resolveBillQrAmount(50, 100, 30), 30);
  assert.equal(T.resolveBillQrAmount(50, 100, 0), 50);
  assert.equal(T.resolveBillQrAmount(0, 100, 0), 100);
  assert.equal(T.resolveBillQrAmount(0, 0, 0), 0);
});

test('file names', () => {
  assert.equal(T.sanitizeFileToken(' 12/3 '), '12_3');
  assert.equal(T.sanitizeFileToken(''), 'Bill');
  assert.equal(R.filePrefixFor({ memoNumber: '1002' }), 'CashMemo_1002');
  assert.equal(R.filePrefixFor({ memoNumber: '7', memoType: 'ORDER' }), 'OrderMemo_7');
});

test('pagination: Classic 15 / Modern 16 items per page, blank rows ignored', () => {
  const mk = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ description: 'P' + i, quantity: 1, rate: 1, amount: 1 })) });
  const memo = (n) => R.normalizeMemo(mk(n));
  assert.equal(R.calculatePageCount(memo(0), 'classic_nursery'), 1);
  assert.equal(R.calculatePageCount(memo(15), 'classic_nursery'), 1);
  assert.equal(R.calculatePageCount(memo(16), 'classic_nursery'), 2);
  assert.equal(R.calculatePageCount(memo(16), 'modern_receipt'), 1);
  assert.equal(R.calculatePageCount(memo(17), 'modern_receipt'), 2);
  assert.equal(R.calculatePageCount(memo(31), 'classic_nursery'), 3);
  const withBlank = R.normalizeMemo({ items: [{ description: '', quantity: 0, rate: 0, amount: 0 }, { description: 'A', quantity: 1, rate: 5, amount: 5 }] });
  assert.equal(withBlank.items.length, 1);
  assert.equal(R.normalizeLayoutKey('modern'), 'modern_receipt');
  assert.equal(R.normalizeLayoutKey('anything-else'), 'classic_nursery');
});

test('discount in rupees (amount is capped at subtotal, percent rounds to paise)', () => {
  assert.equal(T.computeDiscountRupees({ subtotal: 100, discount: 150, discountType: 'AMOUNT' }), 100);
  assert.equal(T.computeDiscountRupees({ subtotal: 333, discount: 10, discountType: 'PERCENT' }), 33.3);
});

test('ellipsizeEnd keeps text that fits, otherwise cuts and appends the ellipsis', () => {
  assert.equal(T.ellipsizeEnd(fake, 'abcde', 50, P), 'abcde');
  assert.equal(T.ellipsizeEnd(fake, 'abcdefgh', 50, P), 'abcd…'); // 4 chars + ellipsis = 50px
  assert.equal(T.ellipsizeEnd(fake, 'abcdefgh', 10, P), '…');
  assert.equal(T.ellipsizeEnd(fake, 'abcdefgh', 5, P), '');
});

test('wrapText: breaks after spaces, hyphens; breaks oversized tokens by characters', () => {
  let lines = T.wrapText(fake, 'aaa bbb ccc', 70, P).map((l) => l.text);
  assert.deepEqual(lines, ['aaa bbb', 'ccc']);
  lines = T.wrapText(fake, 'aa-bb-cc', 60, P).map((l) => l.text);
  assert.deepEqual(lines, ['aa-bb-', 'cc']);
  lines = T.wrapText(fake, 'abcdefghij', 40, P).map((l) => l.text);
  assert.deepEqual(lines, ['abcd', 'efgh', 'ij']);
  lines = T.wrapText(fake, 'one\ntwo', 100, P).map((l) => l.text);
  assert.deepEqual(lines, ['one', 'two']);
  assert.equal(T.wrapText(fake, 'abc def', 1000, P)[0].width, 70);
});

test('buildLayout: maxLines + END ellipsis folds the remainder into the last line', () => {
  const L = T.buildLayout(fake, 'aaa bbb ccc ddd eee', 70, P, { maxLines: 2, ellipsize: true });
  assert.equal(L.lines.length, 2);
  assert.equal(L.lines[0].text, 'aaa bbb');
  assert.ok(L.lines[1].text.endsWith('…'));
  assert.ok(L.lines[1].width <= 70);
  const N = T.buildLayout(fake, 'aaa bbb ccc', 70, P, { maxLines: 5, ellipsize: true });
  assert.equal(N.lines.length, 2);
  assert.equal(N.lines[1].text, 'ccc');
});

test('buildLayout line metrics: latin line height = ceil(asc)+ceil(desc), Devanagari is taller', () => {
  const lat = T.buildLayout(fake, 'abc', 500, { size: 40 }, {});
  assert.equal(lat.lines[0].ascent, Math.ceil(40 * 1900 / 2048));
  assert.equal(lat.lines[0].descent, Math.ceil(40 * 500 / 2048));
  const dev = T.buildLayout(fake, 'गुलाब', 500, { size: 40 }, {});
  assert.ok(dev.height >= lat.height);
  const two = T.buildLayout(fake, 'aaa bbb', 40, { size: 40 }, {});
  assert.equal(two.lines.length, 2);
  assert.equal(two.lines[1].top, two.lines[0].ascent + two.lines[0].descent);
});

test('public API surface used by app.js', () => {
  for (const k of ['renderBillIntoElement', 'renderBillCanvases', 'renderBillJpegs', 'exportBillAsJpegs',
    'exportBillAsPdf', 'ensureFontsLoaded', 'areFontsLoaded', 'formatIndianNumber', 'splitRsPs',
    'normalizeLayoutKey', 'calculatePageCount', 'paginateBillItems', 'filePrefixFor']) {
    assert.equal(typeof R[k], 'function', k);
  }
  assert.equal(R.LOGICAL_W, 1800);
  assert.equal(R.LOGICAL_H, 2546);
  assert.equal(R.JPEG_W, 2200);
  assert.equal(R.JPEG_H, 3111);
  assert.equal(R.CLASSIC_PER_PAGE, 15);
  assert.equal(R.MODERN_PER_PAGE, 16);
  assert.equal(R.formatIndianNumber(1234567.5), '12,34,567.50');
});
