// SPDX-License-Identifier: AGPL-3.0-or-later
// Settings, range edits and presets. Run: node --test test/unit
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/core.js');

test('U01 no stored settings gives defaults and marks first run', () => {
  const { s, firstRun } = C.sanitize(null);
  assert.equal(firstRun, true);
  assert.equal(s.mode, 'range');
  assert.equal(s.lo, 1800);
  assert.equal(s.hi, 3000);
  assert.deepEqual(s.zonesOff, []);
  assert.equal(s.view, null);
});

test('U02 non-object storage (array, number, string) is treated as first run', () => {
  for (const raw of [[], 42, 'x', true]) {
    const { s, firstRun } = C.sanitize(raw);
    assert.equal(firstRun, true, JSON.stringify(raw));
    assert.equal(s.color, 'magenta');
  }
});

test('U03 valid stored settings are kept as they were', () => {
  const raw = { mode: 'zones', lo: 1200, hi: 2400, color: 'gold', zoneW: 250, zonesOff: [2, 5], slope: 15,
    strength: 70, base: 'topo', labels: false, hl: false, parcels: false, pOnly: true, ov: ['states', 'water'], view: { c: [36.1, -81.7], z: 12 } };
  const { s, firstRun } = C.sanitize(raw);
  assert.equal(firstRun, false);
  assert.deepEqual(s, raw);
});

test('U04 colour names that are not swatches fall back, including prototype keys', () => {
  for (const color of ['red', 'constructor', '__proto__', 'toString', 7, null]) {
    assert.equal(C.sanitize({ color }).s.color, 'magenta', String(color));
  }
});

test('U05 zone width must be 250, 500 or 1000', () => {
  assert.equal(C.sanitize({ zoneW: 300 }).s.zoneW, 500);
  assert.equal(C.sanitize({ zoneW: '250' }).s.zoneW, 500);
  assert.equal(C.sanitize({ zoneW: 1000 }).s.zoneW, 1000);
});

test('U06 switched-off zones are de-duplicated whole zone numbers in range', () => {
  const { s } = C.sanitize({ zoneW: 1000, zonesOff: [1, 1, '2', -1, 3.5, 99, 7] });
  assert.deepEqual(s.zonesOff, [1, 7]);
  assert.deepEqual(C.sanitize({ zonesOff: 'all' }).s.zonesOff, []);
});

test('U07 unknown mode and base map fall back to defaults', () => {
  const { s } = C.sanitize({ mode: 'heatmap', base: 'osm' });
  assert.equal(s.mode, 'range');
  assert.equal(s.base, 'relief');
});

test('U08 stored range is clamped and kept at least 50 ft wide', () => {
  assert.deepEqual([C.sanitize({ lo: 5000, hi: 100 }).s.lo, C.sanitize({ lo: 5000, hi: 100 }).s.hi], [5000, 5050]);
  assert.equal(C.sanitize({ lo: -300 }).s.lo, 0);
  assert.equal(C.sanitize({ lo: 1e9 }).s.lo, C.LO_MAX);
  assert.equal(C.sanitize({ hi: 1e9 }).s.hi, C.HI_MAX);
});

test('U09 non-numeric range values fall back to defaults instead of zero', () => {
  const { s } = C.sanitize({ lo: null, hi: 'abc' });
  assert.equal(s.lo, 1800);
  assert.equal(s.hi, 3000);
});

test('U10 slope limit must be one of the offered chips', () => {
  assert.equal(C.sanitize({ slope: 12 }).s.slope, 0);
  assert.equal(C.sanitize({ slope: 10 }).s.slope, 10);
});

test('U11 strength is clamped to 20-90 percent', () => {
  assert.equal(C.sanitize({ strength: 5 }).s.strength, 20);
  assert.equal(C.sanitize({ strength: 500 }).s.strength, 90);
  assert.equal(C.sanitize({ strength: 'x' }).s.strength, 55);
});

