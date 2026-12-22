import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base64Bytes, decodeStoredImages, disposeStudyImages } from '../renderer/viewer/canvas.js';

const reference = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const GOOD = Buffer.from([137, 80, 78, 71]).toString('base64');

// Installs the stubs the decode needs under Node (no document, no createImageBitmap), runs `body`, restores both.
async function withStubs(body) {
  const saved = { document: globalThis.document, createImageBitmap: globalThis.createImageBitmap };
  const state = { created: 0, blobs: [] };
  globalThis.document = { createElement: () => { state.created += 1; throw new Error('no canvas expected'); } };
  globalThis.createImageBitmap = async (blob) => {
    state.blobs.push(blob);
    return { width: 400, height: 600, closed: false, close() { this.closed = true; } };
  };
  try {
    await body(state);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete globalThis[key]; else globalThis[key] = value;
    }
  }
}

const makeSidecar = (extra = {}) => ({
  image_png: Buffer.from([1, 2, 3, 4, 5]).toString('base64'),
  mask_png: Buffer.from([9, 8, 7]).toString('base64'),
  ...extra,
});

test('base64Bytes gives atob\'s bytes', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  const cases = [Buffer.from(all).toString('base64')];
  for (let n = 0; n <= 6; n += 1) cases.push(Buffer.from(all.subarray(0, n)).toString('base64'));
  cases.push(Buffer.from(all.subarray(0, 4)).toString('base64').replace(/=+$/, ''), 'QR==', 'QUJ=', ' QU\nJD ');
  for (const s of cases) assert.deepEqual(base64Bytes(s), reference(s), JSON.stringify(s));
});

test('base64Bytes throws atob\'s own error for damaged input', () => {
  for (const bad of ['Q', 'QUJD*', undefined]) {
    let expected = null;
    try { atob(bad); } catch (error) { expected = error; }
    assert.ok(expected, 'atob rejects it');
    assert.throws(() => base64Bytes(bad), (error) => error.name === expected.name && error.message === expected.message);
  }
});

test('decodeStoredImages decodes both PNGs and creates no canvas', async () => {
  await withStubs(async (state) => {
    const sidecar = makeSidecar({ labels: { L1: 20 } });
    const images = await decodeStoredImages(sidecar);
    assert.equal(state.created, 0, 'no document.createElement');
    assert.deepEqual(Object.keys(images).sort(), ['height', 'image', 'labels', 'mask', 'width']);
    assert.deepEqual([images.width, images.height], [400, 600]);
    assert.deepEqual(images.labels, { L1: 20 });
    assert.deepEqual(state.blobs.map((b) => b.type), ['image/png', 'image/png']);
    assert.deepEqual(new Uint8Array(await state.blobs[0].arrayBuffer()), reference(sidecar.image_png));
    assert.deepEqual(new Uint8Array(await state.blobs[1].arrayBuffer()), reference(sidecar.mask_png));
    disposeStudyImages(images);
    assert.ok(images.image.closed && images.mask.closed);
  });
});

test('decodeStoredImages gives null labels when the sidecar has none', async () => {
  await withStubs(async (state) => {
    const images = await decodeStoredImages(makeSidecar());
    assert.equal(images.labels, null);
    assert.equal(state.created, 0);
    assert.equal(state.blobs.length, 2);
  });
});

test('decodeStoredImages rejects when the image or the mask is missing', async () => {
  await withStubs(async () => {
    // atob's own error for a missing PNG, as loadStudyImages gives today (Review Focus 4).
    await assert.rejects(decodeStoredImages({ mask_png: GOOD }), { name: 'InvalidCharacterError' });
    await assert.rejects(decodeStoredImages({ image_png: GOOD }), { name: 'InvalidCharacterError' });
  });
});
