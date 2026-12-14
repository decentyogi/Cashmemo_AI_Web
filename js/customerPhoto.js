/**
 * Cashmemo Web — customer photo codec + processor
 * Port of domain/util/CustomerPhotoCodec.kt and data/local/CustomerPhotoProcessor.kt (Android app @ d7d21e4).
 * UMD: window.CashmemoPhoto in the browser, module.exports under Node. No dependencies, no network.
 *
 * Stored format is IDENTICAL to the app: a square 256x256 JPEG, <= 40 KB, EXIF/GPS stripped, carried as
 * standard Base64 (`photoBase64`) in backups / API / sync. Never store the original photo.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.CashmemoPhoto = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TARGET_SIZE_PX = 256;
  const MAX_PHOTO_BYTES = 40 * 1024; // 40 KB hard cap
  const INITIAL_JPEG_QUALITY = 80;
  const PASS_SIZES = [256, 192, 128, 96];
  const QUALITIES = [80, 72, 64, 56, 48, 40, 32, 24, 16, 10, 5];
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const REVERSE = new Int16Array(128).fill(-1);
  for (let i = 0; i < ALPHABET.length; i++) REVERSE[ALPHABET.charCodeAt(i)] = i;

  const asc = (s) => s.charCodeAt(0);

  /** Magic bytes of anything the picker may hand us (JPEG, PNG, GIF, BMP, WebP, HEIF/AVIF). Checked BEFORE decoding. */
  function hasSupportedInputImageHeader(b) {
    if (!b || b.length < 3) return false;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
    if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;
    if (b.length >= 4 && b[0] === asc('G') && b[1] === asc('I') && b[2] === asc('F') && b[3] === asc('8')) return true;
    if (b.length >= 2 && b[0] === asc('B') && b[1] === asc('M')) return true;
    if (b.length >= 12 && b[0] === asc('R') && b[1] === asc('I') && b[2] === asc('F') && b[3] === asc('F') &&
      b[8] === asc('W') && b[9] === asc('E') && b[10] === asc('B') && b[11] === asc('P')) return true;
    if (b.length >= 12 && b[4] === asc('f') && b[5] === asc('t') && b[6] === asc('y') && b[7] === asc('p')) return true;
    return false;
  }

  /** What may be STORED / synced: 12..40960 bytes and a JPEG, PNG or WebP header. */
  function hasValidImageBytesHeader(b) {
    if (!b || b.length < 12 || b.length > MAX_PHOTO_BYTES) return false;
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return true;
    return b[0] === asc('R') && b[1] === asc('I') && b[2] === asc('F') && b[3] === asc('F') &&
      b[8] === asc('W') && b[9] === asc('E') && b[10] === asc('B') && b[11] === asc('P');
  }

  function encodeBase64(bytes) {
    if (!bytes || bytes.length === 0) return '';
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const hasB1 = i + 1 < bytes.length;
      const hasB2 = i + 2 < bytes.length;
      const triple = (bytes[i] << 16) | ((hasB1 ? bytes[i + 1] : 0) << 8) | (hasB2 ? bytes[i + 2] : 0);
      out += ALPHABET[(triple >>> 18) & 63] + ALPHABET[(triple >>> 12) & 63] +
        (hasB1 ? ALPHABET[(triple >>> 6) & 63] : '=') + (hasB2 ? ALPHABET[triple & 63] : '=');
    }
    return out;
  }

  /** Strict decoder (whitespace ignored, length % 4 == 0, '=' only at the very end). Returns Uint8Array or null. */
  function decodeBase64(input) {
    const compact = String(input === null || input === undefined ? '' : input).replace(/\s+/g, '');
    if (compact.length === 0 || compact.length % 4 !== 0) return null;
    const padding = compact.endsWith('==') ? 2 : compact.endsWith('=') ? 1 : 0;
    const out = new Uint8Array((compact.length / 4) * 3 - padding);
    let o = 0;
    for (let i = 0; i < compact.length; i += 4) {
      const c0 = compact.charCodeAt(i); const c1 = compact.charCodeAt(i + 1);
      const c2 = compact.charCodeAt(i + 2); const c3 = compact.charCodeAt(i + 3);
      const v0 = c0 < 128 ? REVERSE[c0] : -1;
      const v1 = c1 < 128 ? REVERSE[c1] : -1;
      if (v0 < 0 || v1 < 0) return null;
      const isLastQuad = i + 4 === compact.length;
      let v2;
      if (c2 === 61 && isLastQuad && c3 === 61) v2 = -2;
      else if (c2 === 61) return null;
      else v2 = c2 < 128 ? REVERSE[c2] : -1;
      let v3;
      if (c3 === 61 && isLastQuad) v3 = -2;
      else if (c3 === 61) return null;
      else v3 = c3 < 128 ? REVERSE[c3] : -1;
      if (v2 === -1 || v3 === -1) return null;
      out[o++] = ((v0 << 2) | (v1 >>> 4)) & 255;
      if (v2 >= 0) {
        if (o < out.length) out[o++] = (((v1 & 15) << 4) | (v2 >>> 2)) & 255;
        if (v3 >= 0 && o < out.length) out[o++] = (((v2 & 3) << 6) | v3) & 255;
      }
    }
    return out;
  }

  /** Base64 string -> bytes, only if it is a valid storable photo (JPEG/PNG/WebP header, 12..40960 bytes). */
  function decodeValidSyncedPhotoBytes(base64) {
    if (base64 === null || base64 === undefined || String(base64).trim() === '') return null;
    const decoded = decodeBase64(base64);
    return decoded && hasValidImageBytesHeader(decoded) ? decoded : null;
  }

  /** Centre square crop of a w x h image. */
  function centerCropRect(w, h) {
    const side = Math.max(1, Math.min(w, h));
    return { sx: Math.max(0, Math.floor((w - side) / 2)), sy: Math.max(0, Math.floor((h - side) / 2)), side };
  }

  /* ---------------- browser defaults (replaced by tests through `deps`) ---------------- */

  function browserDeps() {
    return {
      async readHead(blob, n) { return new Uint8Array(await blob.slice(0, n).arrayBuffer()); },
      // Modern engines (Chrome >= 81, Firefox >= 77, Safari >= 13.1) apply EXIF orientation by default.
      async decodeImage(blob) {
        if (typeof createImageBitmap === 'function') {
          const bmp = await createImageBitmap(blob);
          return { width: bmp.width, height: bmp.height, source: bmp, close() { if (bmp.close) bmp.close(); } };
        }
        const url = URL.createObjectURL(blob);
        try {
          const img = new Image();
          img.src = url;
          await img.decode();
          return { width: img.naturalWidth, height: img.naturalHeight, source: img, close() {} };
        } finally { URL.revokeObjectURL(url); }
      },
      createCanvas(w, h) {
        const useOffscreen = typeof OffscreenCanvas === 'function';
        const canvas = useOffscreen ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
        return {
          width: w, height: h, canvas,
          getContext() { return canvas.getContext('2d'); },
          async toJpegBytes(quality) {
            const q = quality / 100;
            const blob = useOffscreen
              ? await canvas.convertToBlob({ type: 'image/jpeg', quality: q })
              : await new Promise((res) => canvas.toBlob(res, 'image/jpeg', q));
            return blob ? new Uint8Array(await blob.arrayBuffer()) : new Uint8Array(0);
          }
        };
      }
    };
  }

  function drawSquare(deps, source, sx, sy, side, size) {
    const c = deps.createCanvas(size, size);
    const ctx = c.getContext();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#ffffff'; // JPEG has no alpha: transparent PNGs become white, not black
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
    return c;
  }

  /**
   * File/Blob -> Promise<Uint8Array> of a stripped 256x256 JPEG <= 40 KB.
   * Throws Error with the app's exact messages:
   *   "Could not open selected image" | "Selected file is not a supported image" |
   *   "Could not decode selected image" | "Image is too large to process" |
   *   "Photo exceeds maximum compressed size limit"
   */
  async function processImage(blob, depsOverride) {
    const deps = Object.assign(browserDeps(), depsOverride || {});
    if (!blob) throw new Error('Could not open selected image');
    let head;
    try { head = await deps.readHead(blob, 16); } catch (e) { throw new Error('Could not open selected image'); }
    if (!head || head.length === 0 || !hasSupportedInputImageHeader(head)) throw new Error('Selected file is not a supported image');

    let img;
    try { img = await deps.decodeImage(blob); } catch (e) {
      throw new Error(e && /memory|allocation/i.test(String(e.message || e)) ? 'Image is too large to process' : 'Could not decode selected image');
    }
    if (!img || !(img.width > 0) || !(img.height > 0)) throw new Error('Selected file is not a supported image');

    try {
      const { sx, sy, side } = centerCropRect(img.width, img.height);
      let square;
      if (side > 2048) { // very large originals: two-step downscale keeps edges clean (app: inSampleSize)
        const mid = drawSquare(deps, img.source, sx, sy, side, 512);
        square = drawSquare(deps, mid.canvas, 0, 0, 512, TARGET_SIZE_PX);
      } else {
        square = drawSquare(deps, img.source, sx, sy, side, TARGET_SIZE_PX);
      }
      let current = square;
      for (const passSize of PASS_SIZES) {
        if (current.width > passSize) current = drawSquare(deps, current.canvas, 0, 0, current.width, passSize);
        for (const q of QUALITIES) {
          const bytes = await current.toJpegBytes(q);
          if (bytes && bytes.length > 0 && bytes.length <= MAX_PHOTO_BYTES) return bytes;
        }
      }
      throw new Error('Photo exceeds maximum compressed size limit');
    } finally {
      if (img.close) img.close();
    }
  }

  return {
    TARGET_SIZE_PX, MAX_PHOTO_BYTES, INITIAL_JPEG_QUALITY, PASS_SIZES, QUALITIES,
    hasSupportedInputImageHeader, hasValidImageBytesHeader, encodeBase64, decodeBase64,
    decodeValidSyncedPhotoBytes, centerCropRect, processImage
  };
});
