import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const P = require('../../js/customerPhoto.js');
const V = JSON.parse(readFileSync(path.join(here, '../fixtures/photo_vectors.json'), 'utf8'));
const fromHex = (h) => Uint8Array.from(Buffer.from(h, 'hex'));
const hex = (u8) => Buffer.from(u8).toString('hex');

test('constants match the app', () => {
  assert.equal(P.TARGET_SIZE_PX, 256);
  assert.equal(P.MAX_PHOTO_BYTES, 40960);
  assert.equal(P.INITIAL_JPEG_QUALITY, 80);
  assert.deepEqual(P.PASS_SIZES, [256, 192, 128, 96]);
  assert.deepEqual(P.QUALITIES, [80, 72, 64, 56, 48, 40, 32, 24, 16, 10, 5]);
});

test('magic-byte checks (input vs storable)', () => {
  for (const v of V.headers) {
    const b = fromHex(v.hex);
    assert.equal(P.hasSupportedInputImageHeader(b), v.input, v.name + ' (input)');
    assert.equal(P.hasValidImageBytesHeader(b), v.store, v.name + ' (store)');
  }
  assert.equal(P.hasSupportedInputImageHeader(null), false);
  assert.equal(P.hasValidImageBytesHeader(undefined), false);
});

test('strict base64 decode (same vectors as Python)', () => {
  for (const v of V.base64) {
    const got = P.decodeBase64(v.s);
    assert.equal(got === null ? null : hex(got), v.hex, JSON.stringify(v.s));
  }
});

test('base64 round trip equals the platform encoder', () => {
  for (const v of V.roundTrip) {
    const b = fromHex(v.hex);
    assert.equal(P.encodeBase64(b), v.b64);
    assert.equal(P.encodeBase64(b), Buffer.from(b).toString('base64'));
    assert.equal(hex(P.decodeBase64(v.b64)), v.hex);
  }
  assert.equal(P.encodeBase64(new Uint8Array(0)), '');
});

test('decodeValidSyncedPhotoBytes rejects corrupt, non-image and oversized payloads', () => {
  for (const v of V.synced) assert.equal(P.decodeValidSyncedPhotoBytes(v.b64) !== null, v.valid, v.name);
  assert.equal(P.decodeValidSyncedPhotoBytes(null), null);
  assert.equal(P.decodeValidSyncedPhotoBytes(undefined), null);
});

test('centerCropRect', () => {
  assert.deepEqual(P.centerCropRect(600, 400), { sx: 100, sy: 0, side: 400 });
  assert.deepEqual(P.centerCropRect(400, 600), { sx: 0, sy: 100, side: 400 });
  assert.deepEqual(P.centerCropRect(300, 300), { sx: 0, sy: 0, side: 300 });
  assert.deepEqual(P.centerCropRect(0, 0), { sx: 0, sy: 0, side: 1 });
});

// ---- pipeline, driven by node-canvas through the injected deps (browser uses createImageBitmap + canvas) ----
let canvasLib = null;
try { canvasLib = require('canvas'); } catch (e) { /* optional devDependency */ }
const nodeDeps = () => ({
  readHead: async (blob, n) => new Uint8Array(blob.slice(0, n)),
  decodeImage: async (blob) => {
    const img = await canvasLib.loadImage(Buffer.from(blob));
    return { width: img.width, height: img.height, source: img, close() {} };
  },
  createCanvas: (w, h) => {
    const canvas = canvasLib.createCanvas(w, h);
    return { width: w, height: h, canvas, getContext: () => canvas.getContext('2d'),
      toJpegBytes: async (q) => new Uint8Array(canvas.toBuffer('image/jpeg', { quality: q / 100 })) };
  }
});
const makeJpeg = (w, h, painter) => {
  const c = canvasLib.createCanvas(w, h);
  painter(c.getContext('2d'), w, h);
  return new Uint8Array(c.toBuffer('image/jpeg', { quality: 0.95 }));
};

