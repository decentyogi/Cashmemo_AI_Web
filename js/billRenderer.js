/**
 * BillDocumentRenderer for Cashmemo Web (HTML Preview/Print + Canvas JPEG + Multi-page PDF)
 * Ports BillDocumentRenderer.kt:
 * - "Classic Nursery Bill" ('classic_nursery', 15 items/page, repeating header/footer, Rs/Ps cols, शब्दों में:, QR final page only)
 * - "Modern Receipt" ('modern_receipt', 16 items/page, CASH MEMO, optional GSTIN, Page X/Y, Paid/Due badge top of totals, QR final page only)
 * Zero hardcoded fallbacks ("NaN" GSTIN, dummy UPI VPA, dummy phone/address).
 */
(function (root) {
  'use strict';

  const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);
  const CLASSIC_PER_PAGE = 15;
  const MODERN_PER_PAGE = 16;

  function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatIndianNumber(val, includeDecimals = true) {
    const num = Number.isFinite(Number(val)) ? Number(val) : 0;
    return num.toLocaleString('en-IN', {
      minimumFractionDigits: includeDecimals ? 2 : 0,
      maximumFractionDigits: includeDecimals ? 2 : 0
    });
  }

  function splitRsPs(amount) {
    const totalPaise = Math.max(0, Math.round(Domain.round2(amount) * 100));
    const rs = Math.floor(totalPaise / 100);
    const ps = totalPaise % 100;
    return {
      rsStr: rs.toLocaleString('en-IN'),
      psStr: String(ps).padStart(2, '0')
    };
  }

  function normalizeLayoutKey(layout) {
    const s = String(layout || '').trim().toLowerCase();
    if (s === 'modern' || s === 'modern_receipt') return 'modern_receipt';
    return 'classic_nursery';
  }

  function paginateBillItems(items, perPage) {
    const clean = (Array.isArray(items) ? items : []).filter(
      it => String(it.description || '').trim() !== '' || (Number(it.rate) || 0) > 0
    );
    if (clean.length === 0) return [[]];
    const pages = [];
    for (let i = 0; i < clean.length; i += perPage) {
      pages.push(clean.slice(i, i + perPage));
    }
    return pages;
  }

  function computeBillData(memo, profile) {
    const isOrder = Domain.parseMemoType(memo?.memoType) === 'ORDER';
    const items = (Array.isArray(memo.items) ? memo.items : []).map(it => {
      const q = Number(it.quantity !== undefined ? it.quantity : it.qty) || 0;
      const r = Number(it.rate) || 0;
      return {
        description: String(it.description || '').trim(),
        quantity: q,
        rate: r,
        amount: Domain.round2(Number(it.amount) || (q * r))
      };
    }).filter(it => it.description !== '' || it.rate > 0);

    const calc = {
      subtotal: Domain.round2(Number(memo.subtotal) || items.reduce((s, it) => s + it.amount, 0)),
      discount: Domain.round2(Number(memo.discount) || 0),
      discountType: memo.discountType === '%' ? '%' : 'amount',
      taxPercentage: Domain.round2(Number(memo.taxPercentage) || 0),
      taxAmount: Domain.round2(Number(memo.taxAmount) || 0),
      previousDues: isOrder ? 0 : Domain.round2(Number(memo.previousDues) || 0),
      grandTotal: Domain.round2(Number(memo.grandTotal) || 0),
      paidAmount: Domain.round2(Number(memo.paidAmount) || 0),
      balanceDue: Domain.round2(Number(memo.balanceDue) || 0)
    };
    calc.totalPayable = Domain.round2(calc.grandTotal + calc.previousDues);
    if (calc.discountType === '%') {
      calc.discountAmount = Domain.round2((calc.subtotal * calc.discount) / 100);
    } else {
      calc.discountAmount = Math.min(calc.subtotal, calc.discount);
    }

    const wordsTarget = calc.totalPayable > 0 ? calc.totalPayable : calc.grandTotal;
    const n2w = root.NumberToWordsConverter || (typeof require === 'function' ? (() => {
      try { return require('./numberToWords.js'); } catch (_e) { return null; }
    })() : null);
    const wordsText = (n2w && typeof n2w.convertToIndianRupees === 'function')
      ? n2w.convertToIndianRupees(wordsTarget)
      : 'Zero Rupees Only';

    const cleanGstin = Domain.cleanGstin(profile?.gstin || '');
    const validUpi = Domain.isValidUpiVpa(profile?.upiVpa || '');
    const qrAmount = validUpi
      ? Domain.resolveBillQrAmount(calc.paidAmount, calc.totalPayable, calc.balanceDue)
      : 0;
    const docLabel = isOrder ? 'Order' : 'Memo';
    const customUpiNote = String(profile?.upiDefaultNote || '').trim();
    const upiNote = customUpiNote || `${docLabel} #${memo.memoNumber || ''}`;
    const upiUri = validUpi
      ? Domain.buildUpiUri(
        profile.upiVpa,
        profile.shopNameEnglish || profile.shopNameHindi || 'Nursery',
        qrAmount,
        upiNote
      )
      : '';

    const rawNote = String(memo.paymentStatusNote || '').trim();
    const settlementNote = isOrder
      ? rawNote
      : (rawNote && rawNote.toLowerCase() !== 'next day (कल देगा)' ? rawNote : 'Carry Forward');

    return {
      memo,
      isOrder,
      profile: profile || {},
      items,
      calc,
      wordsText,
      cleanGstin,
      validUpi,
      qrAmount,
      upiUri,
      settlementNote
    };
  }

  // =========================================================================
  // HTML Preview / Print Multi-Page Renderer
  // =========================================================================
  function renderClassicPageHtml(ctx, pageItems, pageIdx, totalPages, startSr) {
    const { memo, isOrder, profile, calc, wordsText, cleanGstin, upiUri, settlementNote } = ctx;
    const isFinal = pageIdx === totalPages - 1;
    const addressJoined = [profile.addressLine1, profile.addressLine2].filter(Boolean).join(', ');
    const qrElId = `slipQrBox_${pageIdx}`;

    const rowsHtml = [];
    for (let i = 0; i < CLASSIC_PER_PAGE; i++) {
      const it = pageItems[i];
      if (it) {
        const qStr = Number.isInteger(it.quantity) ? String(it.quantity) : String(Domain.round2(it.quantity));
        const { rsStr, psStr } = splitRsPs(it.amount);
        rowsHtml.push(`
          <tr>
            <td class="text-center w-8 font-mono">${startSr + i}</td>
            <td class="font-medium">${escapeHtml(it.description)}</td>
            <td class="text-center font-mono w-14">${escapeHtml(qStr)}</td>
            <td class="text-right font-mono w-16">${escapeHtml(formatIndianNumber(it.rate, false))}</td>
            <td class="text-right font-mono font-semibold w-20">${escapeHtml(rsStr)}</td>
            <td class="text-center font-mono w-10">${escapeHtml(psStr)}</td>
          </tr>
        `);
      } else {
        rowsHtml.push(`
          <tr>
            <td class="text-center text-transparent">.</td><td></td><td></td><td></td><td></td><td></td>
          </tr>
        `);
      }
    }

    const dueAmt = calc.balanceDue;
    const badgeLabel = isOrder ? 'Balance' : 'Balance Due';
    const badgeHtml = dueAmt > 0.009
      ? `<span class="inline-block px-3 py-1 text-[11px] font-bold rounded-full border border-[#C62828]/40 bg-[#FFF1F2] text-[#C62828]">${badgeLabel}: ₹ ${escapeHtml(formatIndianNumber(dueAmt, true))}</span>`
      : `<span class="inline-block px-3 py-1 text-[11px] font-bold rounded-full border border-[#1B6B3A]/40 bg-[#E6F4EA] text-[#1B6B3A]">PAID</span>`;

    const summaryTotals = [];
    if (calc.discountAmount > 0) summaryTotals.push(`Discount: -₹ ${formatIndianNumber(calc.discountAmount)}`);
    if (calc.taxAmount > 0) summaryTotals.push(`Tax: +₹ ${formatIndianNumber(calc.taxAmount)}`);
    if (!isOrder && calc.previousDues > 0) summaryTotals.push(`Prev Dues: ₹ ${formatIndianNumber(calc.previousDues)}`);

    const footerRightSignatory = profile.authorizedSignatory || profile.shopNameEnglish || profile.shopNameHindi || 'Authorized Signatory';
    const topRightPhone = profile.phoneNumber
      ? (isOrder ? `ORDER MEMO | Mob. ${profile.phoneNumber}` : `Mo.: ${profile.phoneNumber}`)
      : (isOrder ? 'ORDER MEMO' : '');

    return `
      <div class="slip-page-break mb-4 last:mb-0">
        <div class="cashmemo-slip">
          <div class="cashmemo-slip-outer-border">
            <div class="cashmemo-slip-inner-border relative overflow-hidden space-y-2.5 text-xs">
              <!-- Watermark Oval + Sprout Crest -->
              <div class="pointer-events-none absolute inset-0 flex items-center justify-center opacity-[0.045]">
                <svg viewBox="0 0 220 220" class="w-60 h-60 text-[#8B1527]" fill="none" stroke="currentColor" stroke-width="2.5">
                  <ellipse cx="110" cy="110" rx="95" ry="68" />
                  <ellipse cx="110" cy="110" rx="85" ry="58" stroke-dasharray="4 4" />
                  <path d="M110 148 V86 M110 112 C90 98 80 78 96 64 C108 74 112 94 110 112 Z M110 102 C128 88 140 72 126 56 C112 66 108 86 110 102 Z" fill="currentColor" />
                </svg>
              </div>

              <!-- Repeating Header -->
              <div class="relative text-center border-b border-[#8B1527]/35 pb-2">
                <div class="flex justify-between items-center text-[10px] font-bold mb-1">
                  <span>${isOrder ? 'ऑर्डर मेमो / ORDER MEMO' : 'कैश मेमो / CASH MEMO'}</span>
                  <div class="flex items-center gap-2">
                    ${totalPages > 1 ? `<span class="px-1.5 py-0.5 rounded bg-[#8B1527]/10">Page ${pageIdx + 1}/${totalPages}</span>` : ''}
                    ${topRightPhone ? `<span class="${isOrder ? 'text-[#8B1527] font-black' : ''}">${escapeHtml(topRightPhone)}</span>` : ''}
                  </div>
                </div>
                ${profile.shopNameHindi ? `<div class="slip-title-hindi text-xl leading-tight">${escapeHtml(profile.shopNameHindi)}</div>` : ''}
                ${profile.shopNameEnglish ? `<div class="text-sm font-black uppercase tracking-wide">${escapeHtml(profile.shopNameEnglish)}</div>` : ''}
                ${profile.tagline ? `<div class="text-[10px] opacity-90">${escapeHtml(profile.tagline)}</div>` : ''}
                ${addressJoined ? `<div class="text-[10px] font-semibold mt-0.5">${escapeHtml(addressJoined)}</div>` : ''}
                ${cleanGstin ? `<div class="text-[10px] font-mono">GSTIN: ${escapeHtml(cleanGstin)}</div>` : ''}
              </div>

              <!-- Repeating Buyer Info -->
              <div class="relative flex justify-between items-start gap-2 text-[11px] bg-[#8B1527]/[0.03] p-2 rounded border border-[#8B1527]/25">
                <div class="space-y-0.5 flex-1">
                  <div><span class="font-bold">श्रीमान / To:</span> ${escapeHtml(memo.customerName || '—')}</div>
                  ${memo.customerMobile ? `<div><span class="font-bold">Mo.:</span> ${escapeHtml(memo.customerMobile)}</div>` : ''}
                  ${memo.customerAddress ? `<div><span class="font-bold">पता / Address:</span> ${escapeHtml(memo.customerAddress)}</div>` : ''}
                </div>
                <div class="text-right shrink-0 space-y-0.5 font-mono">
                  <div><span class="font-bold">${isOrder ? 'ऑर्डर:' : 'नं०:'}</span> ${escapeHtml(memo.memoNumber || '')}</div>
                  <div><span class="font-bold">दिनांक / Date:</span> ${escapeHtml(memo.date || '')}</div>
                  ${isOrder && memo.dueDate ? `<div><span class="font-bold">डिलीवरी:</span> <span class="underline font-bold">${escapeHtml(memo.dueDate)}</span></div>` : ''}
                </div>
              </div>

              <!-- Table -->
              <table class="slip-table relative">
                <thead>
                  <tr>
                    <th class="w-8">Sr</th>
                    <th class="text-left">विवरण / Particulars</th>
                    <th class="w-14">Qty</th>
                    <th class="w-16 text-right">Rate</th>
                    <th class="w-20 text-right">रुपये (Rs)</th>
                    <th class="w-10">पैसे</th>
                  </tr>
                </thead>
                <tbody>
                  ${rowsHtml.join('')}
                  ${isFinal ? `
                    <tr class="total-row">
                      <td colspan="4" class="text-right pr-2 font-black">${isOrder ? 'कुल ऑर्डर राशि (Order Total):-' : (calc.previousDues > 0 ? 'कुल देय (Total Payable):' : 'कुल योग (Grand Total):')}</td>
                      <td class="text-right font-mono">${escapeHtml(splitRsPs(calc.previousDues > 0 ? calc.totalPayable : calc.grandTotal).rsStr)}</td>
                      <td class="text-center font-mono">${escapeHtml(splitRsPs(calc.previousDues > 0 ? calc.totalPayable : calc.grandTotal).psStr)}</td>
                    </tr>
                  ` : ''}
                </tbody>
              </table>

              ${isFinal ? `
                <!-- Final Page Totals, Words, Settlement Line & QR -->
                <div class="relative pt-1 space-y-2">
                  ${summaryTotals.length > 0 ? `
                    <div class="text-[10px] font-mono text-right text-[#8B1527]/90">${escapeHtml(summaryTotals.join('  •  '))}</div>
                  ` : ''}

                  <div class="slip-words text-xs leading-snug bg-[#8B1527]/[0.03] px-2.5 py-1.5 rounded border border-[#8B1527]/20">
                    <span class="font-bold not-italic">शब्दों में:</span> ${escapeHtml(wordsText)}
                  </div>

                  <div class="flex flex-wrap items-center justify-between gap-2 bg-[#FBF8F4] px-3 py-2 rounded border border-[#8B1527]/35">
                    <div class="text-xs font-bold text-[#1F1A1C] space-y-0.5">
                      <div>
                        ${isOrder ? `
                          अग्रिम जमा (Advance Paid) <span class="font-mono font-black text-[#1B6B3A]">₹ ${escapeHtml(formatIndianNumber(calc.paidAmount))}</span>
                          <span class="mx-1.5 text-gray-400">|</span>
                          शेष (Balance) <span class="font-mono font-black ${dueAmt > 0.009 ? 'text-[#C62828]' : 'text-[#1B6B3A]'}">₹ ${escapeHtml(formatIndianNumber(dueAmt))}</span>
                          ${settlementNote ? `<span class="text-[11px] font-semibold text-[#6B5F63] ml-1">[${escapeHtml(settlementNote)}]</span>` : ''}
                        ` : `
                          जमा राशि (Paid) <span class="font-mono font-black text-[#1B6B3A]">₹ ${escapeHtml(formatIndianNumber(calc.paidAmount))}</span>
                          <span class="mx-1.5 text-gray-400">|</span>
                          शेष बकाया (Balance Due) <span class="font-mono font-black ${dueAmt > 0.009 ? 'text-[#C62828]' : 'text-[#1B6B3A]'}">₹ ${escapeHtml(formatIndianNumber(dueAmt))}</span>
                          ${dueAmt > 0.009 ? `<span class="text-[11px] font-semibold text-[#C62828] ml-1">[${escapeHtml(settlementNote)}]</span>` : ''}
                        `}
                      </div>
                    </div>
                  </div>

                  <div class="flex items-center justify-between gap-3 pt-1">
                    <div class="flex-1 text-center">${badgeHtml}</div>
                    ${upiUri ? `
                      <div class="text-center shrink-0">
                        <div id="${qrElId}" data-upi-uri="${escapeHtml(upiUri)}" class="upi-qr-container inline-block p-1 bg-white border border-gray-300 rounded"></div>
                        <div class="text-[9px] text-gray-600 font-mono mt-0.5">Scan &amp; Pay (UPI)</div>
                      </div>
                    ` : ''}
                  </div>
                </div>
              ` : `
                <div class="relative text-right text-[11px] italic font-semibold pt-2">
                  Continued on Page ${pageIdx + 2} of ${totalPages}...
                </div>
              `}

              <!-- Repeating Footer -->
              <div class="relative flex justify-between items-end pt-2 border-t border-[#8B1527]/25 text-[10px]">
                <div class="italic max-w-[60%]">${escapeHtml(profile.termsAndFooter || profile.termsNote || '')}</div>
                <div class="digital-signature-badge font-bold">
                  ${escapeHtml(footerRightSignatory)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderModernPageHtml(ctx, pageItems, pageIdx, totalPages, startSr) {
    const { memo, isOrder, profile, calc, wordsText, cleanGstin, upiUri } = ctx;
    const isFinal = pageIdx === totalPages - 1;
    const addressJoined = [profile.addressLine1, profile.addressLine2].filter(Boolean).join(', ');
    const qrElId = `slipQrBox_${pageIdx}`;

    const rowsHtml = [];
    for (let i = 0; i < MODERN_PER_PAGE; i++) {
      const it = pageItems[i];
      if (it) {
        const qStr = Number.isInteger(it.quantity) ? String(it.quantity) : String(Domain.round2(it.quantity));
        rowsHtml.push(`
          <tr>
            <td class="text-center w-8 font-mono">${startSr + i}</td>
            <td class="font-medium">${escapeHtml(it.description)}</td>
            <td class="text-center font-mono w-14">${escapeHtml(qStr)}</td>
            <td class="text-right font-mono w-20">${escapeHtml(formatIndianNumber(it.rate))}</td>
            <td class="text-right font-mono font-semibold w-24">${escapeHtml(formatIndianNumber(it.amount))}</td>
          </tr>
        `);
      } else {
        rowsHtml.push(`
          <tr>
            <td class="text-center text-transparent">.</td><td></td><td></td><td></td><td></td>
          </tr>
        `);
      }
    }

    const dueAmt = calc.balanceDue;
    const badgeLabel = isOrder ? 'Balance' : 'Balance Due';
    const badgeHtml = dueAmt > 0.009
      ? `<span class="inline-block px-3 py-1 text-[11px] font-bold rounded-full border border-[#C62828]/40 bg-[#FFF1F2] text-[#C62828]">${badgeLabel}: ₹ ${escapeHtml(formatIndianNumber(dueAmt, true))}</span>`
      : `<span class="inline-block px-3 py-1 text-[11px] font-bold rounded-full border border-[#1B6B3A]/40 bg-[#E6F4EA] text-[#1B6B3A]">PAID</span>`;

    const footerRightSignatory = profile.authorizedSignatory || profile.shopNameEnglish || profile.shopNameHindi || 'Authorized Signatory';

    return `
      <div class="slip-page-break mb-4 last:mb-0">
        <div class="cashmemo-slip border border-gray-300 p-4 text-[#1F1A1C]">
          <div class="space-y-2.5 text-xs">
            <!-- Header -->
            <div class="border-b-2 border-[#8B1527] pb-2 flex justify-between items-start gap-3">
              <div>
                ${profile.shopNameEnglish ? `<div class="text-base font-black uppercase text-[#8B1527] leading-tight">${escapeHtml(profile.shopNameEnglish)}</div>` : ''}
                ${profile.shopNameHindi ? `<div class="text-xs font-bold text-[#6B5F63]">${escapeHtml(profile.shopNameHindi)}</div>` : ''}
                ${profile.tagline ? `<div class="text-[10px] text-gray-600">${escapeHtml(profile.tagline)}</div>` : ''}
                ${addressJoined ? `<div class="text-[10px] text-gray-700 mt-0.5">${escapeHtml(addressJoined)}</div>` : ''}
                ${profile.phoneNumber ? `<div class="text-[10px] font-mono text-gray-700">Mo.: ${escapeHtml(profile.phoneNumber)}</div>` : ''}
                ${cleanGstin ? `<div class="text-[10px] font-mono font-semibold text-gray-800">GSTIN: ${escapeHtml(cleanGstin)}</div>` : ''}
              </div>
              <div class="text-right shrink-0">
                <div class="text-sm font-black tracking-widest text-[#8B1527]">${isOrder ? 'ORDER MEMO' : 'CASH MEMO'}</div>
                <div class="text-[11px] font-mono mt-1"><span class="font-bold">${isOrder ? 'Order #:' : 'Memo #:'}</span> ${escapeHtml(memo.memoNumber || '')}</div>
                <div class="text-[11px] font-mono"><span class="font-bold">Date:</span> ${escapeHtml(memo.date || '')}${isOrder && memo.dueDate ? ` | Delivery: ${escapeHtml(memo.dueDate)}` : ''}</div>
                ${totalPages > 1 ? `<div class="text-[10px] font-bold text-[#8B1527] mt-0.5">Page ${pageIdx + 1}/${totalPages}</div>` : ''}
              </div>
            </div>

            <!-- Buyer Box -->
            <div class="bg-[#F8F5F0] p-2 rounded border border-[#E2D9D0] text-[11px] flex flex-wrap justify-between gap-2">
              <div><span class="font-bold">To:</span> ${escapeHtml(memo.customerName || '—')}</div>
              ${memo.customerMobile ? `<div class="font-mono"><span class="font-bold">Mo.:</span> ${escapeHtml(memo.customerMobile)}</div>` : ''}
              ${memo.customerAddress ? `<div class="w-full"><span class="font-bold">Address:</span> ${escapeHtml(memo.customerAddress)}</div>` : ''}
            </div>

            <!-- Items Table -->
            <table class="slip-table">
              <thead>
                <tr>
                  <th class="w-8">Sr</th>
                  <th class="text-left">Description</th>
                  <th class="w-14">Qty</th>
                  <th class="w-20 text-right">Rate (₹)</th>
                  <th class="w-24 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                ${rowsHtml.join('')}
              </tbody>
            </table>

            ${isFinal ? `
              <div class="grid grid-cols-12 gap-3 pt-1 items-start">
                <div class="col-span-6 space-y-2.5">
                  <div class="bg-[#F8F5F0] p-2.5 rounded border border-[#E2D9D0] text-sm leading-snug">
                    <span class="font-bold text-[#8B1527]">In Words:</span>
                    <div class="italic font-semibold mt-0.5 text-[#1F1A1C]">${escapeHtml(wordsText)}</div>
                  </div>
                  ${upiUri ? `
                    <div class="text-center inline-block">
                      <div id="${qrElId}" data-upi-uri="${escapeHtml(upiUri)}" class="upi-qr-container inline-block p-1 bg-white border border-gray-300 rounded"></div>
                      <div class="text-[9px] text-gray-600 font-mono mt-0.5">Scan &amp; Pay (UPI)</div>
                    </div>
                  ` : ''}
                </div>
                <div class="col-span-6 space-y-2">
                  <div class="text-right">${badgeHtml}</div>
                  <div class="text-[11px] space-y-1 border border-[#8B1527]/30 rounded p-2 bg-[#FFFDF9]">
                    <div class="flex justify-between"><span>Subtotal:</span><span class="font-mono">₹ ${escapeHtml(formatIndianNumber(calc.subtotal))}</span></div>
                    ${calc.discountAmount > 0 ? `<div class="flex justify-between"><span>Discount:</span><span class="font-mono">- ₹ ${escapeHtml(formatIndianNumber(calc.discountAmount))}</span></div>` : ''}
                    ${calc.taxAmount > 0 ? `<div class="flex justify-between"><span>Tax:</span><span class="font-mono">+ ₹ ${escapeHtml(formatIndianNumber(calc.taxAmount))}</span></div>` : ''}
                    ${!isOrder && calc.previousDues > 0 ? `<div class="flex justify-between"><span>Previous Dues:</span><span class="font-mono">+ ₹ ${escapeHtml(formatIndianNumber(calc.previousDues))}</span></div>` : ''}
                    <div class="flex justify-between font-bold border-t border-gray-200 pt-1"><span>${isOrder ? 'Order Total:' : 'Total Payable:'}</span><span class="font-mono">₹ ${escapeHtml(formatIndianNumber(calc.totalPayable))}</span></div>
                    <div class="flex justify-between"><span>${isOrder ? 'Advance Paid' : 'Paid'} (${escapeHtml(memo.paymentMethod || 'Cash')}):</span><span class="font-mono text-[#1B6B3A] font-semibold">₹ ${escapeHtml(formatIndianNumber(calc.paidAmount))}</span></div>
                    ${dueAmt > 0.009 ? `
                      <div class="flex justify-between font-black border-t border-gray-200 pt-1">
                        <span>${isOrder ? 'Balance:' : 'Carry Forward:'}</span><span class="font-mono text-[#C62828]">₹ ${escapeHtml(formatIndianNumber(dueAmt))}</span>
                      </div>
                    ` : ''}
                  </div>
                </div>
              </div>
            ` : `
              <div class="text-right text-[11px] italic font-semibold pt-2">
                Continued on Page ${pageIdx + 2} of ${totalPages}...
              </div>
            `}

            <!-- Repeating Footer -->
            <div class="flex justify-between items-end pt-2 border-t border-gray-200 text-[10px]">
              <div class="italic text-gray-600 max-w-[60%]">${escapeHtml(profile.termsAndFooter || profile.termsNote || '')}</div>
              <div class="digital-signature-badge font-bold text-[#8B1527]">
                ${escapeHtml(footerRightSignatory)}
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderBillHtml(memo, profile, layout) {
    const layoutKey = normalizeLayoutKey(layout);
    const ctx = computeBillData(memo, profile);
    const perPage = layoutKey === 'modern_receipt' ? MODERN_PER_PAGE : CLASSIC_PER_PAGE;
    const chunks = paginateBillItems(ctx.items, perPage);

    let startSr = 1;
    const htmlPages = chunks.map((chunk, idx) => {
      const h = layoutKey === 'modern_receipt'
        ? renderModernPageHtml(ctx, chunk, idx, chunks.length, startSr)
        : renderClassicPageHtml(ctx, chunk, idx, chunks.length, startSr);
      startSr += chunk.length;
      return h;
    });

    return {
      html: htmlPages.join(''),
      pageCount: chunks.length,
      layoutKey,
      ctx
    };
  }

  function renderBillIntoElement(containerEl, memo, profile, layout) {
    if (!containerEl) return { pageCount: 0, layoutKey: 'classic_nursery' };
    const { html, pageCount, layoutKey, ctx } = renderBillHtml(memo, profile, layout);
    containerEl.innerHTML = html;

    // Render UPI QR only on final page element if valid UPI VPA exists
    const qrApi = root.QRCode;
    if (ctx.upiUri && qrApi) {
      const finalQrId = `slipQrBox_${pageCount - 1}`;
      const qrBox = document.getElementById(finalQrId);
      if (qrBox) {
        qrBox.innerHTML = '';
        new qrApi(qrBox, {
          text: ctx.upiUri,
          width: 84,
          height: 84,
          colorDark: '#1F1A1C',
          colorLight: '#FFFFFF',
          correctLevel: qrApi.CorrectLevel.M
        });
      }
    }

    return { pageCount, layoutKey };
  }

  // =========================================================================
  // High-Res Offline Canvas Renderer (Multi-Page JPEG & PDF)
  // =========================================================================
  function drawQrToCanvas(ctx, uri, x, y, size) {
    if (!uri || !window.QRCode) return;
    const temp = document.createElement('div');
    temp.style.display = 'none';
    document.body.appendChild(temp);
    try {
      const qr = new window.QRCode(temp, {
        text: uri,
        width: size,
        height: size,
        colorDark: '#1F1A1C',
        colorLight: '#FFFFFF',
        correctLevel: window.QRCode.CorrectLevel.M
      });
      if (qr && qr._oQRCode && typeof qr._oQRCode.getModuleCount === 'function') {
        const mod = qr._oQRCode;
        const count = mod.getModuleCount();
        const pad = Math.round(size * 0.06);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x, y, size, size);
        ctx.strokeStyle = '#D1D5DB';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, size, size);
        const cell = (size - pad * 2) / count;
        ctx.fillStyle = '#1F1A1C';
        for (let r = 0; r < count; r++) {
          for (let c = 0; c < count; c++) {
            if (mod.isDark(r, c)) {
              ctx.fillRect(x + pad + c * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
            }
          }
        }
        return;
      }
      const qCanvas = temp.querySelector('canvas');
      if (qCanvas) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(x, y, size, size);
        ctx.drawImage(qCanvas, x, y, size, size);
      }
    } finally {
      temp.remove();
    }
  }

  function drawPillBadge(ctx, text, bg, border, fg, cx, cy, fontPx = 22) {
    ctx.save();
    ctx.font = `bold ${fontPx}px sans-serif`;
    const metrics = ctx.measureText(text);
    const w = metrics.width + 44;
    const h = fontPx + 24;
    const x = cx - w / 2;
    const y = cy - h / 2;
    ctx.fillStyle = bg;
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, h / 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, cx, cy + 1);
    ctx.restore();
  }

  function renderClassicPageCanvas(dataCtx, pageItems, pageIdx, totalPages, startSr) {
    const W = 1588;
    const H = 2246;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d');
    const MAROON = '#8B1527';
    const { memo, isOrder, profile, calc, wordsText, cleanGstin, upiUri, settlementNote } = dataCtx;
    const isFinal = pageIdx === totalPages - 1;
    const dueAmt = calc.balanceDue;

    // Cream paper background + double border
    c.fillStyle = '#FFFDF9';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = MAROON;
    c.lineWidth = 7;
    c.strokeRect(42, 42, W - 84, H - 84);
    c.lineWidth = 2.5;
    c.strokeRect(56, 56, W - 112, H - 112);

    // Subtle watermark ovals
    c.save();
    c.globalAlpha = 0.055;
    c.strokeStyle = MAROON;
    c.lineWidth = 5;
    c.beginPath();
    c.ellipse(W / 2, H / 2, 340, 220, 0, 0, Math.PI * 2);
    c.stroke();
    c.restore();

    let y = 104;
    // Top bar
    c.fillStyle = MAROON;
    c.font = 'bold 22px sans-serif';
    c.textAlign = 'left';
    c.fillText(isOrder ? 'ऑर्डर मेमो / ORDER MEMO' : 'कैश मेमो / CASH MEMO', 90, y);
    c.textAlign = 'right';
    const rightTop = [
      totalPages > 1 ? `Page ${pageIdx + 1}/${totalPages}` : '',
      isOrder
        ? (profile.phoneNumber ? `ORDER MEMO | Mob. ${profile.phoneNumber}` : 'ORDER MEMO')
        : (profile.phoneNumber ? `Mo.: ${profile.phoneNumber}` : '')
    ].filter(Boolean).join('  •  ');
    c.fillText(rightTop, W - 90, y);

    y += 56;
    c.textAlign = 'center';
    if (profile.shopNameHindi) {
      c.font = 'bold 54px serif';
      c.fillText(profile.shopNameHindi, W / 2, y);
      y += 42;
    }
    if (profile.shopNameEnglish) {
      c.font = 'bold 34px sans-serif';
      c.fillText(profile.shopNameEnglish.toUpperCase(), W / 2, y);
      y += 32;
    }
    if (profile.tagline) {
      c.font = '22px sans-serif';
      c.fillText(profile.tagline, W / 2, y);
      y += 28;
    }
    const addr = [profile.addressLine1, profile.addressLine2].filter(Boolean).join(', ');
    if (addr) {
      c.font = 'bold 22px sans-serif';
      c.fillText(addr, W / 2, y);
      y += 28;
    }
    if (cleanGstin) {
      c.font = '20px monospace';
      c.fillText(`GSTIN: ${cleanGstin}`, W / 2, y);
      y += 24;
    }

    y += 12;
    c.strokeStyle = 'rgba(139, 21, 39, 0.35)';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(86, y); c.lineTo(W - 86, y); c.stroke();
    y += 18;

    // Buyer Box
    const buyerH = isOrder && memo.dueDate ? 128 : 114;
    c.fillStyle = 'rgba(139, 21, 39, 0.03)';
    c.strokeStyle = 'rgba(139, 21, 39, 0.35)';
    c.fillRect(86, y, W - 172, buyerH);
    c.strokeRect(86, y, W - 172, buyerH);
    c.fillStyle = MAROON;
    c.textAlign = 'left';
    c.font = 'bold 24px sans-serif';
    c.fillText(`श्रीमान / To: ${memo.customerName || '—'}`, 106, y + 36);
    c.font = '22px sans-serif';
    if (memo.customerMobile) c.fillText(`Mo.: ${memo.customerMobile}`, 106, y + 70);
    if (memo.customerAddress) c.fillText(`पता / Address: ${memo.customerAddress}`, 106, y + 100);
    c.textAlign = 'right';
    c.font = 'bold 24px monospace';
    c.fillText(`${isOrder ? 'ऑर्डर:' : 'नं०:'} ${memo.memoNumber || ''}`, W - 106, y + 38);
    c.fillText(`दिनांक / Date: ${memo.date || ''}`, W - 106, y + 74);
    if (isOrder && memo.dueDate) {
      c.fillText(`डिलीवरी: ${memo.dueDate}`, W - 106, y + 110);
    }

    y += buyerH + 22;

    // Table Header
    const colX = [86, 166, 870, 990, 1170, 1400, W - 86];
    const rowH = 66;
    c.fillStyle = MAROON;
    c.fillRect(86, y, W - 172, 56);
    c.fillStyle = '#FFFFFF';
    c.font = 'bold 22px sans-serif';
    c.textAlign = 'center';
    c.fillText('Sr', (colX[0] + colX[1]) / 2, y + 36);
    c.textAlign = 'left';
    c.fillText('विवरण / Particulars', colX[1] + 16, y + 36);
    c.textAlign = 'center';
    c.fillText('Qty', (colX[2] + colX[3]) / 2, y + 36);
    c.textAlign = 'right';
    c.fillText('Rate', colX[4] - 14, y + 36);
    c.fillText('रुपये (Rs)', colX[5] - 14, y + 36);
    c.textAlign = 'center';
    c.fillText('पैसे', (colX[5] + colX[6]) / 2, y + 36);

    y += 56;
    for (let i = 0; i < CLASSIC_PER_PAGE; i++) {
      const it = pageItems[i];
      c.strokeStyle = 'rgba(139, 21, 39, 0.32)';
      c.lineWidth = 1.5;
      c.strokeRect(86, y, W - 172, rowH);
      for (let k = 1; k < colX.length - 1; k++) {
        c.beginPath(); c.moveTo(colX[k], y); c.lineTo(colX[k], y + rowH); c.stroke();
      }
      if (it) {
        const { rsStr, psStr } = splitRsPs(it.amount);
        const qStr = Number.isInteger(it.quantity) ? String(it.quantity) : String(Domain.round2(it.quantity));
        c.fillStyle = MAROON;
        c.font = '22px monospace';
        c.textAlign = 'center';
        c.fillText(String(startSr + i), (colX[0] + colX[1]) / 2, y + 42);
        c.textAlign = 'left';
        c.font = '600 23px sans-serif';
        c.fillText(it.description.slice(0, 48), colX[1] + 14, y + 42);
        c.textAlign = 'center';
        c.font = '22px monospace';
        c.fillText(qStr, (colX[2] + colX[3]) / 2, y + 42);
        c.textAlign = 'right';
        c.fillText(formatIndianNumber(it.rate, false), colX[4] - 14, y + 42);
        c.font = 'bold 23px monospace';
        c.fillText(rsStr, colX[5] - 14, y + 42);
        c.textAlign = 'center';
        c.font = '22px monospace';
        c.fillText(psStr, (colX[5] + colX[6]) / 2, y + 42);
      }
      y += rowH;
    }

    if (isFinal) {
      const grandTarget = calc.previousDues > 0 ? calc.totalPayable : calc.grandTotal;
      const totSplit = splitRsPs(grandTarget);
      c.fillStyle = 'rgba(139, 21, 39, 0.05)';
      c.fillRect(86, y, W - 172, 62);
      c.strokeStyle = MAROON;
      c.lineWidth = 2.5;
      c.strokeRect(86, y, W - 172, 62);
      c.fillStyle = MAROON;
      c.font = 'bold 24px sans-serif';
      c.textAlign = 'right';
      c.fillText(
        isOrder
          ? 'कुल ऑर्डर राशि (Order Total) :-'
          : (calc.previousDues > 0 ? 'कुल देय (Total Payable):' : 'कुल योग (Grand Total):'),
        colX[4] - 14,
        y + 40
      );
      c.font = 'bold 26px monospace';
      c.fillText(totSplit.rsStr, colX[5] - 14, y + 40);
      c.textAlign = 'center';
      c.fillText(totSplit.psStr, (colX[5] + colX[6]) / 2, y + 40);
      y += 84;

      // Words
      c.fillStyle = '#FBF8F4';
      c.fillRect(86, y, W - 172, 62);
      c.strokeStyle = 'rgba(139, 21, 39, 0.25)';
      c.strokeRect(86, y, W - 172, 62);
      c.fillStyle = MAROON;
      c.textAlign = 'left';
      c.font = 'italic bold 22px serif';
      c.fillText(`शब्दों में: ${wordsText}`, 106, y + 38);
      y += 80;

      // Settlement Line
      c.fillStyle = '#FBF8F4';
      c.fillRect(86, y, W - 172, 64);
      c.strokeStyle = MAROON;
      c.strokeRect(86, y, W - 172, 64);
      c.fillStyle = '#1F1A1C';
      c.font = 'bold 24px sans-serif';
      if (isOrder) {
        const noteText = settlementNote ? ` [${settlementNote}]` : '';
        c.fillText(
          `अग्रिम जमा (Advance Paid): ₹ ${formatIndianNumber(calc.paidAmount)}  |  शेष (Balance): ₹ ${formatIndianNumber(dueAmt)}${noteText}`,
          106,
          y + 40
        );
      } else {
        const noteText = dueAmt > 0.009 ? `  [${settlementNote}]` : '';
        c.fillText(
          `जमा राशि (Paid) ₹ ${formatIndianNumber(calc.paidAmount)}   |   शेष बकाया (Balance Due) ₹ ${formatIndianNumber(dueAmt)}${noteText}`,
          106,
          y + 40
        );
      }
      y += 96;

      // Badge + QR on final page only
      if (dueAmt > 0.009) {
        drawPillBadge(
          c,
          `${isOrder ? 'Balance' : 'Balance Due'}: ₹ ${formatIndianNumber(dueAmt)}`,
          '#FFF1F2', '#C62828', '#C62828', W / 2, y + 36, 24
        );
      } else {
        drawPillBadge(c, 'PAID', '#E6F4EA', '#1B6B3A', '#1B6B3A', W / 2, y + 36, 24);
      }
      if (upiUri) {
        drawQrToCanvas(c, upiUri, W - 260, y - 16, 168);
        c.fillStyle = '#4B5563';
        c.font = '18px monospace';
        c.textAlign = 'center';
        c.fillText('Scan & Pay (UPI)', W - 176, y + 174);
      }
    } else {
      c.fillStyle = MAROON;
      c.font = 'italic bold 24px sans-serif';
      c.textAlign = 'right';
      c.fillText(`Continued on Page ${pageIdx + 2} of ${totalPages}...`, W - 96, y + 52);
    }

    // Repeating Footer
    const fy = H - 110;
    c.strokeStyle = 'rgba(139, 21, 39, 0.3)';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(86, fy - 42); c.lineTo(W - 86, fy - 42); c.stroke();
    c.fillStyle = MAROON;
    c.textAlign = 'left';
    c.font = 'italic 20px sans-serif';
    const footerTerms = profile.termsAndFooter || profile.termsNote || '';
    if (footerTerms) c.fillText(footerTerms.slice(0, 62), 92, fy);
    c.textAlign = 'right';
    c.font = 'bold 24px sans-serif';
    c.fillText(profile.authorizedSignatory || profile.shopNameEnglish || profile.shopNameHindi || 'Authorized Signatory', W - 96, fy);

    return canvas;
  }

  function renderModernPageCanvas(dataCtx, pageItems, pageIdx, totalPages, startSr) {
    const W = 1588;
    const H = 2246;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d');
    const MAROON = '#8B1527';
    const { memo, isOrder, profile, calc, wordsText, cleanGstin, upiUri } = dataCtx;
    const isFinal = pageIdx === totalPages - 1;
    const dueAmt = calc.balanceDue;

    c.fillStyle = '#FFFDF9';
    c.fillRect(0, 0, W, H);
    c.strokeStyle = '#D1D5DB';
    c.lineWidth = 3;
    c.strokeRect(48, 48, W - 96, H - 96);

    let y = 112;
    c.textAlign = 'left';
    c.fillStyle = MAROON;
    if (profile.shopNameEnglish) {
      c.font = 'bold 38px sans-serif';
      c.fillText(profile.shopNameEnglish.toUpperCase(), 88, y);
      y += 34;
    }
    if (profile.shopNameHindi) {
      c.fillStyle = '#4B5563';
      c.font = 'bold 26px serif';
      c.fillText(profile.shopNameHindi, 88, y);
      y += 30;
    }
    c.fillStyle = '#374151';
    c.font = '21px sans-serif';
    if (profile.tagline) { c.fillText(profile.tagline, 88, y); y += 26; }
    const addr = [profile.addressLine1, profile.addressLine2].filter(Boolean).join(', ');
    if (addr) { c.fillText(addr, 88, y); y += 26; }
    if (profile.phoneNumber) { c.fillText(`Mo.: ${profile.phoneNumber}`, 88, y); y += 26; }
    if (cleanGstin) { c.fillText(`GSTIN: ${cleanGstin}`, 88, y); y += 26; }

    c.textAlign = 'right';
    c.fillStyle = MAROON;
    c.font = 'bold 34px sans-serif';
    c.fillText(isOrder ? 'ORDER MEMO' : 'CASH MEMO', W - 88, 114);
    c.fillStyle = '#1F1A1C';
    c.font = 'bold 24px monospace';
    c.fillText(`${isOrder ? 'Order #:' : 'Memo #:'} ${memo.memoNumber || ''}`, W - 88, 152);
    const dateRight = isOrder && memo.dueDate
      ? `Date: ${memo.date || ''} | Delivery: ${memo.dueDate}`
      : `Date: ${memo.date || ''}`;
    c.fillText(dateRight, W - 88, 186);
    if (totalPages > 1) {
      c.fillStyle = MAROON;
      c.font = 'bold 22px sans-serif';
      c.fillText(`Page ${pageIdx + 1}/${totalPages}`, W - 88, 220);
    }

    y = Math.max(y + 18, 250);
    c.strokeStyle = MAROON;
    c.lineWidth = 4;
    c.beginPath(); c.moveTo(88, y); c.lineTo(W - 88, y); c.stroke();
    y += 22;

    c.fillStyle = '#F8F5F0';
    c.fillRect(88, y, W - 176, 94);
    c.strokeStyle = '#E2D9D0';
    c.lineWidth = 2;
    c.strokeRect(88, y, W - 176, 94);
    c.fillStyle = '#1F1A1C';
    c.textAlign = 'left';
    c.font = 'bold 24px sans-serif';
    c.fillText(`To: ${memo.customerName || '—'}`, 108, y + 36);
    c.font = '22px sans-serif';
    if (memo.customerAddress) c.fillText(`Address: ${memo.customerAddress}`, 108, y + 72);
    if (memo.customerMobile) {
      c.textAlign = 'right';
      c.fillText(`Mo.: ${memo.customerMobile}`, W - 108, y + 36);
    }
    y += 116;

    const colX = [88, 168, 960, 1090, 1280, W - 88];
    const rowH = 60;
    c.fillStyle = MAROON;
    c.fillRect(88, y, W - 176, 54);
    c.fillStyle = '#FFFFFF';
    c.font = 'bold 22px sans-serif';
    c.textAlign = 'center';
    c.fillText('Sr', (colX[0] + colX[1]) / 2, y + 35);
    c.textAlign = 'left';
    c.fillText('Description', colX[1] + 16, y + 35);
    c.textAlign = 'center';
    c.fillText('Qty', (colX[2] + colX[3]) / 2, y + 35);
    c.textAlign = 'right';
    c.fillText('Rate (₹)', colX[4] - 14, y + 35);
    c.fillText('Amount (₹)', colX[5] - 14, y + 35);
    y += 54;

    for (let i = 0; i < MODERN_PER_PAGE; i++) {
      const it = pageItems[i];
      c.strokeStyle = 'rgba(139, 21, 39, 0.28)';
      c.lineWidth = 1.5;
      c.strokeRect(88, y, W - 176, rowH);
      for (let k = 1; k < colX.length - 1; k++) {
        c.beginPath(); c.moveTo(colX[k], y); c.lineTo(colX[k], y + rowH); c.stroke();
      }
      if (it) {
        const qStr = Number.isInteger(it.quantity) ? String(it.quantity) : String(Domain.round2(it.quantity));
        c.fillStyle = '#1F1A1C';
        c.font = '22px monospace';
        c.textAlign = 'center';
        c.fillText(String(startSr + i), (colX[0] + colX[1]) / 2, y + 39);
        c.textAlign = 'left';
        c.font = '600 22px sans-serif';
        c.fillText(it.description.slice(0, 52), colX[1] + 14, y + 39);
        c.textAlign = 'center';
        c.font = '22px monospace';
        c.fillText(qStr, (colX[2] + colX[3]) / 2, y + 39);
        c.textAlign = 'right';
        c.fillText(formatIndianNumber(it.rate), colX[4] - 14, y + 39);
        c.font = 'bold 22px monospace';
        c.fillText(formatIndianNumber(it.amount), colX[5] - 14, y + 39);
      }
      y += rowH;
    }

    if (isFinal) {
      y += 26;
      // Left: In Words + QR
      c.fillStyle = '#F8F5F0';
      c.fillRect(88, y, 680, 120);
      c.strokeStyle = '#E2D9D0';
      c.strokeRect(88, y, 680, 120);
      c.fillStyle = MAROON;
      c.textAlign = 'left';
      c.font = 'bold 22px sans-serif';
      c.fillText('In Words:', 108, y + 34);
      c.fillStyle = '#1F1A1C';
      c.font = 'italic bold 21px serif';
      c.fillText(wordsText.slice(0, 54), 108, y + 70);
      if (wordsText.length > 54) c.fillText(wordsText.slice(54, 108), 108, y + 100);

      if (upiUri) {
        drawQrToCanvas(c, upiUri, 100, y + 144, 168);
        c.fillStyle = '#4B5563';
        c.font = '18px monospace';
        c.textAlign = 'center';
        c.fillText('Scan & Pay (UPI)', 184, y + 332);
      }

      // Right: PAID / Balance Due badge top + Totals Card
      const rx = 820;
      const rw = W - 88 - rx;
      if (dueAmt > 0.009) {
        drawPillBadge(
          c,
          `${isOrder ? 'Balance' : 'Balance Due'}: ₹ ${formatIndianNumber(dueAmt)}`,
          '#FFF1F2', '#C62828', '#C62828', rx + rw / 2, y + 26, 22
        );
      } else {
        drawPillBadge(c, 'PAID', '#E6F4EA', '#1B6B3A', '#1B6B3A', rx + rw / 2, y + 26, 22);
      }

      const ty = y + 66;
      const lines = [
        ['Subtotal:', `₹ ${formatIndianNumber(calc.subtotal)}`],
        calc.discountAmount > 0 ? ['Discount:', `- ₹ ${formatIndianNumber(calc.discountAmount)}`] : null,
        calc.taxAmount > 0 ? ['Tax:', `+ ₹ ${formatIndianNumber(calc.taxAmount)}`] : null,
        !isOrder && calc.previousDues > 0 ? ['Previous Dues:', `+ ₹ ${formatIndianNumber(calc.previousDues)}`] : null,
        [isOrder ? 'Order Total:' : 'Total Payable:', `₹ ${formatIndianNumber(calc.totalPayable)}`],
        [`${isOrder ? 'Advance Paid' : 'Paid'} (${memo.paymentMethod || 'Cash'}):`, `₹ ${formatIndianNumber(calc.paidAmount)}`],
        dueAmt > 0.009 ? [isOrder ? 'Balance:' : 'Carry Forward:', `₹ ${formatIndianNumber(dueAmt)}`] : null
      ].filter(Boolean);

      c.fillStyle = '#FFFDF9';
      c.fillRect(rx, ty, rw, lines.length * 42 + 24);
      c.strokeStyle = 'rgba(139, 21, 39, 0.3)';
      c.strokeRect(rx, ty, rw, lines.length * 42 + 24);
      lines.forEach(([lbl, val], idx) => {
        const ly = ty + 36 + idx * 42;
        c.textAlign = 'left';
        c.fillStyle = idx === lines.length - 1 ? '#1F1A1C' : '#4B5563';
        c.font = idx === lines.length - 1 ? 'bold 23px sans-serif' : '22px sans-serif';
        c.fillText(lbl, rx + 18, ly);
        c.textAlign = 'right';
        c.font = 'bold 23px monospace';
        c.fillText(val, rx + rw - 18, ly);
      });
    } else {
      c.fillStyle = MAROON;
      c.font = 'italic bold 24px sans-serif';
      c.textAlign = 'right';
      c.fillText(`Continued on Page ${pageIdx + 2} of ${totalPages}...`, W - 96, y + 48);
    }

    // Repeating Footer
    const fy = H - 104;
    c.strokeStyle = '#E5E7EB';
    c.lineWidth = 2;
    c.beginPath(); c.moveTo(88, fy - 42); c.lineTo(W - 88, fy - 42); c.stroke();
    c.fillStyle = '#4B5563';
    c.textAlign = 'left';
    c.font = 'italic 20px sans-serif';
    const footerTermsM = profile.termsAndFooter || profile.termsNote || '';
    if (footerTermsM) c.fillText(footerTermsM.slice(0, 62), 92, fy);
    c.fillStyle = MAROON;
    c.textAlign = 'right';
    c.font = 'bold 24px sans-serif';
    c.fillText(profile.authorizedSignatory || profile.shopNameEnglish || profile.shopNameHindi || 'Authorized Signatory', W - 96, fy);

    return canvas;
  }

  function renderBillJpegs(memo, profile, layout) {
    const layoutKey = normalizeLayoutKey(layout);
    const dataCtx = computeBillData(memo, profile);
    const perPage = layoutKey === 'modern_receipt' ? MODERN_PER_PAGE : CLASSIC_PER_PAGE;
    const chunks = paginateBillItems(dataCtx.items, perPage);

    let startSr = 1;
    return chunks.map((chunk, idx) => {
      const canvas = layoutKey === 'modern_receipt'
        ? renderModernPageCanvas(dataCtx, chunk, idx, chunks.length, startSr)
        : renderClassicPageCanvas(dataCtx, chunk, idx, chunks.length, startSr);
      startSr += chunk.length;
      return {
        pageNumber: idx + 1,
        totalPages: chunks.length,
        width: canvas.width,
        height: canvas.height,
        dataUrl: canvas.toDataURL('image/jpeg', 0.92)
      };
    });
  }

  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(',');
    const mime = parts[0].match(/:(.*?);/)?.[1] || 'image/jpeg';
    const bin = atob(parts[1]);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: mime });
  }

  function triggerDownloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function buildExportPrefix(memo) {
    const isOrder = Domain.parseMemoType(memo?.memoType) === 'ORDER';
    const safeNo = String(memo?.memoNumber || (isOrder ? 'order' : 'bill')).replace(/[^A-Za-z0-9_-]/g, '');
    return `${isOrder ? 'OrderMemo' : 'CashMemo'}_${safeNo}`;
  }

  function exportBillAsJpegs(memo, profile, layout) {
    const pages = renderBillJpegs(memo, profile, layout);
    const baseName = buildExportPrefix(memo);
    pages.forEach(p => {
      const blob = dataUrlToBlob(p.dataUrl);
      const fname = `${baseName}_P${p.pageNumber}.jpg`;
      triggerDownloadBlob(blob, fname);
    });
    return pages;
  }

  function exportBillAsPdf(memo, profile, layout) {
    if (!window.CashmemoPdfWriter) {
      throw new Error('PdfWriter not loaded');
    }
    const pages = renderBillJpegs(memo, profile, layout);
    const pdfBlob = window.CashmemoPdfWriter.buildPdfBlobFromJpegs(pages);
    const baseName = buildExportPrefix(memo);
    triggerDownloadBlob(pdfBlob, `${baseName}.pdf`);
    return { pagesCount: pages.length, blob: pdfBlob };
  }

  const exported = {
    CLASSIC_PER_PAGE,
    MODERN_PER_PAGE,
    normalizeLayoutKey,
    paginateBillItems,
    formatIndianNumber,
    splitRsPs,
    buildExportPrefix,
    renderBillHtml,
    renderBillIntoElement,
    renderBillJpegs,
    exportBillAsJpegs,
    exportBillAsPdf
  };

  root.CashmemoBillRenderer = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
