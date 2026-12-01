// SPDX-License-Identifier: AGPL-3.0-or-later
// Property lines: parcel sources, query URLs, cleaning the answers, and scoring lots against the band.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../src/core.js');

const SRC = C.PARCEL_SOURCES.find((s) => s.id === 'tn');
const sq = (w, s, d) => [[[w, s], [w + d, s], [w + d, s + d], [w, s + d], [w, s]]];
const feat = (props, coords, type) => ({ type: 'Feature', properties: props, geometry: { type: type || 'Polygon', coordinates: coords } });
const range = (o) => Object.assign({}, C.DEF, { hl: true, mode: 'range', lo: 2000, hi: 3000, slope: 0 }, o || {});

test('U78 parcel settings default on, with the in-range-only filter off, and survive bad stored values', () => {
  assert.equal(C.sanitize(null).s.parcels, true);
  assert.equal(C.sanitize(null).s.pOnly, false);
  assert.equal(C.sanitize({ parcels: false }).s.parcels, false);
  assert.equal(C.sanitize({ parcels: 'no', pOnly: 'yes' }).s.parcels, true);
  assert.equal(C.sanitize({ pOnly: 'yes' }).s.pOnly, false);
});

test('U79 every source is https ArcGIS REST with a sane box inside Tennessee or Alabama', () => {
  assert.ok(C.PARCEL_SOURCES.length >= 3);
  const ids = new Set();
  for (const s of C.PARCEL_SOURCES) {
    assert.ok(!ids.has(s.id), 'unique id ' + s.id); ids.add(s.id);
    assert.match(s.url, /^https:\/\/[^/]+\/.+\/(FeatureServer|MapServer)\/\d+$/, s.id);
    const [w, so, e, n] = s.bbox;
    assert.ok(w < e && so < n && w > -91 && e < -81 && so > 34 && n < 37, s.id);
    assert.ok(['TN', 'AL'].includes(s.state), s.id);
    assert.ok(s.credit, s.id);
  }
});

test('U80 hosts list each source origin once', () => {
  assert.deepEqual([...C.PARCEL_HOSTS].sort(), [...new Set(C.PARCEL_SOURCES.map((s) => new URL(s.url).origin))].sort());
  for (const h of C.PARCEL_HOSTS) assert.match(h, /^https:\/\/[a-z0-9.-]+$/);
});

