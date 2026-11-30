// SPDX-License-Identifier: AGPL-3.0-or-later
// Terrarium decoding, tile geometry, slope/aspect (Horn) and the point readout.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/core.js');

// Build a 256x256 terrarium RGBA tile from f(col, row) in metres.
function tile(f) {
  const px = new Uint8ClampedArray(65536 * 4);
  for (let r = 0; r < 256; r++) {
    for (let c = 0; c < 256; c++) {
      const [R, G, B] = C.encodeTerrarium(f(c, r)), j = (r * 256 + c) * 4;
      px[j] = R; px[j + 1] = G; px[j + 2] = B; px[j + 3] = 255;
    }
  }
  return px;
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b} (±${tol})`);

test('U35 terrarium encode/decode round-trips to within 1/256 m, including below sea level', () => {
  for (const m of [0, 1, 123.456, 2000.9, 8848.86, -86.2, -10994]) {
    const [r, g, b] = C.encodeTerrarium(m);
    const e = C.decodeTerrarium([r, g, b, 255])[0];
    near(e, m, 1 / 256, 'elevation');
  }
});

test('U36 tile rows map to the right latitudes', () => {
  near(C.tileLat(0, 0), 85.0511, 1e-4, 'top of the world');
  near(C.tileLat(0.5, 0), 0, 1e-9, 'equator');
  near(C.tileLat(1, 0), -85.0511, 1e-4, 'bottom');
  near(C.tileLat(2 ** 14, 15), 0, 1e-9, 'equator at z15');
});

test('U37 pixel size is about 156 km at zoom 0 and about 2.4 m at zoom 15 near the equator', () => {
  near(C.pixelRes(0, 0), 40075016.686 * Math.cos(0) / 256, 40000, 'z0');
  near(C.pixelRes(15, 2 ** 14), 40075016.686 / (256 * 2 ** 15), 0.01, 'z15');
  assert.ok(C.pixelRes(15, 12000) < C.pixelRes(15, 2 ** 14), 'pixels shrink away from the equator');
});

test('U38 flat ground has zero slope and neutral hillshade', () => {
  const d = C.derive(tile(() => 500), 12, 1600);
  assert.equal(d.slope[128 * 256 + 128], 0);
  near(d.shade[128 * 256 + 128], 180, 1, 'shade');
  const r = C.readPoint(d, 100.3, 77.8);
  near(r.m, 500, 0.01);
  near(r.slope, 0, 1e-6);
});

test('U39 an east-facing plane reads the analytic slope and faces east', () => {
  const z = 14, ty = 6400, res = C.pixelRes(z, ty), drop = 0.12 * res;   // 12 % grade, falling eastward
  const d = C.derive(tile((c) => 1000 - drop * c), z, ty);
  near(d.slope[50 * 256 + 50], 12, 1, 'tile slope byte');
  const r = C.readPoint(d, 128, 128);
  near(r.slope, 12, 0.05, 'readout slope (terrarium stores 1/256 m steps)');
  near(r.aspect, 90, 0.01, 'aspect');
  near(r.deg, Math.atan(0.12) * 180 / Math.PI, 0.01, 'degrees');
  assert.equal(C.aspectName(r.aspect), 'E');
});

test('U40 a south-facing plane faces south, a north-west plane faces NW', () => {
  const z = 14, ty = 6400, res = C.pixelRes(z, ty);
  const south = C.readPoint(C.derive(tile((c, r) => 900 - 0.2 * res * r), z, ty), 128, 128);
  near(south.aspect, 180, 0.01, 'south');
  const nw = C.readPoint(C.derive(tile((c, r) => 900 + 0.1 * res * (c + r)), z, ty), 128, 128);
  near(nw.aspect, 315, 0.01, 'north-west');
  assert.equal(C.aspectName(nw.aspect), 'NW');
});

test('U41 readout interpolates elevation between pixel centres', () => {
  const d = C.derive(tile((c) => c * 10), 13, 3000);
  near(C.readPoint(d, 10.5, 40.5).m, 100, 0.01, 'on a pixel centre');
  near(C.readPoint(d, 11.0, 40.5).m, 105, 0.01, 'half way');
  near(C.readPoint(d, 10.75, 40.5).m, 102.5, 0.01, 'quarter way');
});

test('U42 readout clamps at tile edges instead of reading outside', () => {
  const d = C.derive(tile((c, r) => c + r), 13, 3000);
  for (const [x, y] of [[0, 0], [256, 256], [-3, 300], [255.9, 0.1]]) {
    const r = C.readPoint(d, x, y);
    assert.ok(Number.isFinite(r.m) && Number.isFinite(r.slope) && Number.isFinite(r.aspect), `${x},${y}`);
    assert.ok(r.m >= 0 && r.m <= 510);
  }
});

test('U43 cliffs saturate the slope byte at 255 without wrapping', () => {
  const d = C.derive(tile((c) => (c < 128 ? 0 : 3000)), 15, 12000);
  assert.equal(d.slope[100 * 256 + 128], 255);
  assert.equal(d.slope[100 * 256 + 20], 0);
});

test('U44 compass names wrap correctly around north', () => {
  assert.equal(C.aspectName(0), 'N');
  assert.equal(C.aspectName(359), 'N');
  assert.equal(C.aspectName(11.2), 'N');
  assert.equal(C.aspectName(11.3), 'NNE');
  assert.equal(C.aspectName(180), 'S');
  assert.equal(C.aspectName(247.5), 'WSW');
  assert.equal(C.aspectName(-10), 'N');
  assert.equal(C.aspectName(720), 'N');
});
