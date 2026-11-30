// SPDX-License-Identifier: AGPL-3.0-or-later
// Colour ramp, zones, lookup table and the overlay painter.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/core.js');

const base = (o) => Object.assign({}, C.sanitize(null).s, o);
const FLAT = 180;   // hillshade byte of flat ground (0.707 * 255)

test('U23 colour ramp hits its stops and interpolates between them', () => {
  assert.deepEqual(C.rampAt(0), [46, 125, 80]);
  assert.deepEqual(C.rampAt(7000), [238, 238, 242]);
  assert.deepEqual(C.rampAt(500), [65, 142, 79]);
  assert.deepEqual(C.rampAt(-100), [46, 125, 80]);
  assert.deepEqual(C.rampAt(20000), [238, 238, 242]);
  assert.deepEqual(C.rampAt(NaN), [46, 125, 80]);
});

test('U24 zone lists cover 0-7,000 ft and end with an open-ended zone', () => {
  for (const [w, n] of [[250, 29], [500, 15], [1000, 8]]) {
    const Z = C.zoneList(w);
    assert.equal(Z.length, n);
    assert.equal(Z[0].lo, 0);
    assert.equal(Z[Z.length - 1].hi, Infinity);
    assert.equal(C.zoneLabel(Z[Z.length - 1]), '7,000+');
  }
  assert.equal(C.zoneLabel(C.zoneList(500)[3]), '1,500–2,000');
});

test('U25 pack and unpack round-trip RGBA', () => {
  assert.deepEqual(C.unpack(C.pack(255, 79, 184, 0.55)), [255, 79, 184, 140]);
  assert.deepEqual(C.unpack(C.pack(0, 0, 0, 0)), [0, 0, 0, 0]);
});

test('U26 range highlight on a plain base map is the swatch colour at the chosen strength', () => {
  const lut = C.buildLUT(base({ base: 'topo', strength: 60 }), null);
  assert.deepEqual(C.unpack(lut[(1 << 8) | FLAT]), [255, 79, 184, 153]);
  assert.deepEqual(C.unpack(lut[(3 << 8) | FLAT]).slice(0, 3), [6, 9, 12]);
  assert.ok(C.unpack(lut[(2 << 8) | FLAT])[3] < C.unpack(lut[(1 << 8) | FLAT])[3], 'too-steep ground is fainter');
  assert.equal(lut[(0 << 8) | FLAT], 0);
});

test('U27 highlight off on a plain base map draws nothing', () => {
  const lut = C.buildLUT(base({ base: 'sat', hl: false }), null);
  for (let s = 0; s < 256; s++) assert.equal(lut[s], 0);
});

test('U28 relief base map shades slopes: sunlit white, shadowed black, flat clear', () => {
  const lut = C.buildLUT(base({ base: 'relief', hl: false }), null);
  const lit = C.unpack(lut[255]), dark = C.unpack(lut[0]), flat = C.unpack(lut[181]);
  assert.deepEqual(lit.slice(0, 3), [255, 255, 255]);
  assert.ok(lit[3] > 100);
  assert.deepEqual(dark.slice(0, 3), [0, 0, 0]);
  assert.ok(dark[3] > 150);
  assert.ok(flat[3] < 3);
});

test('U29 zones: switched-off zones are dimmed, and all-off shows nothing', () => {
  const some = C.buildLUT(base({ base: 'topo', mode: 'zones', zoneW: 1000, zonesOff: [2] }), null);
  assert.deepEqual(C.unpack(some[((1 + 2 * 2) << 8) | FLAT]).slice(0, 3), [6, 9, 12]);
  assert.deepEqual(C.unpack(some[((1 + 2 * 3) << 8) | FLAT]).slice(0, 3), C.rampAt(3500));
  const all = C.buildLUT(base({ base: 'topo', mode: 'zones', zoneW: 1000, zonesOff: [0, 1, 2, 3, 4, 5, 6, 7] }), null);
  assert.equal(all[((1 + 2 * 2) << 8) | FLAT], 0);
});

test('U30 lookup table is large enough for the finest zones and reused when it fits', () => {
  const S = base({ mode: 'zones', zoneW: 250 });
  const lut = C.buildLUT(S, null);
  assert.ok(lut.length >= (2 + 2 * 28 + 1) * 256);
  assert.equal(C.buildLUT(S, lut), lut);
});

test('U31 range classes: inside, outside and too steep, with inclusive edges', () => {
  const S = base({ lo: 1000, hi: 2000, slope: 15 });
  assert.equal(C.classify(1000, 0, S), 1);
  assert.equal(C.classify(2000, 0, S), 1);
  assert.equal(C.classify(999, 0, S), 3);
  assert.equal(C.classify(2001, 0, S), 3);
  assert.equal(C.classify(1500, 16, S), 2);
  assert.equal(C.classify(1500, 15, S), 1);
  assert.equal(C.classify(1500, 90, base({ lo: 1000, hi: 2000, slope: 0 })), 1);
});

test('U32 zone classes follow the band, clamp at both ends and add one when too steep', () => {
  const S = base({ mode: 'zones', zoneW: 500, slope: 10 });
  assert.equal(C.classify(1250, 0, S), 1 + 2 * 2);
  assert.equal(C.classify(1250, 11, S), 2 + 2 * 2);
  assert.equal(C.classify(-50, 0, S), 1);
  assert.equal(C.classify(14000, 0, S), 1 + 2 * 14);
});

test('U33 deep water and highlight-off pixels are class 0', () => {
  assert.equal(C.classify(-5000, 0, base({})), 0);
  assert.equal(C.classify(NaN, 0, base({})), 0);
  assert.equal(C.classify(1500, 0, base({ hl: false })), 0);
});

test('U34 overlay painter agrees with classify, and blanks missing tiles and off-world rows', () => {
  const N = 65536, elev = new Float32Array(N), slope = new Uint8Array(N), shade = new Uint8Array(N).fill(FLAT);
  for (let i = 0; i < N; i++) { elev[i] = (i % 256) * 4; slope[i] = (i >> 8) % 40; }   // 0-1020 m across, slope down
  const tile = { elev, slope, shade };
  const S = base({ base: 'topo', lo: 1000, hi: 2000, slope: 20 }), lut = C.buildLUT(S, null);
  const W = 512, H = 3;
  const colT = new Int32Array(W), colP = new Int32Array(W);
  for (let i = 0; i < W; i++) { colT[i] = i >> 8; colP[i] = i & 255; }
  const job = { W, H, nx: 2, colT, colP, rowT: Int32Array.from([0, -1, 0]), rowP: Int32Array.from([5, 0, 30]), tiles: [tile, null] };
  const out = C.renderOverlay(job, S, lut, new Uint32Array(W * H));
  for (const [j, r] of [[0, 5], [2, 30]]) {
    for (let i = 0; i < 256; i += 17) {
      const idx = r * 256 + i, k = C.classify(elev[idx] * C.FT, slope[idx], S);
      assert.equal(out[j * W + i], lut[(k << 8) | FLAT], `row ${j} col ${i}`);
    }
    for (let i = 256; i < 512; i += 31) assert.equal(out[j * W + i], 0, 'missing tile is clear');
  }
  for (let i = 0; i < W; i++) assert.equal(out[W + i], 0, 'off-world row is clear');
});
