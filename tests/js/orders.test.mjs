import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const EditorLogic = require('../../js/editorLogic.js');
const BillRenderer = require('../../js/billRenderer.js');

const SETTINGS = {
  nextMemoNumber: 1001,
  nextOrderNumber: 101,
  enableTax: false,
  taxPercentage: 0,
  currencySymbol: '₹',
  shopNameHindi: 'विशाल नर्सरी',
  shopNameEnglish: 'Vishal Nursery'
};

test('toggleMemoTypeDraft switches series numbers cleanly and blocks when editing or delivering', () => {
  const cashDraft = EditorLogic.createBlankDraft(SETTINGS, null, '01/12/2026');
  assert.equal(cashDraft.memoType, 'CASH');
  assert.equal(cashDraft.memoNumber, '1001');

  // Switch Cash -> Order: swaps 1001 -> 101, clears Carry Forward note, clears Credit -> Cash, zeros previousDues
  cashDraft.previousDues = 450;
  cashDraft.paymentMethod = 'Credit';
  const orderDraft = EditorLogic.toggleMemoTypeDraft(cashDraft, 'ORDER', SETTINGS);
  assert.equal(orderDraft.memoType, 'ORDER');
  assert.equal(orderDraft.memoNumber, '101');
  assert.equal(orderDraft.previousDues, 0);
  assert.equal(orderDraft.paymentMethod, 'Cash');
  assert.equal(orderDraft.dueNote, '');

  // Custom order number preserved when toggling back to CASH
  orderDraft.memoNumber = 'CUSTOM-77';
  const backToCash = EditorLogic.toggleMemoTypeDraft(orderDraft, 'CASH', SETTINGS);
  assert.equal(backToCash.memoType, 'CASH');
  assert.equal(backToCash.memoNumber, 'CUSTOM-77');
  assert.equal(backToCash.dueNote, 'Carry Forward');

  // Locked when editing existing memo or delivering an order
  const editingOrder = { ...orderDraft, currentMemoId: 'ord_1' };
  assert.equal(EditorLogic.toggleMemoTypeDraft(editingOrder, 'CASH', SETTINGS).memoType, 'ORDER');
  const deliveringCash = { ...cashDraft, deliveringOrderId: 'ord_2' };
  assert.equal(EditorLogic.toggleMemoTypeDraft(deliveringCash, 'ORDER', SETTINGS).memoType, 'CASH');
});

test('Order advance paid vs Cash full-default calculation matches Kotlin UiState', () => {
  const orderDraft = EditorLogic.toggleMemoTypeDraft(
    EditorLogic.createBlankDraft(SETTINGS, null, '01/12/2026'),
    'ORDER',
    SETTINGS
  );
  orderDraft.items = [{ description: 'Mango Plant', quantity: 10, rate: 120, amount: 1200 }];
  orderDraft.previousDues = 500; // Must be ignored in Order calculation

  // Blank Advance Paid => 0 paid, full 1200 balance
  const calcNoAdv = EditorLogic.computeEditorCalculation(orderDraft);
  assert.equal(calcNoAdv.grandTotal, 1200);
  assert.equal(calcNoAdv.totalPayable, 1200);
  assert.equal(calcNoAdv.effectivePaid, 0);
  assert.equal(calcNoAdv.balanceDue, 1200);

  // With 350 Advance Paid => 350 paid, 850 balance
  orderDraft.hasCustomPayment = true;
  orderDraft.paidAmount = 350;
  const calcAdv = EditorLogic.computeEditorCalculation(orderDraft);
  assert.equal(calcAdv.effectivePaid, 350);
  assert.equal(calcAdv.balanceDue, 850);

  // Cash blank Paid => Full paid (0 balance)
  const cashDraft = EditorLogic.createBlankDraft(SETTINGS, null, '01/12/2026');
  cashDraft.items = [{ description: 'Mango Plant', quantity: 10, rate: 120, amount: 1200 }];
  cashDraft.previousDues = 300;
  const calcCash = EditorLogic.computeEditorCalculation(cashDraft);
  assert.equal(calcCash.totalPayable, 1500);
  assert.equal(calcCash.effectivePaid, 1500);
  assert.equal(calcCash.balanceDue, 0);
});

