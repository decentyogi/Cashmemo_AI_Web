'use strict';
// Renders the bill fixtures to PNG with node-canvas so the layout can be eyeballed (and compared with an
// app-exported JPEG) without opening a browser.     npm install && npm run render:bill [name-filter]
// Output: tests/render_out/<fixture>_p<page>.png  (git-ignored)
const path = require('path');
const fs = require('fs');
const os = require('os');
const root = path.join(__dirname, '..');
const { createCanvas, registerFont } = require('canvas');
const QR = require('qrcode');
const wawoff2 = require('wawoff2');

// node-canvas cannot read woff2, so decompress the vendored fonts to temp .ttf files first.
async function registerBillFonts() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'billfonts-'));
  const faces = [
    ['billsans-latin-400', 'BillSans', '400'], ['billsans-latin-700', 'BillSans', '700'],
    ['billsans-latin-ext-400', 'BillSans', '400'], ['billsans-latin-ext-700', 'BillSans', '700'],
    ['billdeva-devanagari-400', 'BillDeva', '400'], ['billdeva-devanagari-700', 'BillDeva', '700']
  ];
  for (const [file, family, weight] of faces) {
    const ttf = Buffer.from(await wawoff2.decompress(fs.readFileSync(path.join(root, 'fonts', file + '.woff2'))));
    const out = path.join(tmp, file + '.ttf');
    fs.writeFileSync(out, ttf);
    registerFont(out, { family, weight });
  }
}

const R = require(path.join(root, 'js', 'billRenderer.js'));
const deps = {
  createCanvas: (w, h) => createCanvas(w, h),
  qr: (text) => { const q = QR.create(text, { errorCorrectionLevel: 'M' }); return { count: q.modules.size, isDark: (r, c) => !!q.modules.get(r, c) }; }
};
let settings = {};
try { settings = JSON.parse(fs.readFileSync(path.join(root, 'data', 'settings.json'), 'utf8')); } catch (e) { /* defaults */ }
settings.gstin = '10ABCDE1234F1Z5';          // fixture only: makes the GSTIN line visible
settings.signerName = settings.signerName || 'VISHAL NURSERY';

const mk = (n, extra = {}) => {
  const names = ['गुलाब (Rose) - देसी लाल', 'Hibiscus Double Red', 'क्रोटन (Croton) बड़ा गमला के साथ - 12 इंच', 'गेंदा', 'Tulsi Plant Rama', 'Aloe Vera', 'Money Plant in decorative ceramic pot with stand', 'चमेली', 'Bougainvillea Purple', 'Snake Plant'];
  const items = [];
  for (let i = 0; i < n; i++) { const q = (i % 4) + 1, r = 40 + i * 25; items.push({ description: names[i % names.length], quantity: q, rate: r, amount: q * r }); }
  const subtotal = items.reduce((s, x) => s + x.amount, 0);
  const o = Object.assign({ memoNumber: '1002', date: '08/12/2026', customerName: 'राम प्रसाद नर्सरी', customerMobile: '9876543210', customerAddress: 'ग्राम - कोटा, सासाराम', items, subtotal, discount: 50, discountType: 'amount', taxAmount: 0, taxPercentage: 0, previousDues: 0, grandTotal: subtotal - 50, paidAmount: subtotal - 50, balanceDue: 0, paymentMethod: 'Cash', paymentStatusNote: 'Fully Paid' }, extra);
  return o;
};
const long = 'यह एक बहुत लंबा विवरण है जिसमें गुलाब के पौधे, गमला, खाद और मिट्टी सब शामिल है और यह तीन पंक्तियों से भी ज्यादा लंबा हो जाएगा ताकि हम ellipsis जाँच सकें';
const cases = {
  classic_paid: ['classic', mk(6)],
  classic_due_2pages: ['classic', mk(18, { previousDues: 500, paidAmount: 1000, grandTotal: 3000, balanceDue: 2500, paymentStatusNote: 'Carry Forward', customerName: 'Shri Ram Prasad Verma & Sons Agro Nursery Supplies' })],
  classic_order: ['classic', mk(4, { memoType: 'ORDER', dueDate: '15/12/2026', paidAmount: 200, balanceDue: 400, paymentStatusNote: 'Advance' })],
  modern_due: ['modern', mk(3, { previousDues: 300, paidAmount: 100, grandTotal: 500, balanceDue: 700, paymentStatusNote: 'Carry Forward', taxAmount: 25, taxPercentage: 5 })],
  modern_2pages: ['modern', mk(20)],
  modern_order: ['modern', mk(2, { memoType: 'ORDER', dueDate: '15/12/2026', paidAmount: 100, balanceDue: 150 })],

  stress_classic: ['classic', mk(5, { memoNumber: 'VN-100234', items: [
     {description: long, quantity: 2.5, rate: 1234.5, amount: 3086.25},
     {description: 'Short', quantity: 12, rate: 99.999, amount: 1199.99},
     {description: 'Averyveryveryveryverylongsingleword_without_spaces_that_cannot_wrap_nicely_in_a_cell_width_at_all_ever_ever_ever_ever', quantity: 1, rate: 10, amount: 10},
     {description: 'Two line description with Hindi गुलाब (Rose) का बड़ा पौधा गमले के साथ और खाद भी', quantity: 3, rate: 450, amount: 1350},
     {description: 'Big', quantity: 1000, rate: 99999.99, amount: 99999990}],
     subtotal: 100005636.24, grandTotal: 100005586.24, previousDues: 123456.78, paidAmount: 5000, balanceDue: 100124043.02, paymentStatusNote: 'वादा: अगले हफ्ते तक दे देंगे - सब बाकी राशि चुका देंगे जल्दी',
     tagline: long + ' ' + long, customerName: 'Extraordinarily Long Customer Name That Surely Cannot Fit In The Value Box Of The Bill', customerAddress: 'ग्राम - बहुत लंबा पता जो डिब्बे में फिट नहीं होगा और कटेगा ... ज़िला रोहतास बिहार 821115' })],
  stress_modern: ['modern', mk(3, { items: [{description: long, quantity: 1, rate: 100, amount: 100},{description:'x',quantity:1,rate:1,amount:1}], subtotal: 101, grandTotal: 101, paidAmount: 101, balanceDue: 0, customerName: '', customerAddress: long, termsNote: long+' '+long })]
};

(async () => {
  await registerBillFonts();
  const only = process.argv[2];
  const outDir = path.join(root, 'tests', 'render_out');
  fs.mkdirSync(outDir, { recursive: true });
  for (const [name, [layout, memo]] of Object.entries(cases)) {
    if (only && !name.includes(only)) continue;
    const pages = R.renderBillCanvases(memo, settings, layout, { width: 1200, height: Math.round(1200 * 2546 / 1800), deps });
    pages.forEach((p) => fs.writeFileSync(path.join(outDir, name + '_p' + p.pageNumber + '.png'), p.canvas.toBuffer('image/png')));
    console.log(name, pages.length + ' page(s)');
  }
  console.log('PNG files written to tests/render_out/');
})().catch((e) => { console.error(e); process.exit(1); });
