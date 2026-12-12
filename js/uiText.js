/**
 * Shared UI Text / Title Case normalization utility (UMD).
 * Applies Android-style Title Case to buttons, headings, tabs, chips, labels,
 * and dialogs while preserving acronyms, Hindi Devanagari text, units/dates,
 * placeholders, and full prose sentences.
 */
(function (root) {
  'use strict';

  const ACRONYMS = new Set([
    'GSTIN', 'UPI', 'QR', 'CSV', 'JSON', 'PDF', 'JPEG', 'JPG', 'AI',
    'LWW', 'API', 'A4', 'REPLACE', 'VPA', 'ID', 'W', 'R', 'OTP', 'URL',
    'SMS', 'UI', 'RGB'
  ]);

  const PRESERVE_EXACT = new Map([
    ['dd/mm/yyyy', 'dd/MM/yyyy'],
    ['e.g.', 'e.g.'],
    ['.ttf', '.ttf'],
    ['.otf', '.otf'],
    ['.woff2', '.woff2'],
    ['localstorage', 'localStorage'],
    ['firebase', 'Firebase'],
    ['gemini', 'Gemini'],
    ['chatgpt', 'ChatGPT'],
    ['claude', 'Claude'],
    ['cashmemo', 'Cashmemo']
  ]);

  function isHindiText(str) {
    return /[\u0900-\u097F]/.test(String(str || ''));
  }

  function isSentenceLike(str) {
    const s = String(str || '').trim();
    if (!s) return false;
    // Period or exclamation at end (ignoring ellipsis) indicates prose sentence
    if (/(?<!\.{2})[.!]$/.test(s) && !/\be\.g\.$/.test(s)) {
      return true;
    }
    // Internal sentence break (period + space + capital letter, e.g. "First. Second?")
    const withoutEg = s.replace(/\be\.g\.\s*/gi, '');
    if (/(?<!\.\.)\.\s+[A-Z]/.test(withoutEg)) {
      return true;
    }
    const words = s.split(/\s+/).filter(Boolean);
    if (words.length >= 9 && /[.;]/.test(withoutEg)) return true;
    return false;
  }

  function transformCoreWord(core) {
    if (!core) return core;
    if (isHindiText(core)) return core;
    const lower = core.toLowerCase();
    if (PRESERVE_EXACT.has(lower)) {
      return PRESERVE_EXACT.get(lower);
    }
    const upper = core.toUpperCase();
    if (ACRONYMS.has(upper)) {
      return upper;
    }
    // Preserve numeric/symbolic codes like #1001, 15, %
    if (/^[#\d₹%+.,:/-]+$/.test(core)) {
      return core;
    }
    // Hyphenated tokens: e.g. First-time -> First-Time, Two-Way -> Two-Way
    if (core.includes('-') && core.length > 1) {
      return core.split('-').map(part => transformCoreWord(part)).join('-');
    }
    // Slash tokens: e.g. A4/Letter
    if (core.includes('/') && !/^dd\/mm\/yyyy$/i.test(core)) {
      return core.split('/').map(part => transformCoreWord(part)).join('/');
    }
    // Capitalize first ASCII letter, leave remainder intact so existing CamelCase stays clean
    const idx = core.search(/[A-Za-z]/);
    if (idx === -1) return core;
    return core.slice(0, idx) + core.charAt(idx).toUpperCase() + core.slice(idx + 1);
  }

  function transformToken(tok) {
    if (!tok || isHindiText(tok)) return tok;
    const lower = tok.toLowerCase();
    if (PRESERVE_EXACT.has(lower)) return PRESERVE_EXACT.get(lower);
    const m = tok.match(/^([("'\[#*+\-]*)(.+?)([)"'\].,:;?!…]*)$/);
    if (!m) return tok;
    const [, lead, core, trail] = m;
    if (PRESERVE_EXACT.has((core + trail).toLowerCase())) {
      return lead + PRESERVE_EXACT.get((core + trail).toLowerCase());
    }
    return lead + transformCoreWord(core) + trail;
  }

  function toTitleCase(input, { force = false } = {}) {
    if (input === null || input === undefined) return '';
    const raw = String(input);
    const trimmed = raw.trim();
    if (!trimmed) return raw;
    if (!force && isSentenceLike(trimmed)) return raw;

    return raw
      .split(/(\s+)/)
      .map(seg => (/^\s+$/.test(seg) ? seg : transformToken(seg)))
      .join('');
  }

  const exported = {
    ACRONYMS,
    PRESERVE_EXACT,
    isHindiText,
    isSentenceLike,
    toTitleCase
  };

  root.CashmemoUiText = exported;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
