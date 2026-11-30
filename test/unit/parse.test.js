// SPDX-License-Identifier: AGPL-3.0-or-later
// Coordinates, typed elevations, shared links, readout text and place search.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/core.js');

const base = (o) => Object.assign({}, C.sanitize(null).s, o);

test('U45 decimal coordinates with comma, space, semicolon or plus signs', () => {
  for (const t of ['35.6, -83.3', '35.6 -83.3', '35.6,-83.3', '  35.6 ; -83.3 ', '+35.6, -83.3']) {
    assert.deepEqual(C.parseLL(t), { lat: 35.6, lng: -83.3 }, t);
  }
  assert.deepEqual(C.parseLL('-33.86 151.2'), { lat: -33.86, lng: 151.2 });
});

test('U46 hemisphere letters before or after, any case, in either order', () => {
  for (const t of ['35.6N 83.3W', '35.6 N, 83.3 W', 'N35.6 W83.3', 'n 35.6, w 83.3', '83.3W 35.6N']) {
    assert.deepEqual(C.parseLL(t), { lat: 35.6, lng: -83.3 }, t);
  }
});

test('U47 degrees-minutes-seconds with ASCII or typographic marks', () => {
  assert.deepEqual(C.parseLL('35°36\'12"N 83°18\'36"W'), { lat: 35.6033333, lng: -83.31 });
  assert.deepEqual(C.parseLL('35°36′N 83°18′W'), { lat: 35.6, lng: -83.3 });
  assert.deepEqual(C.parseLL('35º 36\' 00" N, 83º 18\' 00" W'), { lat: 35.6, lng: -83.3 });
});

test('U48 things that are not coordinates are left for place search', () => {
  for (const t of ['', '   ', 'Ellijay GA', 'Asheville 28801', 'Weaverville', '1 2 3', '95, 10', '35, 200',
    '35°61\'N 83°W', '-35S 20E', '35N 40N', '83W 20E', '35.6.1, 2']) {
    assert.equal(C.parseLL(t), null, t);
  }
  assert.equal(C.parseLL(null), null);
});

test('U49 typed elevations accept commas, units, decimals and "k" (decimals used to multiply by 10)', () => {
  const cases = { '1800': 1800, '1,800': 1800, ' 1 800 ': 1800, '1800 ft': 1800, '1800ft': 1800, "1800'": 1800,
    '1800.5': 1801, '2.5k': 2500, '3K': 3000, '900m': 2953, '1,000 metres': 3281, '.5k': 500, '0': 0 };
  for (const [t, v] of Object.entries(cases)) assert.equal(C.parseFt(t), v, t);
});

test('U50 typed elevations reject negatives and junk (a minus sign used to be dropped silently)', () => {
  for (const t of ['-500', 'abc', '', '12abc', '1.2.3', 'k', 'ft', null, undefined]) assert.equal(C.parseFt(t), null, String(t));
});

test('U51 shared links: zoom/lat/lon, with an optional range', () => {
  assert.deepEqual(C.parseHash('#14/35.61234/-83.51234'), { z: 14, lat: 35.61234, lng: -83.51234 });
  assert.deepEqual(C.parseHash('#12/35.6/-83.3/1800-3000'), { z: 12, lat: 35.6, lng: -83.3, lo: 1800, hi: 3000 });
  assert.deepEqual(C.parseHash('#99/35.6/-83.3').z, 17);
  assert.deepEqual(C.parseHash('#1/35.6/-83.3').z, 4);
});

test('U52 shared links outside the globe, or with a bad range, are ignored', () => {
  assert.equal(C.parseHash('#14/95/-83.3'), null);
  assert.equal(C.parseHash('#14/35/-183'), null);
  assert.equal(C.parseHash('#14/35/abc'), null);
  assert.equal(C.parseHash(''), null);
  assert.equal(C.parseHash('#about'), null);
  const bad = C.parseHash('#14/35.6/-83.3/3000-1000');
  assert.equal(bad.lo, undefined, 'reversed range dropped, spot kept');
  assert.equal(C.parseHash('#14/35.6/-83.3/0-99999').lo, undefined);
});

