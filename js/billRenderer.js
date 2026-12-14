/**
 * Cashmemo Web — Bill renderer (literal port of the Android app's BillDocumentRenderer.kt)
 *
 * ONE canvas implementation is used for everything: on-screen preview, print, JPEG and PDF.
 * Logical page = 1800 x 2546 (same coordinate system as the app). All numbers below are the
 * app's numbers. If the app's renderer ever changes, re-port it function by function:
 *
 *   drawClassicNurseryPage  -> drawClassicPage
 *   drawModernReceiptPage   -> drawModernPage
 *   drawModernStatusBadge   -> drawModernStatusBadge
 *   drawRosetteEmblem / drawSproutEmblem / drawWatermarkOvalRings -> same names
 *   drawStaticText / drawFittingStaticText / drawCenteredVerticalStaticText -> same names
 *
 * Works in the browser (window.CashmemoBillRenderer) and in Node (module.exports) so the layout
 * can be rendered to PNG in tests with `canvas` (see tools/render_bill_fixtures.mjs).
 *
 * Fonts: the app draws with Typeface.DEFAULT (Roboto + Noto Sans Devanagari fallback). The web
 * vendors the same two families in /fonts as "BillSans" (Roboto) and "BillDeva" (Noto Sans
 * Devanagari) and ALWAYS draws with the stack  "BillSans","BillDeva",sans-serif.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.CashmemoBillRenderer = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  // ---------------------------------------------------------------------------
  // Constants (BillDocumentRenderer.kt, top of file)
  // ---------------------------------------------------------------------------
  const LOGICAL_W = 1800;
  const LOGICAL_H = 2546;
  const JPEG_W = 2200;
  const JPEG_H = 3111;
  const JPEG_QUALITY = 0.93;
  const PDF_A4_W = 595;
  const PDF_A4_H = 842;
  const CLASSIC_ITEMS_PER_PAGE = 15;
  const MODERN_ITEMS_PER_PAGE = 16;

  const CLASSIC_MAROON = '#7A1120';
  const CLASSIC_DARK_MAROON = '#540C17';
  const CLASSIC_HEADER_TINT = '#FDF3F4';
  const CLASSIC_ROW_DIVIDER = '#DFC1C6';
  const CLASSIC_WATERMARK = '#E9E2DC';
  const MODERN_MAROON = '#8B1527';
  const MODERN_CREAM = '#FFFDF9';
  const MODERN_TH_BG = '#FDF2F4';
  const MODERN_DARK = '#4A1019';
  const INK_DARK = '#1F1A1C';
  const INK_MUTED = '#5A4E52';
  const GREEN_STAMP = '#1B6B3A';
  const DUE_RED = '#C62828';
  const WHITE = '#FFFFFF';

  // Fallback text the app prints when a Settings field is blank (BillDocumentRenderer.kt).
  const BILL_DEFAULTS = {
    shopNameHindi: 'विशाल नर्सरी',
    shopNameEnglish: 'Vishal Nursery',
    addressLine1: 'ग्राम-कोटा, माँ ताराचण्डी रोड (माँ सीताराम मंदिर)',
    rawAddressLine2: 'पो०-सासाराम (रोहतास), बिहार - 821115',
    shortAddressLine2: 'पो०-सासाराम (रोहतास)',
    tagline: 'हमारे यहाँ हर प्रकार के फूल, पेड़-पौधा जैसे-गुलाब, गुलदावदी, गेंदा, क्रोटन सब गमले में तैयार पौधा भी मिलता है।',
    termsNote: 'Thanks For Visiting Vishal Nurshri !! Visit Again... Thanks',
    signerName: 'VISHAL NURSERY'
  };

  // ---------------------------------------------------------------------------
  // Fonts
  // ---------------------------------------------------------------------------
  const FONT_STACK = '"BillSans","BillDeva",sans-serif';
  // Font-level metrics (em) used to emulate Android's StaticLayout line height.
  // Roboto hhea: 1900/2048 and 500/2048. Noto Sans Devanagari (Android system build): 1.069 / 0.293.
  // A line that contains Devanagari takes the taller of the two (Minikin does the same per run).
  const LATIN_ASC = 1900 / 2048;
  const LATIN_DESC = 500 / 2048;
  const DEVA_ASC = 1.069;
  const DEVA_DESC = 0.293;
  const DEVA_RE = /[ऀ-ॿ]/;

  function paint(size, color, bold) {
    return { size, color, bold: !!bold };
  }
  function fontCss(p) {
    return (p.bold ? '700 ' : '400 ') + p.size + 'px ' + FONT_STACK;
  }

  let fontsLoaded = false;
  function ensureFontsLoaded() {
    if (!root.document || !root.document.fonts || typeof root.document.fonts.load !== 'function') {
      fontsLoaded = true;
      return Promise.resolve(true);
    }
    const sample = 'Aa0 ₹ क्रम. नं० सामग्री';
    const jobs = [
      '400 32px BillSans', '700 32px BillSans', '400 32px BillDeva', '700 32px BillDeva'
    ].map(function (f) { return root.document.fonts.load(f, sample); });
    return Promise.all(jobs).then(function () {
      fontsLoaded = true;
      return true;
    }, function () {
      fontsLoaded = false;
      return false;
    });
  }
  function areFontsLoaded() { return fontsLoaded; }

  // ---------------------------------------------------------------------------
  // Number / text formatting (IndianCurrencyFormatter.kt + renderer helpers)
  // ---------------------------------------------------------------------------
  /** Symmetric half-away-from-zero rounding on the shortest decimal representation (delegates to CashmemoDomain.round2 when loaded). */
  function round2(value) {
    if (root && root.CashmemoDomain && typeof root.CashmemoDomain.round2 === 'function') {
      return root.CashmemoDomain.round2(value);
    }
    const v = Number(value);
    if (!Number.isFinite(v) || v === 0) return 0;
    const s = String(Math.abs(v));
    if (/e/i.test(s)) return Math.abs(v) >= 1 ? v : 0;
    const dot = s.indexOf('.');
    const intPart = dot === -1 ? s : s.slice(0, dot);
    const frac = dot === -1 ? '' : s.slice(dot + 1);
    if (frac.length <= 2) {
      const out = Number(intPart + '.' + frac.padEnd(2, '0'));
      return v < 0 ? (out === 0 ? 0 : -out) : out;
    }
    const roundUp = frac.charCodeAt(2) >= 53;
    let scaled = BigInt(intPart + frac.slice(0, 2));
    if (roundUp) scaled += 1n;
    const str = scaled.toString().padStart(3, '0');
    const out = Number(str.slice(0, -2) + '.' + str.slice(-2));
    return v < 0 ? (out === 0 ? 0 : -out) : out;
  }

  /** "##,##,##0" style grouping (Indian: last 3 digits, then pairs). */
  function groupIndian(intDigits) {
    const s = String(intDigits);
    if (s.length <= 3) return s;
    const head = s.slice(0, -3);
    const tail = s.slice(-3);
    return head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail;
  }

  /** DecimalFormat("##,##,##0.00") */
  function formatPlainMoney(amount) {
    const v = Number.isFinite(Number(amount)) ? Number(amount) : 0;
    const r = round2(v);
    const neg = r < 0;
    const fixed = Math.abs(r).toFixed(2);
    const parts = fixed.split('.');
    return (neg ? '-' : '') + groupIndian(parts[0]) + '.' + parts[1];
  }

  function formatInr(amount, symbol) {
    const sym = symbol == null || symbol === '' ? '₹' : String(symbol);
    return sym + ' ' + formatPlainMoney(amount);
  }

  /** Same as Kotlin splitRupeesPaise: sign dropped, paise "--" when zero. */
  function splitRupeesPaise(amount) {
    const v = Number.isFinite(Number(amount)) ? Number(amount) : 0;
    const totalPaise = Math.round(Math.abs(v) * 100);
    const rupees = Math.floor(totalPaise / 100);
    const paise = totalPaise % 100;
    return [groupIndian(String(rupees)), paise === 0 ? '--' : (paise < 10 ? '0' + paise : String(paise))];
  }

  function formatRateNoSymbol(rate) {
    const v = Number.isFinite(Number(rate)) ? Number(rate) : 0;
    return round2(v).toFixed(2);
  }

  function formatCleanQty(q) {
    const v = Number(q);
    if (!Number.isFinite(v)) return '0';
    return String(v);
  }

  const UNITS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven',
    'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function lessThanThousand(n) {
    const parts = [];
    if (n >= 100) parts.push(UNITS[Math.floor(n / 100)] + ' Hundred');
    const rem = n % 100;
    if (rem >= 1 && rem <= 19) {
      parts.push(UNITS[rem]);
    } else if (rem >= 20) {
      parts.push(TENS[Math.floor(rem / 10)]);
      if (rem % 10 > 0) parts.push(UNITS[rem % 10]);
    }
    return parts.join(' ').trim();
  }

  function indianNumberWords(number) {
    let num = number;
    if (num === 0) return '';
    const crore = Math.floor(num / 10000000); num %= 10000000;
    const lakh = Math.floor(num / 100000); num %= 100000;
    const thousand = Math.floor(num / 1000); num %= 1000;
    const remainder = num;
    const parts = [];
    if (crore > 0) parts.push(lessThanThousand(crore) + ' Crore');
    if (lakh > 0) parts.push(lessThanThousand(lakh) + ' Lakh');
    if (thousand > 0) parts.push(lessThanThousand(thousand) + ' Thousand');
    if (remainder > 0) parts.push(lessThanThousand(remainder));
    return parts.join(' ').trim();
  }

  function convertToIndianRupees(amount) {
    const v = Number(amount);
    if (Number.isNaN(v) || v === 0) return 'Zero Rupees Only';
    const totalPaise = Math.round(Math.abs(v) * 100);
    const rupees = Math.floor(totalPaise / 100);
    const paise = totalPaise % 100;
    let out = '';
    if (rupees > 0) out += indianNumberWords(rupees) + ' Rupees';
    if (paise > 0) {
      if (out) out += ' and ';
      out += lessThanThousand(paise) + ' Paise';
    }
    out += ' Only';
    out = out.trim();
    return v < 0 ? 'Minus ' + out : out;
  }

  function isValidUpiVpa(vpa) {
    const clean = String(vpa == null ? '' : vpa).trim();
    return clean !== '' && clean.toLowerCase() !== 'nan' && clean.indexOf('@') !== -1;
  }
  function isValidGstin(gstin) {
    const clean = String(gstin == null ? '' : gstin).trim();
    return clean !== '' && clean.toLowerCase() !== 'nan' && clean.toLowerCase() !== 'n/a';
  }
  function resolveBillQrAmount(paid, total, due) {
    const cleanDue = Number.isFinite(due) ? due : 0;
    if (cleanDue > 0.009) return cleanDue;
    const cleanPaid = Number.isFinite(paid) ? paid : 0;
    const cleanTotal = Number.isFinite(total) ? total : 0;
    if (cleanPaid > 0.009) return cleanPaid;
    if (cleanTotal > 0.009) return cleanTotal;
    return 0;
  }
  /** Java URLEncoder + "+"->"%20" */
  function javaUrlEncode(s) {
    return encodeURIComponent(s).replace(/[!'()~]/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
    });
  }
  function buildUpiUri(vpa, payeeName, amount, note) {
    const cleanVpa = String(vpa == null ? '' : vpa).trim();
    if (!isValidUpiVpa(cleanVpa)) return '';
    const cleanName = String(payeeName == null ? '' : payeeName).trim() || 'Merchant';
    const cleanNote = String(note == null ? 'Plant Purchase' : note).trim();
    const cleanAmount = round2(Number.isFinite(amount) ? amount : 0);
    let uri = 'upi://pay?pa=' + cleanVpa + '&pn=' + javaUrlEncode(cleanName);
    if (cleanAmount > 0.009) uri += '&am=' + cleanAmount.toFixed(2);
    uri += '&cu=INR';
    if (cleanNote) uri += '&tn=' + javaUrlEncode(cleanNote);
    return uri;
  }

  function sanitizeFileToken(raw) {
    const clean = String(raw == null ? '' : raw).trim().replace(/[^A-Za-z0-9_-]/g, '_');
    return clean || 'Bill';
  }

  // ---------------------------------------------------------------------------
  // Memo / settings normalisation (web objects -> the shape BillDocumentRenderer expects)
  // ---------------------------------------------------------------------------
  function str(v) { return v == null ? '' : String(v); }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  function normalizeMemo(raw) {
    const m = raw || {};
    const items = (Array.isArray(m.items) ? m.items : []).map(function (it) {
      const q = num(it.quantity !== undefined ? it.quantity : it.qty);
      const r = num(it.rate);
      const amt = it.amount !== undefined && it.amount !== null && it.amount !== '' && Number.isFinite(Number(it.amount))
        ? Number(it.amount) : round2(q * r);
      return { description: str(it.description), quantity: q, rate: r, amount: amt };
    }).filter(function (it) {
      // The app's editor never prints empty rows; keep the web editor's blank rows out of the bill too.
      return it.description.trim() !== '' || it.rate > 0;
    });
    const dt = str(m.discountType).trim().toLowerCase();
    const memoType = str(m.memoType).trim().toUpperCase();
    const grandTotal = num(m.grandTotal);
    const previousDues = num(m.previousDues);
    const balanceDue = num(m.balanceDue);
    return {
      __bill: true,
      memoNumber: str(m.memoNumber),
      date: str(m.date),
      dueDate: str(m.dueDate),
      customerName: str(m.customerName),
      customerMobile: str(m.customerMobile),
      customerAddress: str(m.customerAddress),
      items: items,
      discount: num(m.discount),
      discountType: (dt === '%' || dt === 'percent') ? 'PERCENT' : 'AMOUNT',
      taxPercentage: num(m.taxPercentage),
      taxAmount: num(m.taxAmount),
      previousDues: previousDues,
      subtotal: num(m.subtotal),
      grandTotal: grandTotal,
      paidAmount: num(m.paidAmount),
      balanceDue: balanceDue,
      paymentMethod: str(m.paymentMethod) || 'Cash',
      paymentStatusNote: str(m.paymentStatusNote),
      isOrder: memoType === 'ORDER',
      totalPayable: round2(grandTotal + previousDues),
      hasPendingDue: balanceDue > 0.009
    };
  }

  function normalizeSettings(raw) {
    const s = raw || {};
    return {
      shopNameHindi: str(s.shopNameHindi),
      shopNameEnglish: str(s.shopNameEnglish),
      tagline: str(s.tagline),
      phone: str(s.phone),
      addressLine1: str(s.addressLine1),
      addressLine2: str(s.addressLine2),
      gstin: str(s.gstin),
      currencySymbol: str(s.currencySymbol) || '₹',
      upiVpa: str(s.upiVpa),
      upiDefaultNote: str(s.upiDefaultNote),
      signerName: str(s.signerName),
      termsNote: str(s.termsNote)
    };
  }

  function normalizeLayoutKey(layout) {
    const s = String(layout || '').trim().toLowerCase();
    return (s === 'modern' || s === 'modern_receipt') ? 'modern_receipt' : 'classic_nursery';
  }

  function itemsPerPage(layoutKey) {
    return layoutKey === 'modern_receipt' ? MODERN_ITEMS_PER_PAGE : CLASSIC_ITEMS_PER_PAGE;
  }

  /** calculatePageCount */
  function calculatePageCount(memo, layoutKey) {
    const per = itemsPerPage(layoutKey);
    const count = memo.items.length;
    return count === 0 ? 1 : Math.floor((count - 1) / per) + 1;
  }

  /** Kept for callers of the old renderer: slices items into pages (blank rows removed). */
  function paginateBillItems(items, perPage) {
    const clean = normalizeMemo({ items: items }).items;
    if (clean.length === 0) return [[]];
    const pages = [];
    for (let i = 0; i < clean.length; i += perPage) pages.push(clean.slice(i, i + perPage));
    return pages;
  }

  function computeDiscountRupees(memo) {
    if (memo.discountType === 'PERCENT') {
      return Math.round(((memo.subtotal * memo.discount) / 100.0) * 100.0) / 100.0;
    }
    return Math.round(Math.min(memo.subtotal, memo.discount) * 100.0) / 100.0;
  }

  // ---------------------------------------------------------------------------
  // Text engine (Paint.measureText, TextUtils.ellipsize, StaticLayout)
  // ---------------------------------------------------------------------------
  /**
   * `m` is a measurer: m.width(text, paint) -> advance width in px.
   * In the browser it wraps ctx.measureText; tests pass a fake (fixed-width) measurer.
   */
  function graphemes(text) {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      return Array.from(seg.segment(text), function (x) { return x.segment; });
    }
    return Array.from(text);
  }

  /** TextUtils.ellipsize(text, paint, maxWidth, END) */
  function ellipsizeEnd(m, text, maxWidth, p) {
    if (m.width(text, p) <= maxWidth) return text;
    const ell = '…';
    const avail = maxWidth - m.width(ell, p);
    if (avail < 0) return ''; // TextUtils.ellipsize: only gives up when even the ellipsis does not fit
    const g = graphemes(text);
    let lo = 0;
    let hi = g.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (m.width(g.slice(0, mid).join(''), p) <= avail) lo = mid; else hi = mid - 1;
    }
    return g.slice(0, lo).join('') + ell;
  }

  /** Break opportunities: after whitespace runs and after hyphens (UAX #14 subset, what StaticLayout uses). */
  function tokenize(text) {
    const tokens = [];
    let cur = '';
    let i = 0;
    const chars = Array.from(text);
    while (i < chars.length) {
      const ch = chars[i];
      cur += ch;
      const next = chars[i + 1];
      if (/\s/.test(ch)) {
        if (next === undefined || !/\s/.test(next)) { tokens.push(cur); cur = ''; }
      } else if (ch === '-' && next !== undefined && !/[\s-]/.test(next)) {
        tokens.push(cur); cur = '';
      }
      i++;
    }
    if (cur) tokens.push(cur);
    return tokens;
  }

  /** Greedy wrapping. Returns [{text (trailing space trimmed), width, start}] where start = char offset in `text`. */
  function wrapText(m, text, width, p) {
    const out = [];
    const trimEnd = function (t) { return t.replace(/\s+$/, ''); };
    const fits = function (t) { return m.width(trimEnd(t), p) <= width; };
    const mk = function (t, start) {
      const tt = trimEnd(t);
      return { text: tt, width: m.width(tt, p), start: start };
    };
    let offset = 0;
    text.split('\n').forEach(function (para, pi) {
      if (pi > 0) offset += 1;
      if (para === '') {
        out.push({ text: '', width: 0, start: offset });
        return;
      }
      let line = '';
      let lineStart = offset;
      const place = function (tok, tokStart) {
        if (line === '') {
          lineStart = tokStart;
          if (fits(tok)) { line = tok; return; }
          // A single token wider than the line is broken by characters (StaticLayout does the same).
          let buf = '';
          let bufStart = tokStart;
          graphemes(tok).forEach(function (ch) {
            if (buf !== '' && !fits(buf + ch)) {
              out.push(mk(buf, bufStart));
              bufStart += buf.length;
              buf = '';
            }
            buf += ch;
          });
          line = buf;
          lineStart = bufStart;
          return;
        }
        if (fits(line + tok)) { line += tok; return; }
        out.push(mk(line, lineStart));
        line = '';
        place(tok, tokStart);
      };
      let pos = offset;
      tokenize(para).forEach(function (tok) {
        place(tok, pos);
        pos += tok.length;
      });
      if (line !== '') out.push(mk(line, lineStart));
      offset += para.length;
    });
    return out;
  }

  /**
   * StaticLayout.Builder.obtain(...).setIncludePad(false).setMaxLines(n)[.setEllipsize(END)]
   * Returns { lines:[{text,width,ascent,descent,top}], height }.
   */
  function buildLayout(m, text, width, p, opts) {
    const maxLines = opts && opts.maxLines ? opts.maxLines : Infinity;
    const ellipsize = !!(opts && opts.ellipsize);
    let lines = wrapText(m, text, width, p);
    if (ellipsize && lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      const last = lines[maxLines - 1];
      const rest = text.slice(last.start).replace(/\s*\n\s*/g, ' ');
      const t = ellipsizeEnd(m, rest, width, p);
      lines[maxLines - 1] = { text: t, width: m.width(t, p), start: last.start };
    }
    let top = 0;
    lines.forEach(function (ln) {
      const deva = DEVA_RE.test(ln.text);
      const asc = Math.ceil(p.size * (deva ? Math.max(LATIN_ASC, DEVA_ASC) : LATIN_ASC));
      const desc = Math.ceil(p.size * (deva ? Math.max(LATIN_DESC, DEVA_DESC) : LATIN_DESC));
      ln.ascent = asc;
      ln.descent = desc;
      ln.top = top;
      top += asc + desc;
    });
    return { lines: lines, height: top };
  }

  // ---------------------------------------------------------------------------
  // Drawing context wrapper (Canvas + Paint equivalents)
  // ---------------------------------------------------------------------------
  function createPen(ctx, deps) {
    const measurer = {
      width: function (text, p) {
        ctx.font = fontCss(p);
        return ctx.measureText(text).width;
      }
    };

    function setFill(color) { ctx.fillStyle = color; }
    function setStroke(color, w) { ctx.strokeStyle = color; ctx.lineWidth = w; }

    const pen = {
      ctx: ctx,
      measurer: measurer,
      measure: function (text, p) { return measurer.width(text, p); },

      line: function (x1, y1, x2, y2, color, w) {
        setStroke(color, w);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      },
      strokeRect: function (l, t, r, b, color, w) {
        setStroke(color, w);
        ctx.strokeRect(l, t, r - l, b - t);
      },
      fillRect: function (l, t, r, b, color) {
        setFill(color);
        ctx.fillRect(l, t, r - l, b - t);
      },
      roundRectPath: function (l, t, r, b, rad) {
        ctx.beginPath();
        ctx.moveTo(l + rad, t);
        ctx.lineTo(r - rad, t);
        ctx.arcTo(r, t, r, t + rad, rad);
        ctx.lineTo(r, b - rad);
        ctx.arcTo(r, b, r - rad, b, rad);
        ctx.lineTo(l + rad, b);
        ctx.arcTo(l, b, l, b - rad, rad);
        ctx.lineTo(l, t + rad);
        ctx.arcTo(l, t, l + rad, t, rad);
        ctx.closePath();
      },
      fillRoundRect: function (l, t, r, b, rad, color) {
        pen.roundRectPath(l, t, r, b, rad); setFill(color); ctx.fill();
      },
      strokeRoundRect: function (l, t, r, b, rad, color, w) {
        pen.roundRectPath(l, t, r, b, rad); setStroke(color, w); ctx.stroke();
      },
      fillCircle: function (cx, cy, rad, color) {
        ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); setFill(color); ctx.fill();
      },
      strokeOval: function (l, t, r, b, color, w) {
        ctx.beginPath();
        ctx.ellipse((l + r) / 2, (t + b) / 2, (r - l) / 2, (b - t) / 2, 0, 0, Math.PI * 2);
        setStroke(color, w); ctx.stroke();
      },

      /** canvas.drawText with Paint.Align LEFT / CENTER / RIGHT (plain text, no glyph substitutions). */
      text: function (s, x, y, p, align) {
        ctx.font = fontCss(p);
        ctx.fillStyle = p.color;
        ctx.textBaseline = 'alphabetic';
        ctx.textAlign = align || 'left';
        ctx.fillText(s, x, y);
        ctx.textAlign = 'left';
      },
      centered: function (s, cx, y, p) { pen.richText(s, cx, y, p, 'center'); },
      right: function (s, rx, y, p) { pen.richText(s, rx, y, p, 'right'); },
      left: function (s, x, y, p) { pen.richText(s, x, y, p, 'left'); },

      /**
       * Text that may contain the two symbol glyphs Roboto does not have (✓ and →).
       * The app gets them from a fallback system font; here they are drawn as vector shapes.
       */
      richText: function (s, x, y, p, align) {
        if (s.indexOf('✓') === -1 && s.indexOf('→') === -1) { pen.text(s, x, y, p, align); return; }
        const segs = [];
        let buf = '';
        Array.from(s).forEach(function (ch) {
          if (ch === '✓' || ch === '→') {
            if (buf) { segs.push({ t: buf }); buf = ''; }
            segs.push({ g: ch });
          } else buf += ch;
        });
        if (buf) segs.push({ t: buf });
        let total = 0;
        segs.forEach(function (sg) {
          sg.w = sg.g ? p.size * (sg.g === '✓' ? 0.8 : 1.0) : pen.measure(sg.t, p);
          total += sg.w;
        });
        let cx = align === 'center' ? x - total / 2 : (align === 'right' ? x - total : x);
        segs.forEach(function (sg) {
          if (sg.t) pen.text(sg.t, cx, y, p, 'left');
          else pen.glyph(sg.g, cx, y, p);
          cx += sg.w;
        });
      },
      glyph: function (g, x, y, p) {
        const e = p.size;
        ctx.save();
        ctx.strokeStyle = p.color;
        ctx.fillStyle = p.color;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        if (g === '✓') {
          ctx.lineWidth = e * 0.1;
          ctx.beginPath();
          ctx.moveTo(x + e * 0.08, y - e * 0.34);
          ctx.lineTo(x + e * 0.28, y - e * 0.10);
          ctx.lineTo(x + e * 0.72, y - e * 0.70);
          ctx.stroke();
        } else {
          ctx.lineWidth = e * 0.07;
          ctx.beginPath();
          ctx.moveTo(x + e * 0.06, y - e * 0.30);
          ctx.lineTo(x + e * 0.90, y - e * 0.30);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x + e * 0.62, y - e * 0.50);
          ctx.lineTo(x + e * 0.92, y - e * 0.30);
          ctx.lineTo(x + e * 0.62, y - e * 0.10);
          ctx.stroke();
        }
        ctx.restore();
      },

      centeredEllipsized: function (s, cx, y, maxW, p) {
        if (s === '' || maxW <= 0) return;
        pen.text(ellipsizeEnd(measurer, s, maxW, p), cx, y, p, 'center');
      },
      singleLineEllipsized: function (s, x, y, maxW, p) {
        if (maxW <= 0) return;
        pen.text(ellipsizeEnd(measurer, s, maxW, p), x, y, p, 'left');
      },

      /** drawStaticText: returns layout height. alignment 'left' | 'center'. Always ellipsizes END at maxLines. */
      staticText: function (s, x, y, width, p, alignment, maxLines) {
        if (s === '' || width <= 0) return 0;
        const layout = buildLayout(measurer, s, width, p, { maxLines: maxLines || 2, ellipsize: true });
        pen.drawLayout(layout, x, y, width, p, alignment);
        return layout.height;
      },
      drawLayout: function (layout, x, y, width, p, alignment) {
        layout.lines.forEach(function (ln) {
          const dx = alignment === 'center' ? (width - ln.width) / 2 : 0;
          pen.text(ln.text, x + dx, y + ln.top + ln.ascent, p, 'left');
        });
      },
      /** drawFittingStaticText: shrink 1px at a time until it fits maxLines lines. */
      fittingStaticText: function (s, x, y, width, initialSize, minSize, color, bold, maxLines) {
        if (s === '' || width <= 0) return 0;
        let size = initialSize;
        while (size > minSize) {
          const probe = buildLayout(measurer, s, width, paint(size, color, bold), { maxLines: maxLines, ellipsize: false });
          if (probe.lines.length <= maxLines) {
            let maxLineW = 0;
            probe.lines.forEach(function (ln) { if (ln.width > maxLineW) maxLineW = ln.width; });
            if (maxLineW <= width) break;
          }
          size -= 1;
        }
        return pen.staticText(s, x, y, width, paint(size, color, bold), 'left', maxLines);
      },
      /** drawCenteredVerticalStaticText */
      centeredVerticalStaticText: function (s, x, boxTop, boxHeight, width, p, alignment, maxLines) {
        if (s === '' || width <= 0) return;
        const layout = buildLayout(measurer, s, width, p, { maxLines: maxLines || 2, ellipsize: true });
        const yOff = boxTop + Math.max(0, (boxHeight - layout.height) / 2);
        pen.drawLayout(layout, x, yOff, width, p, alignment || 'left');
      },

      // ---- vector emblems -------------------------------------------------
      rosette: function (cx, cy, radius, color) {
        const dist = radius * 0.56;
        const petal = radius * 0.40;
        for (let i = 0; i < 6; i++) {
          const a = (i * 60) * Math.PI / 180;
          pen.fillCircle(cx + dist * Math.cos(a), cy + dist * Math.sin(a), petal, color);
        }
        pen.fillCircle(cx, cy, radius * 0.24, WHITE);
        pen.fillCircle(cx, cy, radius * 0.13, color);
      },
      sprout: function (cx, bottomY, height, color) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = 3.8;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(cx, bottomY); ctx.lineTo(cx, bottomY - height * 0.72); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(cx, bottomY - height * 0.38);
        ctx.bezierCurveTo(cx - 26, bottomY - height * 0.44, cx - 28, bottomY - height * 0.78, cx - 4, bottomY - height * 0.76);
        ctx.bezierCurveTo(cx - 2, bottomY - height * 0.62, cx - 2, bottomY - height * 0.48, cx, bottomY - height * 0.38);
        ctx.closePath(); ctx.fill();
        ctx.beginPath();
        ctx.moveTo(cx, bottomY - height * 0.52);
        ctx.bezierCurveTo(cx + 26, bottomY - height * 0.58, cx + 28, bottomY - height * 0.92, cx + 4, bottomY - height * 0.90);
        ctx.bezierCurveTo(cx + 2, bottomY - height * 0.76, cx + 2, bottomY - height * 0.62, cx, bottomY - height * 0.52);
        ctx.closePath(); ctx.fill();
      },
      watermarkRings: function (cx, cy) {
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(-14 * Math.PI / 180); ctx.translate(-cx, -cy);
        pen.strokeOval(cx - 310, cy - 190, cx + 310, cy + 190, CLASSIC_WATERMARK, 5);
        ctx.restore();
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(14 * Math.PI / 180); ctx.translate(-cx, -cy);
        pen.strokeOval(cx - 290, cy - 175, cx + 290, cy + 175, CLASSIC_WATERMARK, 3.5);
        ctx.restore();
        pen.strokeOval(cx - 230, cy - 140, cx + 230, cy + 140, CLASSIC_WATERMARK, 3.5);
        pen.sprout(cx, cy + 48, 96, CLASSIC_WATERMARK);
      },

      /** QrCodeGenerator.generateBitmap(280) drawn into a square with bilinear smoothing. */
      qr: function (uri, x, y, size) {
        const grid = deps && deps.qr ? deps.qr(uri) : null;
        if (!grid) return false;
        const n = grid.count;
        const OUT = 280;
        const quiet = 2;
        const qrW = n + quiet * 2;
        const outW = Math.max(OUT, qrW);
        const multiple = Math.floor(outW / qrW);
        const left = Math.floor((outW - n * multiple) / 2);
        const off = deps.createCanvas(outW, outW);
        const octx = off.getContext('2d');
        octx.fillStyle = WHITE;
        octx.fillRect(0, 0, outW, outW);
        octx.fillStyle = '#000000';
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (grid.isDark(r, c)) octx.fillRect(left + c * multiple, left + r * multiple, multiple, multiple);
          }
        }
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(off, x, y, size, size);
        ctx.restore();
        return true;
      }
    };
    return pen;
  }

  // ---------------------------------------------------------------------------
  // Page 1/2 — Classic Nursery layout (drawClassicNurseryPage)
  // ---------------------------------------------------------------------------
  function drawClassicPage(g, memo, s, pageIndex, totalPages) {
    const W = LOGICAL_W;
    const H = LOGICAL_H;
    g.fillRect(0, 0, W, H, WHITE);

    // Double maroon page frame
    g.strokeRect(46, 46, W - 46, H - 46, CLASSIC_MAROON, 7);
    g.strokeRect(60, 60, W - 60, H - 60, CLASSIC_MAROON, 2.6);

    const cLeft = 92;
    const cRight = W - 92;
    const contentWidth = cRight - cLeft;
    const centerX = W / 2;

    // Header block
    g.rosette(cLeft + 26, 114, 22, CLASSIC_MAROON);
    const phone = s.phone.trim();
    if (memo.isOrder) {
      g.centered(phone ? 'ORDER MEMO  |  Mob. ' + phone : 'ORDER MEMO', centerX, 122, paint(29, CLASSIC_MAROON, true));
    } else if (phone) {
      g.centered('Mob. ' + phone, centerX, 122, paint(29, CLASSIC_MAROON, true));
    }
    g.sprout(cRight - 30, 134, 44, CLASSIC_MAROON);

    const shopHindi = s.shopNameHindi.trim() ? s.shopNameHindi : BILL_DEFAULTS.shopNameHindi;
    const titlePaint = paint(66, CLASSIC_MAROON, true);
    const titleWidth = g.measure(shopHindi, titlePaint);
    g.centered(shopHindi, centerX, 212, titlePaint);
    g.rosette(centerX - titleWidth / 2 - 44, 190, 21, CLASSIC_MAROON);
    g.rosette(centerX + titleWidth / 2 + 44, 190, 21, CLASSIC_MAROON);

    const shopEnglish = '(' + (s.shopNameEnglish.trim() ? s.shopNameEnglish : BILL_DEFAULTS.shopNameEnglish) + ')';
    g.centered(shopEnglish, centerX, 260, paint(33, CLASSIC_MAROON, true));

    const addr1 = s.addressLine1.trim() ? s.addressLine1 : BILL_DEFAULTS.addressLine1;
    const addr2 = (!s.addressLine2.trim() || s.addressLine2 === BILL_DEFAULTS.rawAddressLine2)
      ? BILL_DEFAULTS.shortAddressLine2 : s.addressLine2;
    const addrPaint = paint(26, CLASSIC_DARK_MAROON, true);
    g.centered(addr1, centerX, 302, addrPaint);
    g.centered(addr2, centerX, 336, addrPaint);

    const tagline = s.tagline.trim() ? s.tagline : BILL_DEFAULTS.tagline;
    g.staticText(tagline, cLeft, 352, Math.trunc(contentWidth), paint(22, CLASSIC_MAROON, false), 'center', 2);

    g.line(cLeft, 422, cRight, 422, CLASSIC_MAROON, 3);

    // Memo & customer info block
    const labelPaint = paint(28, CLASSIC_MAROON, true);
    const valuePaint = paint(28, INK_DARK, true);
    const RULE = CLASSIC_ROW_DIVIDER;
    const RULE_W = 1.6;

    const leftColRight = cLeft + contentWidth * 0.58;
    const rightColLeft = leftColRight + 30;
    const valLeft = cLeft + 84;
    const valRight = leftColRight;
    const valCenterX = (valLeft + valRight) / 2;

    // Row 1
    g.left(memo.isOrder ? 'ऑर्डर' : 'नं०', cLeft, 476, labelPaint);
    const memoBoxText = memo.memoNumber + ' (Page ' + (pageIndex + 1) + '/' + totalPages + ')';
    g.fillRoundRect(valLeft, 438, valRight, 492, 10, CLASSIC_HEADER_TINT);
    g.strokeRoundRect(valLeft, 438, valRight, 492, 10, CLASSIC_MAROON, 2.6);
    g.centered(memoBoxText, valCenterX, 475, paint(27, CLASSIC_DARK_MAROON, true));

    const dateLabel = 'दिनांक: ';
    const dateLabelW = g.measure(dateLabel, labelPaint);
    g.left(dateLabel, rightColLeft, 476, labelPaint);
    const rightValStart = rightColLeft + dateLabelW + 6;
    const rightValCenter = (rightValStart + cRight) / 2;
    g.line(rightValStart, 483, cRight, 483, RULE, RULE_W);
    if (memo.date.trim()) {
      g.centeredEllipsized(memo.date.trim(), rightValCenter, 476, cRight - rightValStart - 10, valuePaint);
    }

    // Row 2
    g.left('नामः ', cLeft, 536, labelPaint);
    g.line(valLeft, 543, valRight, 543, RULE, RULE_W);
    if (memo.customerName.trim()) {
      g.centeredEllipsized(memo.customerName.trim(), valCenterX, 536, valRight - valLeft - 16, valuePaint);
    }
    const mobLabel = 'मो०: ';
    const mobLabelW = g.measure(mobLabel, labelPaint);
    g.left(mobLabel, rightColLeft, 536, labelPaint);
    const rightMobValStart = rightColLeft + mobLabelW + 6;
    g.line(rightMobValStart, 543, cRight, 543, RULE, RULE_W);
    if (memo.customerMobile.trim()) {
      g.centeredEllipsized(memo.customerMobile.trim(), rightValCenter, 536, cRight - rightValStart - 10, valuePaint);
    }

    // Row 3
    g.left('पता: ', cLeft, 594, labelPaint);
    g.line(valLeft, 601, valRight, 601, RULE, RULE_W);
    if (memo.customerAddress.trim()) {
      g.centeredEllipsized(memo.customerAddress.trim(), valCenterX, 594, valRight - valLeft - 16, valuePaint);
    }
    if (memo.isOrder && memo.dueDate.trim()) {
      const delivLabel = 'डिलीवरी: ';
      const delivLabelW = g.measure(delivLabel, labelPaint);
      g.left(delivLabel, rightColLeft, 594, labelPaint);
      const rightDelivStart = rightColLeft + delivLabelW + 6;
      g.line(rightDelivStart, 601, cRight, 601, RULE, RULE_W);
      g.centeredEllipsized(memo.dueDate.trim(), (rightDelivStart + cRight) / 2, 594, cRight - rightDelivStart - 10, valuePaint);
    }

    // Items table (strict 15 rows)
    const tableTop = 626;
    const thHeight = 68;
    const rowsTop = tableTop + thHeight;
    const rowHeight = 78;
    const rowsBottom = rowsTop + CLASSIC_ITEMS_PER_PAGE * rowHeight;
    const summaryHeight = 76;
    const tableBottom = rowsBottom + summaryHeight;

    const col0 = cLeft;
    const col1 = cLeft + 104;
    const col2 = col1 + 796;
    const col3 = col2 + 150;
    const col4 = col3 + 216;
    const col5 = col4 + 238;
    const col6 = cRight;

    g.watermarkRings(centerX, (rowsTop + rowsBottom) / 2);

    g.fillRect(col0, tableTop, col6, rowsTop, CLASSIC_MAROON);
    const thPaint = paint(25, WHITE, true);
    const thBase = tableTop + 44;
    g.centered('क्रम.', (col0 + col1) / 2, thBase, thPaint);
    g.left('सामग्री / पौधा का विवरण', col1 + 18, thBase, thPaint);
    g.centered('संख्या', (col2 + col3) / 2, thBase, thPaint);
    g.centered('दाम (दर)', (col3 + col4) / 2, thBase, thPaint);
    g.centered('रू०', (col4 + col5) / 2, thBase, thPaint);
    g.centered('पै०', (col5 + col6) / 2, thBase, thPaint);

    g.fillRect(col0, rowsBottom, col6, tableBottom, CLASSIC_HEADER_TINT);

    for (let r = 1; r < CLASSIC_ITEMS_PER_PAGE; r++) {
      const ry = rowsTop + r * rowHeight;
      g.line(col0, ry, col6, ry, RULE, RULE_W);
    }

    g.strokeRect(col0, tableTop, col6, tableBottom, CLASSIC_MAROON, 2.6);
    g.line(col0, rowsBottom, col6, rowsBottom, CLASSIC_MAROON, 2.6);
    g.line(col1, rowsTop, col1, rowsBottom, CLASSIC_MAROON, 1.9);
    g.line(col2, rowsTop, col2, rowsBottom, CLASSIC_MAROON, 1.9);
    g.line(col3, rowsTop, col3, rowsBottom, CLASSIC_MAROON, 1.9);
    g.line(col4, rowsTop, col4, tableBottom, CLASSIC_MAROON, 1.9);
    g.line(col5, rowsTop, col5, tableBottom, CLASSIC_MAROON, 1.9);
    [col1, col2, col3, col4, col5].forEach(function (cx) {
      g.line(cx, tableTop, cx, rowsTop, 'rgba(255,255,255,' + (120 / 255) + ')', 1.6);
    });

    const startIndex = pageIndex * CLASSIC_ITEMS_PER_PAGE;
    const endIndex = Math.min(memo.items.length, startIndex + CLASSIC_ITEMS_PER_PAGE);
    const pageItems = startIndex < endIndex ? memo.items.slice(startIndex, endIndex) : [];

    const rowNumPaint = paint(26, INK_DARK, false);
    const rowDescPaint = paint(25, INK_DARK, false);
    const rowAmtPaint = paint(26, INK_DARK, true);

    pageItems.forEach(function (item, localIdx) {
      const rTop = rowsTop + localIdx * rowHeight;
      const centerY = rTop + rowHeight / 2 + 9;
      const serial = startIndex + localIdx + 1;
      g.centered(String(serial), (col0 + col1) / 2, centerY, rowNumPaint);
      g.centeredVerticalStaticText(item.description.trim(), col1 + 16, rTop + 4, rowHeight - 8,
        Math.trunc(col2 - col1 - 30), rowDescPaint, 'left', 2);
      g.centered(formatCleanQty(item.quantity), (col2 + col3) / 2, centerY, rowNumPaint);
      g.right(formatRateNoSymbol(item.rate), col4 - 16, centerY, rowNumPaint);
      const rp = splitRupeesPaise(item.amount);
      g.right(rp[0], col5 - 16, centerY, rowAmtPaint);
      g.centered(rp[1], (col5 + col6) / 2, centerY, rowNumPaint);
    });

    // Summary row
    const isFinalPage = pageIndex === totalPages - 1;
    let runningSubtotal = 0;
    memo.items.slice(0, endIndex).forEach(function (it) { runningSubtotal += it.amount; });
    const summaryAmount = isFinalPage ? memo.totalPayable : runningSubtotal;
    const summaryLabel = isFinalPage
      ? (memo.isOrder ? 'कुल ऑर्डर राशि (Order Total) :-' : 'कुल देय (Total Payable inc. Dues) :-')
      : 'आगे ले जाया गया (Carried Over P' + (pageIndex + 2) + ') :-';
    const summaryBaseline = rowsBottom + summaryHeight / 2 + 10;
    g.right(summaryLabel, col4 - 20, summaryBaseline, paint(26, CLASSIC_MAROON, true));
    const sp = splitRupeesPaise(summaryAmount);
    g.right(sp[0], col5 - 16, summaryBaseline, paint(29, CLASSIC_DARK_MAROON, true));
    g.centered(sp[1], (col5 + col6) / 2, summaryBaseline, paint(26, CLASSIC_DARK_MAROON, true));

    // Words & settlement block
    const badgeCenterX = (col4 + col5) / 2;
    const dueAmountText = '₹ ' + formatPlainMoney(memo.balanceDue);
    const badgeHeight = 96;
    let badgeWidth = 300;
    if (isFinalPage && memo.balanceDue > 0.009) {
      const needed = g.measure(dueAmountText, paint(46, DUE_RED, true)) + 36;
      badgeWidth = Math.min(380, Math.max(300, needed));
    }
    const badgeLeft = badgeCenterX - badgeWidth / 2;
    const badgeRight = badgeCenterX + badgeWidth / 2;
    const textWidth = isFinalPage ? Math.trunc(badgeLeft - 24 - cLeft) : Math.trunc(contentWidth);

    const wordsY = tableBottom + 18;
    const wordsString = 'शब्दों में: ' + convertToIndianRupees(summaryAmount);
    const wordsUsedHeight = g.fittingStaticText(wordsString, cLeft, wordsY, textWidth, 32, 24, INK_DARK, true, 2);

    if (isFinalPage) {
      const discountRupees = computeDiscountRupees(memo);
      let line1 = 'Subtotal: ₹ ' + formatPlainMoney(memo.subtotal);
      line1 += '  |  छूट: -₹ ' + formatPlainMoney(discountRupees);
      if (memo.taxAmount > 0.009) {
        line1 += '  |  Tax (' + formatCleanQty(memo.taxPercentage) + '%): +₹ ' + formatPlainMoney(memo.taxAmount);
      }
      if (!memo.isOrder) {
        line1 += '  |  पिछला बकाया (Dues): +₹ ' + formatPlainMoney(memo.previousDues);
      }
      let dueSuffix = '';
      const note = memo.paymentStatusNote.trim();
      if (memo.isOrder) {
        dueSuffix = note ? ' [' + note + ']' : '';
      } else if (memo.balanceDue > 0.009) {
        const low = note.toLowerCase();
        dueSuffix = (note && low !== 'carry forward' && low !== 'fully paid') ? ' [' + note + ']' : ' [Carry Forward]';
      }
      const line2 = memo.isOrder
        ? 'अग्रिम जमा (Advance Paid): ₹ ' + formatPlainMoney(memo.paidAmount) + '  |  शेष (Balance): ₹ ' + formatPlainMoney(memo.balanceDue) + dueSuffix
        : 'जमा राशि (Paid): ₹ ' + formatPlainMoney(memo.paidAmount) + '  |  शेष बकाया (Balance Due): ₹ ' + formatPlainMoney(memo.balanceDue) + dueSuffix;

      const line1Top = wordsY + wordsUsedHeight + 16;
      const h1 = g.fittingStaticText(line1, cLeft, line1Top, textWidth, 30, 24, INK_MUTED, true, 2);
      const line2Color = memo.balanceDue > 0.009 ? DUE_RED : GREEN_STAMP;
      const line2Top = line1Top + h1 + 16;
      const h2 = g.fittingStaticText(line2, cLeft, line2Top, textWidth, 32, 24, line2Color, true, 2);

      // Status badge under the amount column
      const settlementCenterY = (wordsY + (line2Top + h2)) / 2;
      const badgeTop = settlementCenterY - badgeHeight / 2;
      drawBadgeBox(g, badgeLeft, badgeTop, badgeRight, badgeTop + badgeHeight, memo.balanceDue > 0.009, memo.isOrder, badgeWidth, dueAmountText);

      // UPI QR block
      if (isValidUpiVpa(s.upiVpa)) {
        const qrAmount = resolveBillQrAmount(memo.paidAmount, memo.totalPayable, memo.balanceDue);
        const upiUri = buildUpiUri(s.upiVpa, s.shopNameEnglish, qrAmount, s.upiDefaultNote.trim() ? s.upiDefaultNote : 'Bill ' + memo.memoNumber);
        const qrTop = 2196;
        if (upiUri && g.qr(upiUri, cLeft, qrTop, 190)) {
          g.strokeRect(cLeft, qrTop, cLeft + 190, qrTop + 190, CLASSIC_MAROON, 2);
          const qrTextMaxW = (cRight - 480) - (cLeft + 212);
          g.singleLineEllipsized('UPI: ' + s.upiVpa.trim(), cLeft + 212, qrTop + 70, qrTextMaxW, paint(23, INK_DARK, true));
          g.left('Scan to Pay', cLeft + 212, qrTop + 108, paint(22, INK_MUTED, false));
          if (qrAmount > 0.009) {
            g.left('Amount: ' + formatInr(qrAmount, s.currencySymbol), cLeft + 212, qrTop + 144, paint(22, GREEN_STAMP, true));
          }
        }
      }
    }

    // Footer (every page)
    const footerGreeting = s.termsNote.trim() ? s.termsNote : BILL_DEFAULTS.termsNote;
    g.singleLineEllipsized(footerGreeting, cLeft, 2432, (cRight - 480) - cLeft, paint(23, CLASSIC_MAROON, true));

    // Boxed digital stamp
    const sl = cRight - 460;
    const st = 2246;
    const sr = cRight;
    const sb = 2398;
    g.fillRoundRect(sl, st, sr, sb, 12, '#FAFDFB');
    g.strokeRoundRect(sl, st, sr, sb, 12, CLASSIC_MAROON, 2.6);
    const stampCx = (sl + sr) / 2;
    g.centered('✓ Digitally Signed', stampCx, 2292, paint(26, GREEN_STAMP, true));
    const signer = (s.signerName.trim() ? s.signerName : BILL_DEFAULTS.signerName).toUpperCase();
    g.centered('BY ' + signer, stampCx, 2334, paint(25, CLASSIC_MAROON, true));
    g.centered('Date - ' + memo.date, stampCx, 2374, paint(23, INK_DARK, false));
    g.centered('हस्ताक्षर (Authorized Signatory)', stampCx, 2438, paint(25, CLASSIC_MAROON, true));
  }

  /** The tinted Balance-Due / PAID badge shared by the Classic and Modern layouts. */
  function drawBadgeBox(g, l, t, r, b, isDue, isOrder, badgeWidth, amtStr) {
    const cornerR = 14;
    const color = isDue ? DUE_RED : GREEN_STAMP;
    const rgb = isDue ? '198,40,40' : '27,107,58';
    g.fillRoundRect(l, t, r, b, cornerR, 'rgba(' + rgb + ',' + (28 / 255) + ')');
    g.strokeRoundRect(l, t, r, b, cornerR, color, 2);
    const cx = (l + r) / 2;
    if (isDue) {
      g.text(isOrder ? 'Balance' : 'Balance Due', cx, t + 36, paint(24, DUE_RED, true), 'center');
      const maxAmountW = badgeWidth - 28;
      let size = 46;
      while (size > 26) {
        if (g.measure(amtStr, paint(size, DUE_RED, true)) <= maxAmountW) break;
        size -= 2;
      }
      g.text(amtStr, cx, t + 78, paint(size, DUE_RED, true), 'center');
    } else {
      const paidPaint = paint(46, GREEN_STAMP, true);
      // Paint.fontMetrics of the primary typeface (Roboto): ascent -0.9277em, descent 0.2441em
      const asc = -LATIN_ASC * paidPaint.size;
      const desc = LATIN_DESC * paidPaint.size;
      const baseline = (t + b) / 2 - (asc + desc) / 2;
      g.centered('✓ PAID', cx, baseline, paidPaint);
    }
  }

  // ---------------------------------------------------------------------------
  // Modern receipt layout (drawModernReceiptPage)
  // ---------------------------------------------------------------------------
  function drawModernStatusBadge(g, centerX, top, balanceDue, isOrder) {
    const isDue = balanceDue > 0.009;
    const amtStr = '₹ ' + formatPlainMoney(balanceDue);
    const badgeWidth = isDue
      ? Math.min(380, Math.max(300, g.measure(amtStr, paint(46, DUE_RED, true)) + 36))
      : 300;
    drawBadgeBox(g, centerX - badgeWidth / 2, top, centerX + badgeWidth / 2, top + 96, isDue, isOrder, badgeWidth, amtStr);
  }

  function drawSummaryLine(g, leftX, rightX, y, label, value, p) {
    g.text(label, leftX, y, p, 'left');
    g.right(value, rightX, y, p);
  }

  function drawModernPage(g, memo, s, pageIndex, totalPages) {
    const W = LOGICAL_W;
    const H = LOGICAL_H;
    g.fillRect(0, 0, W, H, MODERN_CREAM);

    g.strokeRect(50, 50, W - 50, H - 50, MODERN_MAROON, 6.5);
    g.strokeRect(64, 64, W - 64, H - 64, MODERN_MAROON, 2.5);
    const INNER = 2.5;

    const cLeft = 98;
    const cRight = W - 98;
    const contentWidth = cRight - cLeft;
    const centerX = W / 2;

    let headerMeta = memo.isOrder ? 'ORDER MEMO' : 'CASH MEMO';
    if (isValidGstin(s.gstin)) headerMeta += ' | GSTIN: ' + s.gstin.trim();
    headerMeta += ' | Page ' + (pageIndex + 1) + '/' + totalPages;
    g.centered(headerMeta, centerX, 122, paint(25, MODERN_DARK, true));
    g.centered(s.shopNameHindi + ' (' + s.shopNameEnglish + ')', centerX, 192, paint(50, MODERN_MAROON, true));
    g.staticText(s.tagline, cLeft, 212, Math.trunc(contentWidth), paint(22, MODERN_DARK, false), 'center', 2);

    let contactLine = s.addressLine1;
    if (s.addressLine2.trim()) {
      if (contactLine !== '') contactLine += ', ';
      contactLine += s.addressLine2;
    }
    if (s.phone.trim()) {
      if (contactLine !== '') contactLine += ' | ';
      contactLine += 'Mob: ' + s.phone.trim();
    }
    g.centered(contactLine, centerX, 298, paint(24, MODERN_DARK, true));
    g.line(cLeft, 322, cRight, 322, MODERN_MAROON, 3);

    const metaPaint = paint(27, MODERN_MAROON, true);
    g.left(memo.isOrder ? 'Order #: ' + memo.memoNumber : 'Memo #: ' + memo.memoNumber, cLeft, 368, metaPaint);
    const rightMeta = (memo.isOrder && memo.dueDate.trim())
      ? 'Date: ' + memo.date + ' | Delivery: ' + memo.dueDate
      : 'Date: ' + memo.date;
    g.right(rightMeta, cRight, 368, metaPaint);

    // Customer box
    const custTop = 392;
    const custBottom = 466;
    g.strokeRect(cLeft, custTop, cRight, custBottom, MODERN_MAROON, INNER);
    let custSummary = memo.customerName.trim() ? memo.customerName : 'Walk-in Customer';
    if (memo.customerAddress.trim()) custSummary += ' — ' + memo.customerAddress;
    if (memo.customerMobile.trim()) custSummary += ' (Mob: ' + memo.customerMobile + ')';
    g.centeredVerticalStaticText(custSummary, cLeft + 14, custTop + 6, (custBottom - custTop) - 12,
      Math.trunc(contentWidth - 28), paint(27, INK_DARK, true), 'center', 2);

    // Items table (up to 16 per page)
    const tableTop = 492;
    const thHeight = 62;
    const rowsTop = tableTop + thHeight;
    const rowHeight = 72;
    const startIndex = pageIndex * MODERN_ITEMS_PER_PAGE;
    const endIndex = Math.min(memo.items.length, startIndex + MODERN_ITEMS_PER_PAGE);
    const pageItems = startIndex < endIndex ? memo.items.slice(startIndex, endIndex) : [];
    const displayRows = pageItems.length === 0 ? 1 : pageItems.length;
    const rowsBottom = rowsTop + displayRows * rowHeight;

    const mCol0 = cLeft;
    const mCol1 = cLeft + 100;
    const mCol2 = mCol1 + 780;
    const mCol3 = mCol2 + 150;
    const mCol4 = mCol3 + 270;
    const mCol5 = cRight;

    g.fillRect(mCol0, tableTop, mCol5, rowsTop, MODERN_TH_BG);
    g.strokeRect(mCol0, tableTop, mCol5, rowsBottom, MODERN_MAROON, INNER);
    g.line(mCol0, rowsTop, mCol5, rowsTop, MODERN_MAROON, INNER);
    [mCol1, mCol2, mCol3, mCol4].forEach(function (cx) {
      g.line(cx, tableTop, cx, rowsBottom, MODERN_MAROON, INNER);
    });

    const thP = paint(25, MODERN_MAROON, true);
    const thBase = tableTop + 41;
    g.centered('#', (mCol0 + mCol1) / 2, thBase, thP);
    g.left('Item / Plant Description', mCol1 + 16, thBase, thP);
    g.centered('Qty', (mCol2 + mCol3) / 2, thBase, thP);
    g.right('Rate', mCol4 - 16, thBase, thP);
    g.right('Amount', mCol5 - 16, thBase, thP);

    const rowTxt = paint(25, INK_DARK, false);
    const rowBold = paint(25, INK_DARK, true);
    pageItems.forEach(function (item, localIdx) {
      const rTop = rowsTop + localIdx * rowHeight;
      if (localIdx > 0) g.line(mCol0, rTop, mCol5, rTop, MODERN_MAROON, INNER);
      const baseY = rTop + rowHeight / 2 + 9;
      g.centered(String(startIndex + localIdx + 1), (mCol0 + mCol1) / 2, baseY, rowTxt);
      g.centeredVerticalStaticText(item.description, mCol1 + 16, rTop + 4, rowHeight - 8,
        Math.trunc(mCol2 - mCol1 - 28), rowTxt, 'left', 2);
      g.centered(formatCleanQty(item.quantity), (mCol2 + mCol3) / 2, baseY, rowTxt);
      g.right(formatInr(item.rate, s.currencySymbol), mCol4 - 16, baseY, rowTxt);
      g.right(formatInr(item.amount, s.currencySymbol), mCol5 - 16, baseY, rowBold);
    });

    const isFinalPage = pageIndex === totalPages - 1;
    if (isFinalPage) {
      const footerTop = Math.min(rowsBottom + 36, 1830);
      const words = convertToIndianRupees(memo.totalPayable);
      const wordsHeight = g.staticText('In Words: ' + words, cLeft, footerTop, 810, paint(30, INK_DARK, false), 'left', 3);

      const totLeft = 980;
      const badgeCenterX = (totLeft + cRight) / 2;
      drawModernStatusBadge(g, badgeCenterX, footerTop, memo.balanceDue, memo.isOrder);

      if (isValidUpiVpa(s.upiVpa)) {
        const qrAmount = resolveBillQrAmount(memo.paidAmount, memo.totalPayable, memo.balanceDue);
        const upiUri = buildUpiUri(s.upiVpa, s.shopNameEnglish, qrAmount, s.upiDefaultNote.trim() ? s.upiDefaultNote : 'Bill ' + memo.memoNumber);
        const qrTop = footerTop + Math.max(100, wordsHeight + 24);
        if (upiUri && g.qr(upiUri, cLeft, qrTop, 220)) {
          g.strokeRect(cLeft, qrTop, cLeft + 220, qrTop + 220, MODERN_MAROON, INNER);
          g.left('UPI: ' + s.upiVpa.trim(), cLeft + 240, qrTop + 88, paint(24, INK_DARK, true));
          g.left('Scan to Pay', cLeft + 240, qrTop + 126, paint(23, INK_MUTED, false));
          if (qrAmount > 0.009) {
            g.left('Amount: ' + formatInr(qrAmount, s.currencySymbol), cLeft + 240, qrTop + 162, paint(22, GREEN_STAMP, true));
          }
        }
      }

      // Right totals column
      const badgeGap = Math.min(20, Math.max(0, 2340 - 282 - footerTop - 96 - 24));
      let ty = footerTop + 24 + 96 + badgeGap;
      const totPaint = paint(25, INK_DARK, false);
      const totBoldMaroon = paint(28, MODERN_MAROON, true);
      const sym = s.currencySymbol;

      drawSummaryLine(g, totLeft, cRight, ty, 'Subtotal', formatInr(memo.subtotal, sym), totPaint);
      ty += 42;
      const disc = computeDiscountRupees(memo);
      if (disc > 0.009) {
        drawSummaryLine(g, totLeft, cRight, ty, 'Discount', '- ' + formatInr(disc, sym), totPaint);
        ty += 42;
      }
      if (memo.taxAmount > 0.009) {
        drawSummaryLine(g, totLeft, cRight, ty, 'Tax (' + formatCleanQty(memo.taxPercentage) + '%)', formatInr(memo.taxAmount, sym), totPaint);
        ty += 42;
      }
      if (!memo.isOrder && memo.previousDues > 0.009) {
        drawSummaryLine(g, totLeft, cRight, ty, 'Previous Dues', '+ ' + formatInr(memo.previousDues, sym), totPaint);
        ty += 42;
      }
      g.line(totLeft, ty - 20, cRight, ty - 20, MODERN_MAROON, 3);
      ty += 12;
      drawSummaryLine(g, totLeft, cRight, ty, memo.isOrder ? 'Order Total' : 'Total Payable', formatInr(memo.totalPayable, sym), totBoldMaroon);
      ty += 20;
      g.line(totLeft, ty, cRight, ty, MODERN_MAROON, 3);
      ty += 40;
      drawSummaryLine(g, totLeft, cRight, ty,
        memo.isOrder ? 'Advance Paid (' + memo.paymentMethod + ')' : 'Paid (' + memo.paymentMethod + ')',
        formatInr(memo.paidAmount, sym), totPaint);
      if (memo.hasPendingDue) {
        ty += 42;
        drawSummaryLine(g, totLeft, cRight, ty, memo.isOrder ? 'Balance' : 'Carry Forward',
          formatInr(memo.balanceDue, sym), paint(26, DUE_RED, true));
      }
    } else {
      g.right('Continued on Page ' + (pageIndex + 2) + ' of ' + totalPages + ' →', cRight, rowsBottom + 56, paint(26, MODERN_MAROON, true));
    }

    // Terms & signatory
    g.staticText(s.termsNote.trim() ? s.termsNote : BILL_DEFAULTS.termsNote, cLeft, 2388, 1050, paint(22, INK_MUTED, false), 'left', 2);
    g.right('For ' + (s.signerName.trim() ? s.signerName : BILL_DEFAULTS.signerName), cRight, 2426, paint(26, MODERN_MAROON, true));
  }

  // ---------------------------------------------------------------------------
  // Public rendering API
  // ---------------------------------------------------------------------------
  function browserDeps() {
    return {
      createCanvas: function (w, h) {
        const c = root.document.createElement('canvas');
        c.width = w; c.height = h;
        return c;
      },
      qr: function (text) {
        if (!root.QRCode) return null;
        const holder = root.document.createElement('div');
        holder.style.display = 'none';
        root.document.body.appendChild(holder);
        try {
          const q = new root.QRCode(holder, { text: text, width: 64, height: 64, correctLevel: root.QRCode.CorrectLevel.M });
          const model = q && q._oQRCode;
          if (!model || typeof model.getModuleCount !== 'function') return null;
          return { count: model.getModuleCount(), isDark: function (r, c) { return model.isDark(r, c); } };
        } finally {
          holder.remove();
        }
      }
    };
  }

  let defaultDeps = null;
  function getDeps(override) {
    if (override) return override;
    if (!defaultDeps) defaultDeps = browserDeps();
    return defaultDeps;
  }

  /**
   * Draw one page on `canvas`. `canvasW/H` is the canvas pixel size; the logical 1800x2546 page is scaled to it.
   * (JPEG: 2200x3111 — same non-uniform scale as the app. PDF/preview: any size with the same aspect.)
   */
  function drawPage(canvas, memoRaw, profileRaw, layout, pageIndex, totalPages, depsOverride) {
    const memo = memoRaw && memoRaw.__bill ? memoRaw : normalizeMemo(memoRaw);
    const s = normalizeSettings(profileRaw);
    const layoutKey = normalizeLayoutKey(layout);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = WHITE;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(canvas.width / LOGICAL_W, 0, 0, canvas.height / LOGICAL_H, 0, 0);
    const g = createPen(ctx, getDeps(depsOverride));
    if (layoutKey === 'modern_receipt') drawModernPage(g, memo, s, pageIndex, totalPages);
    else drawClassicPage(g, memo, s, pageIndex, totalPages);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return canvas;
  }

  /** Create + draw every page. Returns [{canvas, pageNumber, totalPages}] */
  function renderBillCanvases(memoRaw, profileRaw, layout, opts) {
    const o = opts || {};
    const memo = normalizeMemo(memoRaw);
    const layoutKey = normalizeLayoutKey(layout);
    const total = calculatePageCount(memo, layoutKey);
    const deps = getDeps(o.deps);
    const w = o.width || JPEG_W;
    const h = o.height || Math.round(w * LOGICAL_H / LOGICAL_W);
    const pages = [];
    for (let i = 0; i < total; i++) {
      const canvas = deps.createCanvas(w, h);
      drawPage(canvas, memo, profileRaw, layoutKey, i, total, deps);
      pages.push({ canvas: canvas, pageNumber: i + 1, totalPages: total });
    }
    return pages;
  }

  // ---- Preview (on screen / print) -------------------------------------------
  /**
   * Fills `containerEl` with one <canvas class="bill-page-canvas"> per page. Canvas pixel width follows the
   * container width x devicePixelRatio (clamped 900..1800) so previews stay sharp but light.
   * Re-renders itself once the fonts finish loading.
   */
  function renderBillIntoElement(containerEl, memoRaw, profileRaw, layout, opts) {
    if (!containerEl) return { pageCount: 0, layoutKey: 'classic_nursery' };
    const o = opts || {};
    const layoutKey = normalizeLayoutKey(layout);
    const memo = normalizeMemo(memoRaw);
    const total = calculatePageCount(memo, layoutKey);
    const dpr = root.devicePixelRatio || 1;
    const cssW = containerEl.clientWidth || 360;
    const px = o.width || Math.min(LOGICAL_W, Math.max(900, Math.round(cssW * dpr)));
    const py = Math.round(px * LOGICAL_H / LOGICAL_W);

    Array.prototype.slice.call(containerEl.children).forEach(function (ch) {
      if (!(ch.tagName === 'CANVAS' && ch.classList.contains('bill-page-canvas'))) ch.remove();
    });
    const existing = Array.prototype.slice.call(containerEl.querySelectorAll('canvas.bill-page-canvas'));
    while (existing.length > total) existing.pop().remove();
    for (let i = 0; i < total; i++) {
      let c = existing[i];
      if (!c) {
        c = root.document.createElement('canvas');
        c.className = 'bill-page-canvas';
        containerEl.appendChild(c);
      }
      if (c.width !== px || c.height !== py) { c.width = px; c.height = py; }
      c.style.width = '100%';
      c.style.height = 'auto';
      c.style.aspectRatio = LOGICAL_W + ' / ' + LOGICAL_H;
      c.dataset.page = String(i + 1);
      drawPage(c, memo, profileRaw, layoutKey, i, total);
    }
    if (!fontsLoaded && !o.__retried) {
      ensureFontsLoaded().then(function () {
        if (root.document.body.contains(containerEl)) {
          renderBillIntoElement(containerEl, memoRaw, profileRaw, layout, Object.assign({}, o, { __retried: true }));
        }
      });
    }
    return { pageCount: total, layoutKey: layoutKey };
  }

  // ---- JPEG / PDF export ------------------------------------------------------
  /** Sync; uses whatever fonts are loaded. Prefer exportBillAsJpegs / exportBillAsPdf (they wait for fonts). */
  function renderBillJpegs(memoRaw, profileRaw, layout) {
    const pages = renderBillCanvases(memoRaw, profileRaw, layout, { width: JPEG_W, height: JPEG_H });
    return pages.map(function (p) {
      return {
        pageNumber: p.pageNumber,
        totalPages: p.totalPages,
        width: p.canvas.width,
        height: p.canvas.height,
        dataUrl: p.canvas.toDataURL('image/jpeg', JPEG_QUALITY)
      };
    });
  }

  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
    const bin = atob(parts[1]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  function triggerDownloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = root.document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /** CashMemo_<no> / OrderMemo_<no> (BillDocumentRenderer.renderJpegFiles / renderPdfFile). */
  function filePrefixFor(memoRaw) {
    const m = memoRaw || {};
    const isOrder = String(m.memoType || '').toUpperCase() === 'ORDER';
    return (isOrder ? 'OrderMemo_' : 'CashMemo_') + sanitizeFileToken(m.memoNumber);
  }

  function exportBillAsJpegs(memo, profile, layout) {
    return ensureFontsLoaded().then(function () {
      const pages = renderBillJpegs(memo, profile, layout);
      const base = filePrefixFor(memo);
      pages.forEach(function (p) {
        triggerDownloadBlob(dataUrlToBlob(p.dataUrl), base + '_P' + p.pageNumber + '.jpg');
      });
      return pages;
    });
  }

  function exportBillAsPdf(memo, profile, layout) {
    return ensureFontsLoaded().then(function () {
      if (!root.CashmemoPdfWriter) throw new Error('PdfWriter not loaded');
      const pages = renderBillJpegs(memo, profile, layout);
      const blob = root.CashmemoPdfWriter.buildPdfBlobFromJpegs(pages);
      triggerDownloadBlob(blob, filePrefixFor(memo) + '.pdf');
      return { pagesCount: pages.length, blob: blob };
    });
  }

  // Back-compat helpers the old renderer exported
  function formatIndianNumber(val, includeDecimals) {
    const v = Number.isFinite(Number(val)) ? Number(val) : 0;
    if (includeDecimals === false) {
      const r = Math.round(Math.abs(v));
      return (v < 0 ? '-' : '') + groupIndian(String(r));
    }
    return formatPlainMoney(v);
  }
  function splitRsPs(amount) {
    const p = splitRupeesPaise(amount);
    return { rsStr: p[0], psStr: p[1] === '--' ? '00' : p[1] };
  }

  const api = {
    CLASSIC_PER_PAGE: CLASSIC_ITEMS_PER_PAGE,
    MODERN_PER_PAGE: MODERN_ITEMS_PER_PAGE,
    LOGICAL_W: LOGICAL_W,
    LOGICAL_H: LOGICAL_H,
    JPEG_W: JPEG_W,
    JPEG_H: JPEG_H,
    PDF_A4_W: PDF_A4_W,
    PDF_A4_H: PDF_A4_H,
    BILL_DEFAULTS: BILL_DEFAULTS,
    normalizeLayoutKey: normalizeLayoutKey,
    normalizeMemo: normalizeMemo,
    normalizeSettings: normalizeSettings,
    calculatePageCount: calculatePageCount,
    paginateBillItems: paginateBillItems,
    formatIndianNumber: formatIndianNumber,
    splitRsPs: splitRsPs,
    ensureFontsLoaded: ensureFontsLoaded,
    areFontsLoaded: areFontsLoaded,
    renderBillIntoElement: renderBillIntoElement,
    renderBillCanvases: renderBillCanvases,
    renderBillJpegs: renderBillJpegs,
    exportBillAsJpegs: exportBillAsJpegs,
    exportBillAsPdf: exportBillAsPdf,
    drawPage: drawPage,
    filePrefixFor: filePrefixFor
  };
  // Pure helpers exposed for unit tests
  api._test = {
    round2: round2, groupIndian: groupIndian, formatPlainMoney: formatPlainMoney, formatInr: formatInr,
    splitRupeesPaise: splitRupeesPaise, formatRateNoSymbol: formatRateNoSymbol, formatCleanQty: formatCleanQty,
    convertToIndianRupees: convertToIndianRupees, buildUpiUri: buildUpiUri, resolveBillQrAmount: resolveBillQrAmount,
    isValidUpiVpa: isValidUpiVpa, isValidGstin: isValidGstin, computeDiscountRupees: computeDiscountRupees,
    ellipsizeEnd: ellipsizeEnd, wrapText: wrapText, buildLayout: buildLayout, tokenize: tokenize,
    sanitizeFileToken: sanitizeFileToken
  };
  return api;
});