test('processImage: crops to 256x256, keeps colours, <= 40 KB, valid header', { skip: !canvasLib }, async () => {
  const src = makeJpeg(600, 400, (ctx, w, h) => { ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, w, h / 2); ctx.fillStyle = '#00ff00'; ctx.fillRect(0, h / 2, w, h / 2); });
  const out = await P.processImage(src, nodeDeps());
  assert.ok(out.length > 0 && out.length <= P.MAX_PHOTO_BYTES);
  assert.ok(P.hasValidImageBytesHeader(out));
  const img = await canvasLib.loadImage(Buffer.from(out));
  assert.equal(img.width, 256);
  assert.equal(img.height, 256);
  const c = canvasLib.createCanvas(256, 256); const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
  const top = ctx.getImageData(128, 20, 1, 1).data; const bottom = ctx.getImageData(128, 236, 1, 1).data;
  assert.ok(top[0] > 200 && top[1] < 60, 'top stays red');
  assert.ok(bottom[1] > 200 && bottom[0] < 60, 'bottom stays green');
});

test('processImage: noisy photo is squeezed under 40 KB by the quality/size ladder', { skip: !canvasLib }, async () => {
  let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const src = makeJpeg(1200, 900, (ctx, w, h) => {
    const id = ctx.createImageData(w, h);
    for (let i = 0; i < id.data.length; i += 4) { id.data[i] = rnd() * 255; id.data[i + 1] = rnd() * 255; id.data[i + 2] = rnd() * 255; id.data[i + 3] = 255; }
    ctx.putImageData(id, 0, 0);
  });
  const out = await P.processImage(src, nodeDeps());
  assert.ok(out.length <= P.MAX_PHOTO_BYTES, `got ${out.length}`);
  assert.ok(P.hasValidImageBytesHeader(out));
});

test('processImage: error messages match the app', async () => {
  const deps = { readHead: async (b, n) => new Uint8Array(Buffer.from(b).subarray(0, n)) };
  await assert.rejects(() => P.processImage(null, deps), { message: 'Could not open selected image' });
  await assert.rejects(() => P.processImage(Buffer.from('This is definitely not a JPEG image'), deps), { message: 'Selected file is not a supported image' });
  await assert.rejects(() => P.processImage(Buffer.alloc(0), deps), { message: 'Selected file is not a supported image' });
  const jpegHead = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]);
  await assert.rejects(() => P.processImage(jpegHead, Object.assign({}, deps, { decodeImage: async () => { throw new Error('bad data'); } })), { message: 'Could not decode selected image' });
  await assert.rejects(() => P.processImage(jpegHead, Object.assign({}, deps, { decodeImage: async () => { throw new Error('Out of memory'); } })), { message: 'Image is too large to process' });
  await assert.rejects(() => P.processImage(jpegHead, Object.assign({}, deps, { decodeImage: async () => ({ width: 0, height: 0, source: null }) })), { message: 'Selected file is not a supported image' });
  const fat = Object.assign({}, deps, {
    decodeImage: async () => ({ width: 300, height: 300, source: null, close() {} }),
    createCanvas: (w, h) => ({ width: w, height: h, canvas: {}, getContext: () => ({ fillRect() {}, drawImage() {} }), toJpegBytes: async () => new Uint8Array(P.MAX_PHOTO_BYTES + 1) })
  });
  await assert.rejects(() => P.processImage(jpegHead, fat), { message: 'Photo exceeds maximum compressed size limit' });
});

test('processImage: ladder tries sizes 256,192,128,96 x qualities in order', async () => {
  const seen = [];
  const deps = {
    readHead: async () => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]),
    decodeImage: async () => ({ width: 500, height: 300, source: {}, close() {} }),
    createCanvas: (w, h) => ({ width: w, height: h, canvas: { w, h }, getContext: () => ({ fillRect() {}, drawImage() {} }),
      toJpegBytes: async (q) => { seen.push(`${w}@${q}`); return new Uint8Array(w === 96 && q === 10 ? 100 : P.MAX_PHOTO_BYTES + 1); } })
  };
  const out = await P.processImage({}, deps);
  assert.equal(out.length, 100);
  const first = seen.filter((s) => s.startsWith('256@'));
  assert.deepEqual(first.map((s) => Number(s.split('@')[1])), P.QUALITIES);
  assert.deepEqual([...new Set(seen.map((s) => Number(s.split('@')[0])))], [256, 192, 128, 96]);
});