test('U81 build.py allows every parcel host in connect-src', () => {
  const py = fs.readFileSync(path.join(__dirname, '../../build.py'), 'utf8');
  const hosts = /CONNECT_HOSTS\s*=\s*\[([\s\S]*?)\]/.exec(py)[1].match(/https:\/\/[^"']+/g);
  for (const h of C.PARCEL_HOSTS) assert.ok(hosts.includes(h), h);
});

test('U82 sources are picked by the view box: Nashville gets the statewide and Davidson layers, Iowa gets none', () => {
  const nash = C.parcelSourcesFor([-86.79, 36.15, -86.76, 36.17]).map((s) => s.id);
  assert.deepEqual(nash.sort(), ['tn', 'tn-davidson']);
  assert.deepEqual(C.parcelSourcesFor([-91.8, 42.8, -91.4, 43.1]), []);
  assert.ok(C.parcelSourcesFor([-87.0, 34.8, -86.9, 34.9]).some((s) => s.id === 'al-limestone'));
  assert.ok(C.PARCEL_COVERAGE.includes('Tennessee'));
});

test('U83 cells cover the box at zoom 14 and each cell box contains its corner', () => {
  const box = [-83.5, 35.6, -83.45, 35.63];
  const cells = C.cellsFor(box, 14);
  assert.ok(cells.length >= 4 && cells.length <= 12, String(cells.length));
  for (const c of cells) {
    const [w, s, e, n] = C.cellBox(c);
    assert.ok(w < e && s < n);
    assert.ok(e - w < 0.03 && n - s < 0.03);
  }
  const u = { w: Math.min(...cells.map((c) => C.cellBox(c)[0])), e: Math.max(...cells.map((c) => C.cellBox(c)[2])) };
  assert.ok(u.w <= box[0] && u.e >= box[2]);
});

test('U84 query URL asks for GeoJSON in WGS84 for the box, with only the needed fields', () => {
  const u = new URL(C.parcelQueryUrl(SRC, [-83.5, 35.6, -83.49, 35.61]));
  assert.equal(u.origin + u.pathname, SRC.url + '/query');
  const p = u.searchParams;
  assert.equal(p.get('f'), 'geojson');
  assert.equal(p.get('inSR'), '4326');
  assert.equal(p.get('outSR'), '4326');
  assert.equal(p.get('geometryType'), 'esriGeometryEnvelope');
  assert.equal(p.get('geometry'), '-83.500000,35.600000,-83.490000,35.610000');
  assert.equal(p.get('resultRecordCount'), '2000');
  for (const f of ['OWNER', 'ADDRESS', 'DEEDAC', 'PARCELID']) assert.ok(p.get('outFields').split(',').includes(f), f);
  assert.equal(p.get('where'), '1=1');
  assert.equal(new URL(C.parcelQueryUrl({ url: SRC.url, fields: null }, [-83.9, 35.9, -83.8, 36])).searchParams.get('outFields'), '*');
});

test('U85 field names are guessed for county layers with their own schema', () => {
  const f = C.parcelFields({ OBJECTID: 1, OWNERNAME: 'A', PROP_ADDR: '1 MAIN ST', CALC_ACRES: 2, PARCEL_ID: 'X1', Shape_Area: 9 }, null);
  assert.deepEqual(f, { owner: 'OWNERNAME', addr: 'PROP_ADDR', acres: 'CALC_ACRES', pid: 'PARCEL_ID' });
  assert.equal(C.parcelFields({ a: 1 }, SRC.fields), SRC.fields);
});

test('U86 text is cleaned of control characters, squeezed and cut to length', () => {
  assert.equal(C.cleanText(' A\u0000\u0007  B\n\tC '), 'A B C');
  assert.equal(C.cleanText(null), '');
  assert.equal(C.cleanText('x'.repeat(100), 10), 'x'.repeat(9) + '…');
});

test('U87 Tennessee number-last addresses are put number-first; normal ones are left alone', () => {
  assert.equal(C.tidyAddress('DUNCAN LN 419'), '419 DUNCAN LN');
  assert.equal(C.tidyAddress('419 DUNCAN LN'), '419 DUNCAN LN');
  assert.equal(C.tidyAddress('HWY 70'), '70 HWY');
  assert.equal(C.tidyAddress(''), '');
});

test('U88 assessor links are kept only as https on the source host, with no credentials', () => {
  const h = 'assessment.cot.tn.gov';
  assert.equal(C.safeLink('https://assessment.cot.tn.gov/RE_Assessment/x?a=1', h), 'https://assessment.cot.tn.gov/RE_Assessment/x?a=1');
  for (const bad of ['http://assessment.cot.tn.gov/x', 'https://evil.example/x', 'https://assessment.cot.tn.gov.evil.example/x',
    'javascript:alert(1)', 'https://u:p@assessment.cot.tn.gov/x', 'not a url', 42]) assert.equal(C.safeLink(bad, h), '', String(bad));
  assert.equal(C.safeLink('https://assessment.cot.tn.gov/x', ''), '');
});

test('U89 acres are computed from the outline, minus holes', () => {
  // 0.001 deg square near 35.6N: about 100 m x 90 m, about 2.24 acres.
  const one = C.polysAcres([sq(-83.5, 35.6, 0.001)], 35.6);
  assert.ok(one > 2.0 && one < 2.5, String(one));
  const holed = C.polysAcres([[sq(-83.5, 35.6, 0.001)[0], sq(-83.4997, 35.6003, 0.0004)[0]]], 35.6);
  assert.ok(Math.abs(holed - one * 0.84) < 0.05, String(holed));
});

test('U90 point-in-lot handles holes and multipolygons', () => {
  const p = C.normParcel(feat({}, [[sq(-83.5, 35.6, 0.002)[0], sq(-83.4995, 35.6005, 0.001)[0]], sq(-83.49, 35.6, 0.001)], 'MultiPolygon'), SRC);
  assert.ok(C.inParcel(-83.4998, 35.6002, p));
  assert.ok(!C.inParcel(-83.499, 35.601, p), 'inside the hole');
  assert.ok(C.inParcel(-83.4895, 35.6005, p), 'second part');
  assert.ok(!C.inParcel(-83.495, 35.601, p), 'between parts');
});

test('U91 a Tennessee feature becomes a tidy lot record', () => {
  const p = C.normParcel(feat({ OWNER: 'SMITH JOHN', OWNER2: 'SMITH JANE', ADDRESS: 'DUNCAN LN 419', DEEDAC: 5.25, PARCELID: '078 012.00',
    COUNTY_NAME: 'Sevier', LINK_TPAD: 'https://assessment.cot.tn.gov/RE_Assessment/ParcelDetail.aspx?x=1' }, sq(-83.5, 35.6, 0.002)), SRC);
  assert.equal(p.key, 'tn:078 012.00');
  assert.equal(p.owner, 'SMITH JOHN & SMITH JANE');
  assert.equal(p.addr, '419 DUNCAN LN');
  assert.equal(p.acres, 5.25);
  assert.equal(p.county, 'Sevier');
  assert.equal(p.state, 'TN');
  assert.match(p.link, /^https:\/\/assessment\.cot\.tn\.gov\//);
  assert.deepEqual(p.bbox.map((v) => +v.toFixed(4)), [-83.5, 35.6, -83.498, 35.602]);
});

test('U92 bad acreage falls back to the computed area; Limestone adds the city to the address', () => {
  const al = C.PARCEL_SOURCES.find((s) => s.id === 'al-limestone');
  const p = C.normParcel(feat({ OwnerName: 'DOE', PropertyAddr1: '12 ELM ST', PropertyCity: 'ATHENS', CALC_ACRE: 0, ParcelNo: 'L1' }, sq(-87.0, 34.8, 0.001)), al);
  assert.equal(p.addr, '12 ELM ST, ATHENS');
  assert.ok(p.acres > 2 && p.acres < 3, String(p.acres));
  assert.equal(p.county, 'Limestone');
  assert.equal(p.link, '');
});

test('U93 features without usable polygons are dropped', () => {
  assert.equal(C.normParcel(feat({}, [-83.5, 35.6], 'Point'), SRC), null);
  assert.equal(C.normParcel({ properties: {} }, SRC), null);
  assert.equal(C.normParcel(feat({}, [[[-83.5, 35.6], [-83.4, 35.6]]]), SRC), null, 'too few points');
  assert.equal(C.normParcel(feat({}, [[[-83.5, 99], [-83.4, 35.6], [-83.4, 35.7], [-83.5, 99]]]), SRC), null, 'latitude out of range');
});

test('U94 answers are parsed, the transfer-limit flag is read in both places, and errors throw', () => {
  const one = feat({ PARCELID: 'A' }, sq(-83.5, 35.6, 0.001));
  assert.equal(C.parseParcels({ features: [one, { bad: 1 }] }, SRC).list.length, 1);
  assert.equal(C.parseParcels({ features: [], exceededTransferLimit: true }, SRC).more, true);
  assert.equal(C.parseParcels({ features: [], properties: { exceededTransferLimit: true } }, SRC).more, true);
  assert.equal(C.parseParcels({ features: [] }, SRC).more, false);
  assert.throws(() => C.parseParcels({ error: { code: 400, message: 'bad' } }, SRC), /parcel service/);
  assert.throws(() => C.parseParcels(null, SRC));
});

test('U95 sample points fall inside the lot, up to the cap, and slivers still get points', () => {
  const p = C.normParcel(feat({}, sq(-83.5, 35.6, 0.002)), SRC);
  const pts = C.parcelSamples(p, 120);
  assert.ok(pts.length >= 80 && pts.length <= 140, String(pts.length));
  for (const [x, y] of pts) assert.ok(C.inParcel(x, y, p));
  const sliver = C.normParcel(feat({}, [[[-83.5, 35.6], [-83.4, 35.6], [-83.4, 35.6000001], [-83.5, 35.6000001], [-83.5, 35.6]]]), SRC);
  assert.ok(C.parcelSamples(sliver, 120).length > 0);
});

test('U96 band share counts samples inside the range and skips no-data points', () => {
  const S = range();
  const b = C.parcelBand([1500, 2500, 2600, 3500, -9999], [0, 0, 0, 0, 0], S);
  assert.equal(b.n, 4);
  assert.equal(b.share, 0.5);
  assert.equal(b.lo, 1500);
  assert.equal(b.hi, 3500);
  assert.equal(C.parcelBand([], [], S), null);
  assert.equal(C.parcelBand([-9999], [0], S), null);
});

test('U97 the slope limit takes steep ground out of the share', () => {
  const b = C.parcelBand([2500, 2500, 2500, 2500], [5, 5, 40, 40], range({ slope: 25 }));
  assert.equal(b.share, 0.5);
});

test('U98 zones mode counts only the zones still switched on', () => {
  const S = range({ mode: 'zones', zoneW: 1000, zonesOff: [] });
  assert.equal(C.parcelBand([500, 1500, 2500, 3500], [0, 0, 0, 0], S).share, 1);
  const off = range({ mode: 'zones', zoneW: 1000, zonesOff: [1, 2] });
  assert.equal(C.parcelBand([500, 1500, 2500, 3500], [0, 0, 0, 0], off).share, 0.5);
});

test('U99 tiers: half or more is in, some is part, none is out, highlight off is plain', () => {
  assert.equal(C.parcelTier({ share: 0.5 }), 'in');
  assert.equal(C.parcelTier({ share: 1 }), 'in');
  assert.equal(C.parcelTier({ share: 0.2 }), 'part');
  assert.equal(C.parcelTier({ share: 0 }), 'out');
  assert.equal(C.parcelTier(C.parcelBand([2500], [0], range({ hl: false }))), 'plain');
  assert.equal(C.parcelTier(null), 'plain');
});

test('U100 lot facts read as acres, a height span, the share and the county', () => {
  const S = range();
  const p = { acres: 5.25, county: 'Sevier', state: 'TN' };
  assert.deepEqual(C.parcelFacts(p, { share: 0.75, lo: 2100, hi: 2460 }, S), ['5.3 acres', '2,100–2,460 ft', '75% in your range', 'Sevier County, TN']);
  assert.deepEqual(C.parcelFacts({ acres: 0.4, county: 'Limestone County', state: 'AL' }, { share: null, lo: 600, hi: 610 }, S),
    ['0.40 acres', 'About 600 ft', 'Limestone County, AL']);
  assert.equal(C.parcelFacts({ acres: 42.4 }, null, S)[0], '42 acres');
});

test('U101 the per-lot Zillow link frames that lot closely and keeps the filters', () => {
  const p = { bbox: [-83.5, 35.6, -83.498, 35.602] };
  const u = new URL(C.parcelZillowUrl(p, Object.assign({}, C.PDEF, { type: 'land' })));
  assert.equal(u.hostname, 'www.zillow.com');
  const st = JSON.parse(u.searchParams.get('searchQueryState'));
  const b = st.mapBounds;
  assert.ok(b.west < -83.5 && b.east > -83.498 && b.south < 35.6 && b.north > 35.602);
  assert.ok(b.east - b.west < 0.01 && b.north - b.south < 0.01);
  assert.equal(st.mapZoom, 17);
});

test('U162 Davidson reads Metro Nashville parcels with fixed fields and leaves stacked condo floors out', () => {
  const d = C.PARCEL_SOURCES.find((s) => s.id === 'tn-davidson');
  assert.equal(new URL(d.url).origin, 'https://services2.arcgis.com');
  assert.ok(!C.PARCEL_SOURCES.some((s) => /geoviewer\.cot\.tn\.gov/.test(s.url)), 'the Comptroller county service is gone');
  const p = new URL(C.parcelQueryUrl(d, [-86.79, 36.15, -86.78, 36.16])).searchParams;
  assert.equal(p.get('where'), "FEATURETYPE NOT IN ('Multistory Cond','Multistory Comm')");
  assert.equal(p.get('resultRecordCount'), '1000');
  assert.deepEqual(p.get('outFields').split(',').sort(), ['Acres', 'Owner', 'PropAddr', 'PropCity', 'STANPAR']);
  const lot = C.parseParcels({ type: 'FeatureCollection', properties: { exceededTransferLimit: true }, features: [feat(
    { Owner: 'DOE, JANE', PropAddr: '515 CHURCH ST', PropCity: 'NASHVILLE', Acres: 0.25, STANPAR: '093061M00700CO' },
    sq(-86.7802, 36.1627, 0.0005))] }, d);
  assert.equal(lot.more, true);
  const q = lot.list[0];
  assert.equal(q.key, 'tn-davidson:093061M00700CO');
  assert.equal(q.owner, 'DOE, JANE');
  assert.equal(q.addr, '515 CHURCH ST, NASHVILLE');
  assert.equal(q.acres, 0.25);
  assert.equal(q.county, 'Davidson');
  assert.equal(q.link, '');
});

test('U163 the eight uncovered counties are named where the view sits, and covered places are not', () => {
  assert.equal(C.PARCEL_GAPS.length, 8);
  assert.ok(Object.isFrozen(C.PARCEL_GAPS) && Object.isFrozen(C.PARCEL_GAPS[0]));
  assert.equal(C.parcelGapAt(-83.92, 35.96), 'Knox');
  assert.equal(C.parcelGapAt(-85.31, 35.05), 'Hamilton');
  assert.equal(C.parcelGapAt(-90.05, 35.15), 'Shelby');
  assert.equal(C.parcelGapAt(-86.78, 36.16), '', 'Nashville has its own layer');
  assert.equal(C.parcelGapAt(-86.70, 36.00), '', 'south Davidson overlaps the Williamson box but is covered');
  assert.equal(C.parcelGapAt(-83.56, 35.87), '', 'Sevierville comes from the statewide layer');
  assert.equal(C.parcelGapAt(-91.6, 42.95), '');
  assert.equal(C.parcelGapAt(-83.92, 35.96, [], []), '', 'an empty gap list names nothing');
});
