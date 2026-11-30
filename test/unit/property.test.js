// SPDX-License-Identifier: AGPL-3.0-or-later
// Homes and land for sale: filter cleaning, labels, and the Zillow / Realtor.com search links.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../src/core.js');

const BOX = { west: -91.8, east: -91.4, south: 42.8, north: 43.1 };
const zstate = (url) => JSON.parse(new URL(url).searchParams.get('searchQueryState'));

test('U65 missing or broken stored filters fall back to "anything"', () => {
  for (const raw of [null, undefined, 'x', 5, [], { type: 'castle', pmin: -1, beds: 'many', acres: 3 }]) {
    assert.deepEqual(C.sanitizeProp(raw), C.PDEF, String(raw));
  }
});

test('U66 only listed price, room and acre steps are kept', () => {
  const f = C.sanitizeProp({ type: 'house', pmin: 150000, pmax: 500000, beds: 3, baths: 2, acres: 5 });
  assert.deepEqual(f, { type: 'house', pmin: 150000, pmax: 500000, beds: 3, baths: 2, acres: 5 });
  assert.equal(C.sanitizeProp({ pmin: 123456 }).pmin, 0);
  assert.equal(C.sanitizeProp({ beds: 9 }).beds, 0);
  assert.equal(C.sanitizeProp({ acres: 7 }).acres, 0);
});

test('U67 a max price at or below the min is dropped', () => {
  assert.equal(C.sanitizeProp({ pmin: 300000, pmax: 200000 }).pmax, 0);
  assert.equal(C.sanitizeProp({ pmin: 300000, pmax: 300000 }).pmax, 0);
  assert.equal(C.sanitizeProp({ pmin: 200000, pmax: 300000 }).pmax, 300000);
});

test('U68 land searches ignore beds and baths', () => {
  const f = C.sanitizeProp({ type: 'land', beds: 3, baths: 2, acres: 10 });
  assert.equal(f.beds, 0);
  assert.equal(f.baths, 0);
  assert.equal(f.acres, 10);
});

test('U69 short labels for the filters and prices', () => {
  assert.equal(C.money(150000), '$150k');
  assert.equal(C.money(1000000), '$1M');
  assert.equal(C.money(1500000), '$1.5M');
  assert.equal(C.propLabel(null), 'Homes and land');
  assert.equal(C.propLabel({ type: 'land', pmax: 300000, acres: 10 }), 'Land · up to $300k · 10+ ac');
  assert.equal(C.propLabel({ type: 'house', pmin: 200000, pmax: 400000, beds: 3, baths: 2 }), 'Houses · $200k–$400k · 3+ bd · 2+ ba');
  assert.equal(C.propLabel({ pmin: 500000 }), 'Homes and land · $500k+');
});

test('U70 Zillow link carries the map box and zoom, and no filters when none are set', () => {
  const url = C.zillowUrl(BOX, 11.4, null);
  assert.ok(url.startsWith('https://www.zillow.com/homes/for_sale/?searchQueryState='));
  const st = zstate(url);
  assert.deepEqual(st.mapBounds, BOX);
  assert.equal(st.mapZoom, 11);
  assert.deepEqual(st.filterState, {});
  assert.equal(st.isMapVisible, true);
});

test('U71 Zillow price, beds, baths and lot filters (lot in square feet)', () => {
  const fs = zstate(C.zillowUrl(BOX, 12, { type: 'house', pmin: 100000, pmax: 400000, beds: 3, baths: 2, acres: 5 })).filterState;
  assert.deepEqual(fs.price, { min: 100000, max: 400000 });
  assert.deepEqual(fs.beds, { min: 3 });
  assert.deepEqual(fs.baths, { min: 2 });
  assert.deepEqual(fs.lot, { min: 5 * 43560 });
  for (const k of ['tow', 'mf', 'con', 'land', 'apa', 'manu']) assert.deepEqual(fs[k], { value: false }, k);
  assert.equal(fs.sf, undefined);
});

test('U72 Zillow land search turns off every home type but land', () => {
  const fs = zstate(C.zillowUrl(BOX, 12, { type: 'land', pmin: 50000 })).filterState;
  assert.deepEqual(fs.price, { min: 50000 });
  for (const k of ['sf', 'tow', 'mf', 'con', 'apa', 'manu']) assert.deepEqual(fs[k], { value: false }, k);
  assert.equal(fs.land, undefined);
  assert.equal(fs.beds, undefined);
});

test('U73 Zillow box is rounded and the zoom is clamped', () => {
  const st = zstate(C.zillowUrl({ west: -91.123456789, east: -91, south: 42, north: 43 }, 40, null));
  assert.equal(st.mapBounds.west, -91.123457);
  assert.equal(st.mapZoom, 18);
  assert.equal(zstate(C.zillowUrl(BOX, 'x', null)).mapZoom, 11);
});

test('U74 reverse lookup reads a US ZIP, town and state', () => {
  const p = C.parseReverse({ address: { country_code: 'us', 'ISO3166-2-lvl4': 'US-IA', town: 'Elgin', postcode: '52141-1234' } });
  assert.deepEqual(p, { zip: '52141', city: 'Elgin', st: 'IA', label: 'Elgin, IA 52141' });
  const q = C.parseReverse({ address: { country_code: 'us', 'ISO3166-2-lvl4': 'US-NC', county: 'Swain County' } });
  assert.deepEqual(q, { zip: '', city: 'Swain County', st: 'NC', label: 'Swain County, NC' });
});

test('U75 reverse lookup gives nothing outside the US or for junk', () => {
  for (const j of [null, {}, { address: null }, { address: { country_code: 'ca', city: 'Toronto', postcode: 'M5V' } },
    { address: { country_code: 'us' } }, { address: { country_code: 'us', city: 'Nowhere' } }]) {
    assert.equal(C.parseReverse(j), null, JSON.stringify(j));
  }
});

test('U76 Realtor.com link uses the ZIP, else City_ST, and is safe to put in a path', () => {
  assert.equal(C.realtorUrl({ zip: '52141', city: 'Elgin', st: 'IA' }), 'https://www.realtor.com/realestateandhomes-search/52141');
  assert.equal(C.realtorUrl({ zip: '', city: 'West Union', st: 'IA' }), 'https://www.realtor.com/realestateandhomes-search/West-Union_IA');
  assert.equal(C.realtorUrl({ zip: '', city: 'Coeur d\'Alene', st: 'ID' }), 'https://www.realtor.com/realestateandhomes-search/Coeur-d\'Alene_ID');
  assert.equal(C.realtorUrl({ zip: '', city: 'a/../b?x=1', st: 'IA' }), 'https://www.realtor.com/realestateandhomes-search/a..bx1_IA');
  assert.equal(C.realtorUrl(null), null);
});

test('U77 reverse lookup URL asks OpenStreetMap for an address at the map centre', () => {
  const u = new URL(C.reverseUrl(42.9512345, -91.6312345));
  assert.equal(u.origin + u.pathname, 'https://nominatim.openstreetmap.org/reverse');
  assert.equal(u.searchParams.get('lat'), '42.95123');
  assert.equal(u.searchParams.get('lon'), '-91.63123');
  assert.equal(u.searchParams.get('addressdetails'), '1');
});
