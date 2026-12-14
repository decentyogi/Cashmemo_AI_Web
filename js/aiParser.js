/**
 * AiTextParser & AiPrompts for Cashmemo Web
 * Mirrors AiTextParser.kt and AiPrompts.kt:
 * - Devanagari digit conversion (०-९ -> 0-9)
 * - Rate list parsing (JSON, CSV with UTF-8 BOM & header support, AI pipe/tab/space lines)
 * - Handwritten memo parsing (JSON and key-value / table lines)
 * - CSV export builder with UTF-8 BOM and header PlantName,Category,RetailPrice,WholesalePrice
 */
(function (root) {
  'use strict';

  const DEVANAGARI_DIGITS = {
    '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
    '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
  };

  function toAsciiDigits(text) {
    return String(text || '').replace(/[०-९]/g, ch => DEVANAGARI_DIGITS[ch] || ch);
  }

  function parseFiniteAiNumber(val) {
    if (val === null || val === undefined || typeof val === 'boolean' || typeof val === 'object') return null;
    if (typeof val === 'number') return Number.isFinite(val) ? val : null;
    const raw = String(val).trim();
    if (!raw) return null;
    const ascii = toAsciiDigits(raw)
      .replace(/₹|Rs\.?|INR|\/-|,/gi, '')
      .replace(/\s+/g, '');
    if (!ascii || !/^-?\d+(?:\.\d+)?$/.test(ascii)) return null;
    const n = parseFloat(ascii);
    return Number.isFinite(n) ? n : null;
  }

  function formatAiNum(n) {
    if (!Number.isFinite(n)) return '';
    const clean = Object.is(n, -0) || n === 0 ? 0 : n;
    return clean % 1 === 0 ? String(Math.trunc(clean)) : String(clean);
  }

  function formatOptionalAiNumber(val) {
    const n = parseFiniteAiNumber(val);
    return n !== null && n > 0 ? formatAiNum(n) : '';
  }

  function formatAiQty(val) {
    const n = parseFiniteAiNumber(val);
    return n !== null && n > 0 ? formatAiNum(n) : '1';
  }

  function formatAiRate(val) {
    const n = parseFiniteAiNumber(val);
    return n !== null && n >= 0 ? formatAiNum(n) : '0';
  }

  function cleanNumber(text) {
    if (typeof text === 'number') return Number.isFinite(text) ? text : 0;
    const raw = String(text || '').trim();
    if (!raw || raw === '?' || raw.toLowerCase() === 'n/a' || raw === '-') return 0;
    const strict = parseFiniteAiNumber(raw);
    if (strict !== null) return strict;
    const ascii = toAsciiDigits(raw)
      .replace(/₹|Rs\.?|INR|\/-|,/gi, '')
      .trim();
    if (/^(?:nan|[+-]?infinity)$/i.test(ascii)) return 0;
    const match = ascii.match(/-?\d+(?:\.\d+)?/);
    if (!match) return 0;
    const n = parseFloat(match[0]);
    return Number.isFinite(n) ? n : 0;
  }

  function stripCodeFences(raw) {
    let s = String(raw || '').trim();
    const fenced = s.match(/```(?:json|csv|txt|text)?\s*([\s\S]*?)```/i);
    if (fenced) {
      s = fenced[1].trim();
    }
    return s;
  }

  function parseCsvRow(line) {
    const cells = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    cells.push(cur.trim());
    return cells;
  }

  function isHeaderOrDivider(line) {
    const lower = String(line || '').trim().toLowerCase();
    if (!lower) return true;
    if (/^[-=*_|.\s]+$/.test(lower)) return true;
    return (
      (lower.includes('plant') && (lower.includes('retail') || lower.includes('wholesale') || lower.includes('price'))) ||
      (lower.includes('name') && lower.includes('retail') && lower.includes('wholesale')) ||
      (lower.startsWith('sr') && lower.includes('name'))
    );
  }

  function normalizeParsedRateObject(obj) {
    if (!obj || typeof obj !== 'object') return null;
    const rawName = String(obj.name || obj.plantName || obj.plant || obj.item || obj.description || '').trim();
    const name = rawName === '?' ? '' : rawName;
    const category = String(obj.category || obj.cat || obj.group || '').trim();
    const rawRetail = parseFiniteAiNumber(obj.retailPrice ?? obj.retail ?? obj.r ?? obj.price);
    const rawWholesale = parseFiniteAiNumber(obj.wholesalePrice ?? obj.wholesale ?? obj.w);
    const retail = rawRetail !== null && rawRetail > 0 ? rawRetail : 0;
    const wholesale = rawWholesale !== null && rawWholesale > 0 ? rawWholesale : 0;
    const hasPrice = retail > 0 || wholesale > 0;
    if (!name && !hasPrice) return null;
    return { name, category, retailPrice: retail, wholesalePrice: wholesale, isValid: Boolean(name && hasPrice) };
  }

  function parseRateList(rawText) {
    const cleaned = stripCodeFences(String(rawText || '').replace(/^\uFEFF/, ''));
    if (!cleaned) return [];

    // 1. JSON array or object wrapper
    if (cleaned.startsWith('[') || cleaned.startsWith('{')) {
      try {
        const parsed = JSON.parse(cleaned);
        const arr = Array.isArray(parsed)
          ? parsed
          : (parsed.rates || parsed.plants || parsed.items || []);
        if (Array.isArray(arr)) {
          const out = arr.map(normalizeParsedRateObject).filter(Boolean);
          if (out.length > 0) return out;
        }
      } catch (_e) {
        // Fallback to line parsing
      }
    }

    const lines = cleaned.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) return [];

    // Check CSV header order if present
    let csvMode = false;
    let retailBeforeWholesale = true;
    let startIdx = 0;

    const firstLower = lines[0].toLowerCase();
    if (firstLower.includes(',') && (firstLower.includes('plant') || firstLower.includes('retail') || firstLower.includes('wholesale'))) {
      csvMode = true;
      const wIdx = firstLower.indexOf('wholesale');
      const rIdx = firstLower.indexOf('retail');
      if (wIdx !== -1 && rIdx !== -1 && wIdx < rIdx) {
        retailBeforeWholesale = false;
      }
      startIdx = 1;
    }

    const results = [];
    for (let i = startIdx; i < lines.length; i++) {
      let line = lines[i];
      if (isHeaderOrDivider(line)) continue;

      // Strip leading numbering like "1. " or "1) "
      line = line.replace(/^\s*\d+[.)]\s+/, '').trim();
      if (!line) continue;

      // Handle explicit CSV rows or tab/pipe separated columns
      let parts = null;
      if (line.includes('|')) {
        parts = line.split('|').map(p => p.trim());
      } else if (line.includes('\t')) {
        parts = line.split('\t').map(p => p.trim());
      } else if (csvMode || line.includes(',')) {
        const csvCells = parseCsvRow(line);
        if (csvCells.length >= 2) {
          parts = csvCells;
        }
      }

      if (parts && parts.length >= 2) {
        const rawFirst = parts[0].trim();
        if (isHeaderOrDivider(rawFirst) && rawFirst !== '?') continue;
        const name = rawFirst === '?' ? '' : rawFirst;

        let category = '';
        let retail = 0;
        let wholesale = 0;
        let sawNumericCol = false;

        // Inspect labelled price segments first (e.g. "W: 120" / "R: 150")
        const unlabelledNums = [];
        const textCols = [];
        for (let pIdx = 1; pIdx < parts.length; pIdx++) {
          const seg = parts[pIdx];
          if (!seg) continue;
          const wLabel = seg.match(/^(?:w|wh|wholesale)\s*[:=\-]?\s*(.+)$/i);
          const rLabel = seg.match(/^(?:r|ret|retail)\s*[:=\-]?\s*(.+)$/i);
          if (wLabel) {
            wholesale = cleanNumber(wLabel[1]);
            sawNumericCol = true;
          } else if (rLabel) {
            retail = cleanNumber(rLabel[1]);
            sawNumericCol = true;
          } else if (/^[?]?\s*₹?\s*[\d०-९.,]+(?:\s*\/-)?$/i.test(seg) || /^rs\.?\s*[\d०-९.,]+$/i.test(seg) || seg === '?') {
            unlabelledNums.push(cleanNumber(seg));
            sawNumericCol = true;
          } else {
            textCols.push(seg);
          }
        }

        if (textCols.length > 0 && !category) {
          category = textCols[0];
        }

        if (retail === 0 && wholesale === 0 && unlabelledNums.length > 0) {
          if (unlabelledNums.length === 1) {
            retail = unlabelledNums[0];
          } else if (csvMode) {
            retail = retailBeforeWholesale ? unlabelledNums[0] : unlabelledNums[1];
            wholesale = retailBeforeWholesale ? unlabelledNums[1] : unlabelledNums[0];
          } else {
            // AI line format: name | [category |] wholesale | retail
            wholesale = unlabelledNums[0];
            retail = unlabelledNums[1];
          }
        }

        const hasPrice = retail > 0 || wholesale > 0;
        if ((name && hasPrice) || ((rawFirst === '?' || sawNumericCol) && (name || hasPrice || parts.length >= 3))) {
          results.push({ name, category, retailPrice: retail, wholesalePrice: wholesale, isValid: Boolean(name && hasPrice) });
        }
        continue;
      }

      // Free-form line: extract trailing price numbers e.g. "Genda (गेंदा) 20 30" or "Mango - 120"
      const asciiLine = toAsciiDigits(line);
      const trailingNums = asciiLine.match(/(\d+(?:\.\d+)?)(?:\s+(\d+(?:\.\d+)?))?\s*$/);
      if (trailingNums) {
        const namePart = line.slice(0, trailingNums.index).replace(/[-–:]+$/, '').trim();
        const n1 = parseFloat(trailingNums[1]) || 0;
        const n2 = trailingNums[2] ? parseFloat(trailingNums[2]) : 0;
        if (namePart && (n1 > 0 || n2 > 0)) {
          const wholesale = n2 > 0 ? n1 : 0;
          const retail = n2 > 0 ? n2 : n1;
          results.push({ name: namePart, category: '', retailPrice: retail, wholesalePrice: wholesale });
        }
      }
    }

    return results;
  }

  function escapeCsvCell(value) {
    const v = String(value == null ? '' : value);
    const starters = ['=', '+', '-', '@', '\t', '\r'];
    const needsPrefix = starters.includes(v.charAt(0)) || starters.includes(v.replace(/^\s+/, '').charAt(0));
    const safe = needsPrefix ? "'" + v : v;
    return '"' + safe.replace(/"/g, '""') + '"';
  }

  function formatCsvNumber(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n === 0) return '0';
    return String(Object.is(n, -0) ? 0 : n);
  }

  function exportPlantRatesCsv(rates) {
    const header = 'PlantName,Category,RetailPrice,WholesalePrice';
    const rows = (rates || []).map(r => [
      escapeCsvCell(r?.name || ''),
      escapeCsvCell(r?.category || ''),
      formatCsvNumber(r?.retailPrice),
      formatCsvNumber(r?.wholesalePrice)
    ].join(','));
    return '\uFEFF' + [header, ...rows].join('\n') + '\n';
  }

  function exportMemosCsv(memos, rollForwardTargets = null, customers = null) {
    const Domain = root.CashmemoDomain || (typeof require === 'function' ? require('./domain.js') : null);
    const RF = root.CashmemoRollForward || (typeof require === 'function' ? require('./rollForward.js') : null);
    const cashOnly = (memos || []).filter(m =>
      Domain ? Domain.parseMemoType(m?.memoType) !== 'ORDER' : String(m?.memoType || 'CASH').toUpperCase() !== 'ORDER'
    );
    let targets = {};
    if (rollForwardTargets && typeof rollForwardTargets === 'object' && !Array.isArray(rollForwardTargets)) {
      targets = rollForwardTargets;
    } else if (Array.isArray(customers) && RF) {
      targets = RF.computeAcrossMemos(cashOnly, customers);
    }
    const header = 'MemoNumber,Date,CustomerName,Mobile,Address,Subtotal,Discount,Tax,PreviousDues,GrandTotal,PaidAmount,BalanceDue,PaymentMethod,Status';
    const rows = cashOnly.map(raw => {
      const m = Domain ? Domain.withEffectiveAmounts(raw) : raw;
      const carriedTarget = raw && raw.id ? targets[raw.id] : null;
      const dueAmt = carriedTarget ? 0 : (Number(m?.balanceDue) || 0);
      const hasDue = !carriedTarget && (Domain ? Domain.hasEffectivePendingDue(m) : dueAmt > 0.009);
      const statusNote = carriedTarget
        ? `Carried To #${carriedTarget.carriedByMemoNumber}`
        : (hasDue ? (String(m?.paymentStatusNote || '').trim() || 'Carry Forward') : 'Fully Paid');
      return [
        escapeCsvCell(m?.memoNumber || ''),
        escapeCsvCell(m?.date || ''),
        escapeCsvCell(m?.customerName || ''),
        escapeCsvCell(m?.customerMobile || ''),
        escapeCsvCell(m?.customerAddress || ''),
        formatCsvNumber(m?.subtotal),
        formatCsvNumber(m?.discount),
        formatCsvNumber(m?.taxAmount),
        formatCsvNumber(m?.previousDues),
        formatCsvNumber(m?.grandTotal),
        formatCsvNumber(m?.paidAmount),
        formatCsvNumber(dueAmt),
        escapeCsvCell(m?.paymentMethod || ''),
        escapeCsvCell(statusNote)
      ].join(',');
    });
    return '\uFEFF' + [header, ...rows].join('\n') + '\n';
  }

  function parseMemoText(rawText) {
    const cleaned = stripCodeFences(rawText);
    if (!cleaned) return null;

    if (cleaned.startsWith('{')) {
      try {
        const obj = JSON.parse(cleaned);
        if (obj && typeof obj === 'object') {
          const items = Array.isArray(obj.items) ? obj.items.map(it => ({
            description: String(it?.description || it?.name || it?.plant || '').trim(),
            quantity: formatAiQty(it?.quantity ?? it?.qty),
            rate: formatAiRate(it?.rate ?? it?.price)
          })).filter(it => it.description) : [];
          return {
            customerName: String(obj.customerName || obj.customer || '').trim(),
            customerMobile: String(obj.customerMobile || obj.mobile || obj.phone || '').trim(),
            customerAddress: String(obj.customerAddress || obj.address || '').trim(),
            date: String(obj.date || '').trim(),
            memoNumber: String(obj.memoNumber || '').trim(),
            discount: formatOptionalAiNumber(obj.discount),
            taxPercentage: formatOptionalAiNumber(obj.taxPercentage),
            previousDues: formatOptionalAiNumber(obj.previousDues),
            paidAmount: formatOptionalAiNumber(obj.paidAmount),
            items
          };
        }
      } catch (_e) {
        // fallback to line parser
      }
    }

    const lines = cleaned.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const result = {
      customerName: '',
      customerMobile: '',
      customerAddress: '',
      date: '',
      memoNumber: '',
      discount: '',
      taxPercentage: '',
      previousDues: '',
      paidAmount: '',
      items: []
    };

    lines.forEach(line => {
      if (/^[-=*_]+$/.test(line)) return;
      const kv = line.match(/^(customer|name|mobile|phone|address|date|memo\s*no\.?|discount|tax|tax\s*%?|previous\s*dues|paid)\s*:\s*(.+)$/i);
      if (kv) {
        const key = kv[1].toLowerCase().replace(/[\s%]+/g, '');
        const val = kv[2].trim();
        if (key === 'customer' || key === 'name') result.customerName = val;
        else if (key === 'mobile' || key === 'phone') result.customerMobile = val;
        else if (key === 'address') result.customerAddress = val;
        else if (key === 'date') result.date = val;
        else if (key === 'memono.' || key === 'memono') result.memoNumber = val;
        else if (key === 'discount') result.discount = formatOptionalAiNumber(val);
        else if (key === 'tax') result.taxPercentage = formatOptionalAiNumber(val);
        else if (key === 'previousdues') result.previousDues = formatOptionalAiNumber(val);
        else if (key === 'paid') result.paidAmount = formatOptionalAiNumber(val);
        return;
      }

      if (line.includes('|')) {
        const cols = line.split('|').map(c => c.trim());
        const desc = cols[0].replace(/^\d+[.)]\s+/, '').trim();
        if (desc && cols.length >= 3) {
          const qtyRaw = cols[1];
          const rateRaw = cols[2];
          const qty = formatAiQty(qtyRaw);
          const rate = formatAiRate(rateRaw);
          const uncertain = qtyRaw.includes('?') || rateRaw.includes('?');
          result.items.push({ description: desc, quantity: qty, rate, uncertain });
          return;
        }
      }

      const xMatch = toAsciiDigits(line).match(/^(.+?)\s+(\d+(?:\.\d+)?|\?)\s*[xX*]\s*(\d+(?:\.\d+)?|\?)$/);
      if (xMatch) {
        result.items.push({
          description: xMatch[1].replace(/^\d+[.)]\s+/, '').trim(),
          quantity: formatAiQty(xMatch[2]),
          rate: formatAiRate(xMatch[3]),
          uncertain: xMatch[2].includes('?') || xMatch[3].includes('?')
        });
        return;
      }

      const atMatch = toAsciiDigits(line).match(/^(.+?)\s+(\d+(?:\.\d+)?|\?)\s*@\s*(\d+(?:\.\d+)?|\?)$/);
      if (atMatch) {
        result.items.push({
          description: atMatch[1].replace(/^\d+[.)]\s+/, '').trim(),
          quantity: formatAiQty(atMatch[2]),
          rate: formatAiRate(atMatch[3]),
          uncertain: atMatch[2].includes('?') || atMatch[3].includes('?')
        });
      }
    });

    return result;
  }

  const AiPrompts = {
    getRateListPrompt(style = 'roman_with_hindi') {
      const styleInstruction = style === 'english_with_hindi'
        ? 'Format plant names as English (Devanagari Hindi), e.g. "Marigold (गेंदा)".'
        : style === 'as_written'
          ? 'Keep each plant name exactly as written on the list without translating.'
          : 'Format plant names as Roman Hindi (Devanagari Hindi), e.g. "Genda (गेंदा)".';

      return (
        'Extract every plant rate row from this nursery rate list image.\n' +
        styleInstruction + '\n' +
        'Return one plant per line using this exact pipe-delimited format:\n' +
        'PlantName | Category | WholesalePrice | RetailPrice\n' +
        'Or without category:\n' +
        'name | wholesale | retail\n' +
        'Rules:\n' +
        '- Use digits only for prices (0 if missing).\n' +
        '- Keep Category short (e.g. Fruit, Flower, Indoor, Palm, Avenue) or blank.\n' +
        '- Output only the extracted rows with no markdown or extra commentary.'
      );
    },

    getMemoPrompt(translationMode = 'english_with_hindi') {
      const itemRule = translationMode === 'hindi_only'
        ? 'Keep item names in Hindi/Hinglish as written.'
        : translationMode === 'english_only'
          ? 'Translate item names to clean English.'
          : 'Write item names as English (Hindi) where helpful.';

      return (
        'Extract this nursery bill/cash memo into strict JSON matching:\n' +
        '{\n' +
        '  "customerName": "",\n' +
        '  "customerMobile": "",\n' +
        '  "customerAddress": "",\n' +
        '  "date": "DD/MM/YYYY",\n' +
        '  "memoNumber": "",\n' +
        '  "discount": 0,\n' +
        '  "previousDues": 0,\n' +
        '  "paidAmount": null,\n' +
        '  "items": [{"description": "", "quantity": 1, "rate": 0}]\n' +
        '}\n' +
        itemRule + '\n' +
        'Return JSON only.'
      );
    }
  };

  const exported = {
    toAsciiDigits,
    parseFiniteAiNumber,
    formatAiNum,
    cleanNumber,
    stripCodeFences,
    escapeCsvCell,
    parseRateList,
    exportPlantRatesCsv,
    exportMemosCsv,
    parseMemoText,
    AiPrompts
  };

  root.CashmemoAiParser = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