test('U53 share links round-trip and keep the /vibecoded/AltitudeEstate/ path', () => {
  const href = 'https://portertech.llc/vibecoded/AltitudeEstate/#10/1/2';
  const url = C.shareUrl(href, 15, 35.123456, -83.987654, { lo: 1200, hi: 2400 });
  assert.equal(url, 'https://portertech.llc/vibecoded/AltitudeEstate/#15/35.12346/-83.98765/1200-2400');
  assert.deepEqual(C.parseHash(url.slice(url.indexOf('#'))), { z: 15, lat: 35.12346, lng: -83.98765, lo: 1200, hi: 2400 });
  assert.equal(C.formatHash(14, 0, 0), '#14/0.00000/0.00000');
});

test('U54 Google Maps hand-off uses six decimals', () => {
  assert.equal(C.gmapsUrl(35.6, -83.3), 'https://www.google.com/maps/search/?api=1&query=35.600000,-83.300000');
});

test('U55 readout text: flat ground, slope with facing, and where it sits against the range', () => {
  const S = base({ lo: 1800, hi: 3000, slope: 15 });
  assert.deepEqual(C.infoFacts({ ft: 2000, slope: 1, deg: 0.5, aspect: 90 }, S), ['Flat ground', 'In your range']);
  assert.deepEqual(C.infoFacts({ ft: 1500, slope: 8.4, deg: 4.8, aspect: 180 }, S), ['Slope 8% (5°)', 'Faces S', '300 ft below your range']);
  assert.deepEqual(C.infoFacts({ ft: 3400, slope: 3, deg: 1.7, aspect: 45 }, S).slice(-1), ['400 ft above your range']);
  assert.deepEqual(C.infoFacts({ ft: 2500, slope: 22, deg: 12, aspect: 270 }, S).slice(-1), ['Right height, steeper than your limit']);
});

test('U56 readout text in zones mode, including the top zone and below sea level', () => {
  const S = base({ mode: 'zones', zoneW: 500 });
  assert.deepEqual(C.infoFacts({ ft: 1260, slope: 0 }, S).slice(-1), ['1,000–1,500 ft zone']);
  assert.deepEqual(C.infoFacts({ ft: 9100, slope: 0 }, S).slice(-1), ['7,000+ ft zone']);
  assert.deepEqual(C.infoFacts({ ft: -200, slope: 0 }, S).slice(-1), ['0–500 ft zone']);
});

test('U57 sheet summary for range, open-ended range, zones, highlight off and slope', () => {
  assert.equal(C.summary(base({})).text, '1,800–3,000 ft');
  assert.equal(C.summary(base({ lo: 4000, hi: C.HI_MAX })).text, '4,000+ ft');
  assert.equal(C.summary(base({ mode: 'zones', zonesOff: [1, 2] })).text, '500-ft zones · 13 of 15 on');
  assert.equal(C.summary(base({ hl: false, slope: 10 })).text, 'Highlight off');
  assert.equal(C.summary(base({ slope: 10 })).text, '1,800–3,000 ft · ≤ 10% slope');
  assert.match(C.summary(base({ mode: 'zones' })).swatch, /^linear-gradient/);
});

test('U58 place-search URL is US-only, encoded, and biased to the view', () => {
  const u = new URL(C.nominatimUrl('  Ellijay, GA & more ', [-84.61234, 35.71, -84.4, 35.6]));
  assert.equal(u.origin, 'https://nominatim.openstreetmap.org');
  assert.equal(u.searchParams.get('q'), 'Ellijay, GA & more');
  assert.equal(u.searchParams.get('countrycodes'), 'us');
  assert.equal(u.searchParams.get('viewbox'), '-84.612,35.710,-84.400,35.600');
  assert.equal(u.searchParams.get('format'), 'jsonv2');
});

test('U59 place-search results drop rows without a name or position and bad bounding boxes', () => {
  const list = C.parseNominatim([
    { display_name: 'Ellijay, GA', lat: '34.69', lon: '-84.48', boundingbox: ['34.6', '34.7', '-84.5', '-84.4'] },
    { display_name: 'Nowhere', lat: 'x', lon: '1' },
    { lat: '1', lon: '1' },
    { display_name: 'Bad box', lat: '35', lon: '-83', boundingbox: ['a', 'b'] },
    null
  ]);
  assert.equal(list.length, 2);
  assert.deepEqual(list[0].bb, [34.6, 34.7, -84.5, -84.4]);
  assert.equal(list[1].bb, null);
  assert.deepEqual(C.parseNominatim({ error: 'x' }), []);
});