test('U12 highlight and labels are on unless stored as exactly false', () => {
  assert.equal(C.sanitize({ hl: 0, labels: 'no' }).s.hl, true);
  assert.equal(C.sanitize({ hl: false }).s.hl, false);
  assert.equal(C.sanitize({ labels: false }).s.labels, false);
});

test('U13 saved map view is validated and its zoom clamped', () => {
  assert.equal(C.sanitize({ view: { c: [95, 10], z: 9 } }).s.view, null);
  assert.equal(C.sanitize({ view: { c: ['a', 10] } }).s.view, null);
  assert.equal(C.sanitize({ view: 'here' }).s.view, null);
  assert.deepEqual(C.sanitize({ view: { c: [35, -83], z: 30 } }).s.view, { c: [35, -83], z: 17 });
});

test('U14 num() treats null, empty and booleans as missing', () => {
  assert.equal(C.num(null, 0, 10, 5), 5);
  assert.equal(C.num('', 0, 10, 5), 5);
  assert.equal(C.num(true, 0, 10, 5), 5);
  assert.equal(C.num(Infinity, 0, 10, 5), 5);
  assert.equal(C.num('7', 0, 10, 5), 7);
  assert.equal(C.num(-3, 0, 10, 5), 0);
});

test('U15 low slider cannot pass the high end', () => {
  const S = { lo: 1000, hi: 2000 };
  C.sliderLo(S, 2500);
  assert.deepEqual(S, { lo: 1950, hi: 2000 });
});

test('U16 high slider cannot go below the low end', () => {
  const S = { lo: 1000, hi: 2000 };
  C.sliderHi(S, 500);
  assert.deepEqual(S, { lo: 1000, hi: 1050 });
});

test('U17 typing a low value above the high end pushes the high end up', () => {
  const S = { lo: 1000, hi: 2000 };
  C.typedLo(S, 4000);
  assert.deepEqual(S, { lo: 4000, hi: 4050 });
  C.typedLo(S, 99999);
  assert.equal(S.lo, C.LO_MAX);
  assert.ok(S.hi > S.lo);
});

test('U18 typing a high value below the low end pulls the low end down, never below zero', () => {
  const S = { lo: 3000, hi: 4000 };
  C.typedHi(S, 1000);
  assert.deepEqual(S, { lo: 950, hi: 1000 });
  C.typedHi(S, 10);
  assert.deepEqual(S, { lo: 0, hi: 50 });
});

test('U19 "Highlight ±250 ft" brackets the reading, snapped to 50 ft', () => {
  assert.deepEqual(C.matchRange(2312), { lo: 2050, hi: 2550 });
  assert.deepEqual(C.matchRange(130), { lo: 0, hi: 400 });
});

test('U20 "Highlight ±250 ft" below sea level still gives a valid range (was hi < lo)', () => {
  const r = C.matchRange(-282);   // Death Valley
  assert.equal(r.lo, 0);
  assert.ok(r.hi - r.lo >= C.GAP, JSON.stringify(r));
});

test('U21 "Highlight ±250 ft" near Everest stays inside the allowed range', () => {
  const r = C.matchRange(29032);
  assert.ok(r.hi <= C.HI_MAX && r.lo < r.hi && r.lo <= C.LO_MAX, JSON.stringify(r));
});

test('U22 presets are contiguous and "4k+" has no 7,000 ft ceiling (was capped at 7,000)', () => {
  for (let i = 1; i < C.PRESETS.length; i++) assert.equal(C.PRESETS[i][0], C.PRESETS[i - 1][1]);
  const top = C.PRESETS[C.PRESETS.length - 1];
  assert.equal(top[2], '4k+');
  assert.equal(top[1], C.HI_MAX);
  assert.equal(C.classify(9500, 0, { hl: true, mode: 'range', lo: top[0], hi: top[1], slope: 0 }), 1);
});