test('duplicateMemoDraft and createDeliverOrderDraft preserve series and advance payment', () => {
  const orderMemo = {
    id: 'ord_9',
    memoType: 'ORDER',
    memoNumber: '105',
    date: '01/12/2026',
    dueDate: '12/12/2026',
    customerName: 'Asha Garden',
    customerMobile: '9800098000',
    customerAddress: 'Sasaram',
    items: [{ description: 'Guava', quantity: 5, rate: 80, amount: 400 }],
    paidAmount: 150,
    paymentMethod: 'Online',
    isWholesale: true,
    notes: 'Evening pickup'
  };

  const dupOrder = EditorLogic.duplicateMemoDraft(orderMemo, SETTINGS, '02/12/2026');
  assert.equal(dupOrder.memoType, 'ORDER');
  assert.equal(dupOrder.memoNumber, '101');
  assert.equal(dupOrder.dueDate, '12/12/2026');
  assert.equal(dupOrder.paidAmount, 0);
  assert.equal(dupOrder.isWholesale, true);

  const deliverDraft = EditorLogic.createDeliverOrderDraft(orderMemo, SETTINGS, '02/12/2026');
  assert.equal(deliverDraft.memoType, 'CASH');
  assert.equal(deliverDraft.deliveringOrderId, 'ord_9');
  assert.equal(deliverDraft.memoNumber, '1001');
  assert.equal(deliverDraft.hasCustomPayment, true);
  assert.equal(deliverDraft.paidAmount, 150);
  const calc = EditorLogic.computeEditorCalculation(deliverDraft);
  assert.equal(calc.totalPayable, 400);
  assert.equal(calc.balanceDue, 250);
});

function createRecordingCanvasDeps() {
  const drawnTexts = [];
  const qrUris = [];
  const noop = () => {};
  const makeCtx = () => ({
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    setTransform: noop,
    fillRect: noop,
    strokeRect: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    arcTo: noop,
    arc: noop,
    ellipse: noop,
    bezierCurveTo: noop,
    closePath: noop,
    fill: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    drawImage: noop,
    measureText: (txt) => ({ width: Array.from(String(txt || '')).length * 10 }),
    fillText: (txt) => { drawnTexts.push(String(txt || '')); }
  });
  return {
    drawnTexts,
    qrUris,
    deps: {
      createCanvas: (w, h) => ({ width: w, height: h, getContext: () => makeCtx() }),
      qr: (uri) => {
        qrUris.push(uri);
        return { count: 21, isDark: () => false };
      }
    }
  };
}

test('buildShareSummaryText and BillRenderer Classic/Modern format Order Memos correctly', () => {
  const orderSnapshot = {
    memoType: 'ORDER',
    orderStatus: 'PENDING',
    memoNumber: '108',
    date: '01/12/2026',
    dueDate: '09/12/2026',
    customerName: 'Kisan Kendra',
    items: [{ description: 'Lemon', quantity: 10, rate: 50, amount: 500 }],
    subtotal: 500,
    discount: 0,
    taxPercentage: 0,
    taxAmount: 0,
    previousDues: 0,
    grandTotal: 500,
    paidAmount: 200,
    balanceDue: 300
  };

  const text = EditorLogic.buildShareSummaryText(orderSnapshot, SETTINGS);
  assert.match(text, /Order #108/);
  assert.match(text, /Expected Delivery: 09\/12\/2026/);
  assert.match(text, /Advance Paid:/);
  assert.match(text, /Balance:/);

  assert.equal(BillRenderer.filePrefixFor(orderSnapshot), 'OrderMemo_108');
  assert.equal(BillRenderer.filePrefixFor({ memoType: 'CASH', memoNumber: '1001' }), 'CashMemo_1001');

  const classicRec = createRecordingCanvasDeps();
  BillRenderer.renderBillCanvases(orderSnapshot, SETTINGS, 'classic_nursery', { deps: classicRec.deps });
  const classicJoined = classicRec.drawnTexts.join('\n');
  assert.match(classicJoined, /ORDER MEMO/);
  assert.match(classicJoined, /ऑर्डर/);
  assert.match(classicJoined, /डिलीवरी:/);
  assert.match(classicJoined, /कुल ऑर्डर राशि \(Order Total\) :-/);
  assert.match(classicJoined, /अग्रिम जमा \(Advance Paid\)/);
  assert.doesNotMatch(classicJoined, /पिछला बकाया/);

  const modernRec = createRecordingCanvasDeps();
  BillRenderer.renderBillCanvases(orderSnapshot, SETTINGS, 'modern_receipt', { deps: modernRec.deps });
  const modernJoined = modernRec.drawnTexts.join('\n');
  assert.match(modernJoined, /ORDER MEMO/);
  assert.match(modernJoined, /Order #: 108/);
  assert.match(modernJoined, /Delivery: 09\/12\/2026/);
  assert.match(modernJoined, /Order Total/);
  assert.match(modernJoined, /Advance Paid/);
  assert.match(modernJoined, /Balance/);
});
