// SPDX-License-Identifier: AGPL-3.0-or-later
// Listings in the RESO Data Dictionary's shape: cleaning, the RESO Web API (OData) and RentCast adapters,
// paging, and the GeoJSON file the page will load. Fixtures are in test/fixtures/reso; nothing here
// touches the network.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../../src/reso.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'reso');
const json = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));
const xml = (f) => fs.readFileSync(path.join(FIX, f), 'utf8');
const BASE = 'http://localhost:8080';
const SEVIER = [-83.7, 35.8, -83.4, 36.0];           // west, south, east, north
const qs = (url) => Object.fromEntries(new URL(url).searchParams);

// A fetch that answers from a table of URL tests and records what it was asked.
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, headers) => {
    calls.push({ url, headers });
    for (const [match, body] of routes) if (match(url)) return typeof body === 'function' ? body(url) : body;
    throw new Error('unexpected request ' + url);
  };
  fn.calls = calls;
  return fn;
}

test('U102 the model is RESO Data Dictionary field names, and $select leaves out our own source tag', () => {
  for (const k of ['ListingKey', 'StandardStatus', 'PropertyType', 'ListPrice', 'Latitude', 'Longitude', 'LotSizeAcres',
    'ModificationTimestamp', 'InternetEntireListingDisplayYN', 'InternetAddressDisplayYN']) assert.ok(k in R.FIELDS, k);
  assert.ok(!R.SELECT.includes('SourceSystemName'));
  assert.equal(R.SELECT.length, Object.keys(R.FIELDS).length - 1);
  assert.ok(R.STATUS.includes('Active Under Contract') && R.PROPERTY_TYPES.includes('Land'));
});

test('U103 lookup values in enum-type form come back as the standard names', () => {
  assert.equal(R.toDisplay('ActiveUnderContract'), 'Active Under Contract');
  assert.equal(R.toDisplay("org.reso.metadata.enums.StandardStatus'ComingSoon'"), 'Coming Soon');
  assert.equal(R.toDisplay('singlefamilyresidence'), 'Single Family Residence');
  assert.equal(R.toDisplay('Active'), 'Active');
  assert.equal(R.toDisplay('Lighthouse'), 'Lighthouse');     // unknown local values pass through
  assert.equal(R.toDisplay(''), null);
  assert.equal(R.toDisplay(7), null);
});

test('U104 a clean record keeps its fields, with prices and coordinates read from text', () => {
  const [a, b] = json('odata-page1.json').value;
  const x = R.normalize(a, 'Test MLS');
  assert.equal(x.ListingKey, 'TN-1001');
  assert.equal(x.StateOrProvince, 'TN');
  assert.equal(x.LotSizeAcres, 12.4);
  assert.equal(x.ModificationTimestamp, '2026-11-20T14:05:00.000Z');
  assert.equal(x.SourceSystemName, 'Test MLS');
  const y = R.normalize(b, 'Test MLS');
  assert.equal(y.ListPrice, 425000);
  assert.equal(y.Latitude, 35.902);
  assert.equal(y.Longitude, -83.601);
  for (const k of Object.keys(R.FIELDS)) assert.ok(k in y, k);
});

test('U105 IDX: a listing the broker kept off the internet is dropped entirely', () => {
  const c = json('odata-page1.json').value[2];
  assert.equal(c.InternetEntireListingDisplayYN, false);
  assert.equal(R.normalize(c, 'x'), null);
  assert.equal(R.normalize(Object.assign({}, c, { InternetEntireListingDisplayYN: 'N' }), 'x'), null);
  assert.ok(R.normalize(Object.assign({}, c, { InternetEntireListingDisplayYN: 'Y' }), 'x'));
});

test('U106 IDX: when the address may not be shown it is blanked, and never rebuilt from street parts', () => {
  const b = json('odata-page1.json').value[1];
  const y = R.normalize(Object.assign({}, b, { StreetNumber: '12', StreetName: 'Hidden Hollow' }), 'x');
  assert.equal(y.InternetAddressDisplayYN, false);
  assert.equal(y.UnparsedAddress, null);
  assert.equal(y.City, 'Sevierville');       // the area is still fine to show
});

test('U107 records without a key or a usable location are dropped', () => {
  assert.equal(R.normalize({ Latitude: 35, Longitude: -85 }), null);
  assert.equal(R.normalize({ ListingKey: 'a' }), null);
  assert.equal(R.normalize({ ListingKey: 'a', Latitude: 0, Longitude: 0 }), null);
  assert.equal(R.normalize({ ListingKey: 'a', Latitude: 95, Longitude: -85 }), null);
  assert.equal(R.normalize({ ListingKey: 'a', Latitude: 'n/a', Longitude: -85 }), null);
  assert.equal(R.normalize(null), null);
  assert.equal(R.normalize('TN-1'), null);
});

test('U108 lot size falls back to square feet, then to LotSizeArea with its units', () => {
  const base = { ListingKey: 'a', Latitude: 35, Longitude: -85 };
  assert.equal(R.normalize(Object.assign({ LotSizeSquareFeet: 87120 }, base)).LotSizeAcres, 2);
  assert.equal(R.normalize(Object.assign({ LotSizeArea: 40, LotSizeUnits: 'Acres' }, base)).LotSizeAcres, 40);
  assert.equal(R.normalize(Object.assign({ LotSizeArea: 21780, LotSizeUnits: 'Square Feet' }, base)).LotSizeAcres, 0.5);
  assert.equal(R.normalize(Object.assign({ LotSizeArea: 3, LotSizeUnits: 'Hectares' }, base)).LotSizeAcres, null);
  assert.equal(R.normalize(Object.assign({ LotSizeAcres: 5, LotSizeSquareFeet: 87120 }, base)).LotSizeAcres, 5);
});

test('U109 nonsense numbers, years and dates are blanked rather than shown', () => {
  const x = R.normalize({ ListingKey: 'a', Latitude: 35, Longitude: -85, ListPrice: -5, YearBuilt: 3021, BedroomsTotal: 2.6,
    OnMarketDate: 'last week', ModificationTimestamp: 'soon', DaysOnMarket: -1, ListPrice2: 9 });
  assert.equal(x.ListPrice, null);
  assert.equal(x.YearBuilt, null);
  assert.equal(x.BedroomsTotal, 3);
  assert.equal(x.OnMarketDate, null);
  assert.equal(x.ModificationTimestamp, null);
  assert.equal(x.DaysOnMarket, null);
  assert.ok(!('ListPrice2' in x));
});

test('U110 text is trimmed, stripped of control characters and capped', () => {
  const x = R.normalize({ ListingKey: '  k\u0000 1 ', Latitude: 35, Longitude: -85, City: 'Fort\n\tPayne', ListOfficeName: 'x'.repeat(500), ListAgentFullName: { a: 1 } });
  assert.equal(x.ListingKey, 'k 1');
  assert.equal(x.City, 'Fort Payne');
  assert.equal(x.ListOfficeName.length, 120);
  assert.equal(x.ListAgentFullName, null);
});

test('U111 a missing UnparsedAddress is built from the street parts', () => {
  const d = json('odata-page2.json').value[0];
  assert.equal(R.normalize(d, 'x').UnparsedAddress, '455 Old Valley Rd');
});

test('U112 the box filter uses ge/le on Latitude and Longitude with six decimals', () => {
  const f = R.odataFilter({ box: SEVIER });
  assert.equal(f, 'Latitude ge 35.800000 and Latitude le 36.000000 and Longitude ge -83.700000 and Longitude le -83.400000');
});

test('U113 statuses and types are quoted strings in string mode and qualified members in enum-type mode', () => {
  const s = R.odataFilter({ status: ['Active', 'Coming Soon'], types: ['Land'] });
  assert.equal(s, "(StandardStatus eq 'Active' or StandardStatus eq 'Coming Soon') and PropertyType eq 'Land'");
  const e = R.odataFilter({ status: ['Active Under Contract'], types: ['Land', 'Farm'], enumStyle: 'enum-type' });
  assert.equal(e, "StandardStatus eq org.reso.metadata.enums.StandardStatus'ActiveUnderContract' and " +
    "(PropertyType eq org.reso.metadata.enums.PropertyType'Land' or PropertyType eq org.reso.metadata.enums.PropertyType'Farm')");
  assert.match(R.odataFilter({ types: ['Land'], enumStyle: 'enum-type', ns: 'my.enums' }), /my\.enums\.PropertyType'Land'/);
});

test('U114 quotes inside a value are doubled, so a value cannot break out of the filter', () => {
  assert.equal(R.odataFilter({ types: ["O'Brien' or 1 eq 1"] }), "PropertyType eq 'O''Brien'' or 1 eq 1'");
});

test('U115 a changed-since date becomes a ModificationTimestamp filter', () => {
  assert.equal(R.odataFilter({ since: '2026-11-01' }), 'ModificationTimestamp gt 2026-11-01T00:00:00.000Z');
  assert.equal(R.odataFilter({}), '');
});

test('U116 the query URL selects our fields, orders by key and clamps $top', () => {
  const u = R.odataUrl(BASE + '/', { box: SEVIER, top: 5000, count: true });
  assert.ok(u.startsWith(BASE + '/Property?'));
  const p = qs(u);
  assert.equal(p.$top, '1000');
  assert.equal(p.$orderby, 'ListingKey');
  assert.equal(p.$count, 'true');
  assert.equal(p.$select, R.SELECT.join(','));
  assert.match(p.$filter, /^Latitude ge/);
  assert.equal(qs(R.odataUrl(BASE, { top: -3 })).$top, '1');
  assert.equal(qs(R.odataUrl(BASE, {})).$top, '200');
  assert.ok(!('$filter' in qs(R.odataUrl(BASE, {}))));
});

test('U117 $metadata tells enum-type servers from string servers, and gives the enum namespace', () => {
  assert.equal(R.enumStyleFrom(xml('metadata-enum.xml')), 'enum-type');
  assert.equal(R.enumStyleFrom(xml('metadata-string.xml')), 'string');
  assert.equal(R.enumStyleFrom(''), 'string');
  assert.equal(R.enumNamespace(xml('metadata-enum.xml')), 'org.reso.metadata.enums');
  assert.equal(R.enumNamespace(xml('metadata-string.xml')), null);
});

test('U118 $select is narrowed to the fields the server\'s Property entity has', () => {
  const sel = R.selectFrom(xml('metadata-enum.xml'));
  assert.deepEqual(sel, ['ListingKey', 'ListingId', 'StandardStatus', 'PropertyType', 'ListPrice', 'City', 'StateOrProvince',
    'Latitude', 'Longitude', 'LotSizeAcres', 'ModificationTimestamp']);
  assert.ok(!sel.includes('StreetName'));      // on the server, but not in our subset
  assert.equal(R.selectFrom('<edmx/>'), null);
  const u = R.resoAdapter({ base: BASE, select: sel }).first({}).url;
  assert.equal(qs(u).$select, sel.join(','));
});

test('U119 an OData page gives records, the count and a same-origin next link', () => {
  const r = R.parseOData(json('odata-page1.json'), BASE);
  assert.equal(r.records.length, 3);
  assert.equal(r.count, 5);
  assert.equal(r.next, 'http://localhost:8080/Property?$skip=3&$top=3');
  const last = R.parseOData(json('odata-page2.json'), BASE);
  assert.equal(last.next, null);
  assert.equal(last.count, null);
  assert.equal(R.parseOData({ value: [], '@odata.nextLink': '/Property?$skip=9' }, BASE).next, 'http://localhost:8080/Property?$skip=9');
});

test('U120 a next link to another origin is never followed, so the token stays with its server', () => {
  assert.equal(R.parseOData(json('odata-cross-origin.json'), BASE).next, null);
  assert.equal(R.parseOData({ value: [], '@odata.nextLink': 'javascript:alert(1)' }, BASE).next, null);
  assert.equal(R.parseOData({ value: [], '@odata.nextLink': 'http://localhost:9999/Property' }, BASE).next, null);
});

test('U121 an OData error or a non-object answer throws with the server\'s message', () => {
  assert.throws(() => R.parseOData(json('odata-error.json'), BASE), /BogusField/);
  assert.throws(() => R.parseOData(null, BASE), /not JSON/);
  assert.throws(() => R.parseOData('<html>', BASE), /not JSON/);
  assert.deepEqual(R.parseOData({}, BASE).records, []);
});

test('U122 enum-type records come back with standard names', () => {
  const [a, b] = json('odata-enum.json').value.map((r) => R.normalize(r, 'x'));
  assert.equal(a.StandardStatus, 'Active Under Contract');
  assert.equal(a.PropertyType, 'Residential Income');
  assert.equal(a.PropertySubType, 'Single Family Residence');
  assert.equal(b.StandardStatus, 'Coming Soon');
});

test('U123 a RentCast sale listing maps onto RESO fields', () => {
  const [a, b, c] = json('rentcast-sale.json').map(R.fromRentCast);
  assert.equal(a.ListingKey, 'rentcast:455-Old-Valley-Rd,-Sevierville,-TN-37876');
  assert.equal(a.StandardStatus, 'Active');
  assert.equal(a.PropertyType, 'Residential');
  assert.equal(a.PropertySubType, 'Single Family Residence');
  assert.equal(a.ListPrice, 529000);
  assert.equal(a.LotSizeAcres, 5);
  assert.equal(a.BathroomsFull, 2);
  assert.equal(a.BathroomsHalf, 1);
  assert.equal(a.BathroomsTotalInteger, 3);
  assert.equal(a.ListOfficeName, 'Example Mountain Realty');
  assert.equal(a.ListAgentFullName, 'Pat Example');
  assert.equal(a.OriginatingSystemName, 'GreatSmokyMountains');
  assert.equal(a.SourceSystemName, 'RentCast');
  assert.equal(b.PropertyType, 'Land');
  assert.equal(b.StandardStatus, null);       // Inactive does not say whether it sold
  assert.equal(c, null);                      // no id
});

test('U124 RentCast listings keep no agent phone or email, only names', () => {
  const x = R.normalize(R.fromRentCast(json('rentcast-sale.json')[0]), 'RentCast');
  const all = JSON.stringify(x);
  assert.ok(!all.includes('5555550100') && !all.includes('agent@example.com'));
  assert.equal(x.OnMarketDate, '2026-10-02');
  assert.equal(x.DaysOnMarket, 57);
});

test('U125 every RentCast type has a RESO type, and every sub type is a standard one', () => {
  for (const [rc, [t, sub]] of Object.entries(R.RC_TYPES)) {
    assert.ok(R.PROPERTY_TYPES.includes(t), rc);
    if (sub !== null) assert.ok(R.SUB_TYPES.includes(sub), rc);
  }
});

test('U126 a RentCast search is the circle around the box, capped at 100 miles', () => {
  const p = qs(R.rentcastUrl({ box: SEVIER }));
  assert.equal(p.latitude, '35.900000');
  assert.equal(p.longitude, '-83.550000');
  const r = +p.radius;
  assert.ok(r > 8 && r < 12, String(r));       // half-diagonal of a 0.3° x 0.2° box near 36°N
  assert.equal(p.status, 'Active');
  assert.equal(p.limit, '500');
  assert.equal(p.offset, '0');
  assert.equal(qs(R.rentcastUrl({ box: [-90, 30, -80, 40] })).radius, '100.00');
  assert.ok(R.rentcastUrl({ box: SEVIER }).startsWith('https://api.rentcast.io/v1/listings/sale?'));
});

test('U127 RESO types turn into RentCast types for the search', () => {
  assert.equal(qs(R.rentcastUrl({ box: SEVIER, types: ['Land'] })).propertyType, 'Land');
  assert.equal(qs(R.rentcastUrl({ box: SEVIER, types: ['Residential'] })).propertyType, 'Single Family|Condo|Townhouse|Manufactured');
  assert.ok(!('propertyType' in qs(R.rentcastUrl({ box: SEVIER, types: ['Commercial Sale'] }))));
  assert.equal(qs(R.rentcastUrl({ box: SEVIER, status: ['Closed'] })).status, 'Inactive');
});

test('U128 ingest pages through a RESO server, trims to the box and drops repeats', async () => {
  const fetch = fakeFetch([
    [(u) => u.includes('$skip=3'), json('odata-page2.json')],
    [(u) => u.startsWith(BASE + '/Property?'), json('odata-page1.json')]
  ]);
  const a = R.resoAdapter({ base: BASE, token: 'test', sourceName: 'Reference' });
  const r = await R.ingest(a, { box: SEVIER, status: ['Active'] }, fetch);
  assert.deepEqual(r.listings.map((l) => l.ListingKey), ['TN-1001', 'TN-1002', 'TN-1004']);
  assert.equal(r.pages, 2);
  assert.equal(r.raw, 6);
  assert.equal(r.dropped, 2);         // the off-internet listing and the one in Alabama
  assert.equal(r.count, 5);
  assert.equal(r.truncated, false);
  assert.equal(r.listings[2].LotSizeAcres, 40);
  assert.ok(r.listings.every((l) => l.SourceSystemName === 'Reference'));
});

test('U129 the bearer token goes in a header on every page, never in a URL', async () => {
  const fetch = fakeFetch([
    [(u) => u.includes('$skip=3'), json('odata-page2.json')],
    [() => true, json('odata-page1.json')]
  ]);
  await R.ingest(R.resoAdapter({ base: BASE, token: 'sekret-token' }), {}, fetch);
  assert.equal(fetch.calls.length, 2);
  for (const c of fetch.calls) {
    assert.equal(c.headers.Authorization, 'Bearer sekret-token');
    assert.ok(!c.url.includes('sekret'));
  }
  const none = R.resoAdapter({ base: BASE }).first({});
  assert.ok(!('Authorization' in none.headers));
});

test('U130 ingest stops at maxPages and says the result was cut short', async () => {
  let n = 0;
  const fetch = fakeFetch([[() => true, () => ({ value: [{ ListingKey: 'k' + n, Latitude: 35.9, Longitude: -83.5 }], '@odata.nextLink': BASE + '/Property?$skip=' + (++n) })]]);
  const r = await R.ingest(R.resoAdapter({ base: BASE }), { maxPages: 3 }, fetch);
  assert.equal(r.pages, 3);
  assert.equal(r.listings.length, 3);
  assert.equal(r.truncated, true);
});

test('U131 ingest stops at maxRecords, even part way through a page', async () => {
  const fetch = fakeFetch([[(u) => u.includes('$skip=3'), json('odata-page2.json')], [() => true, json('odata-page1.json')]]);
  const r = await R.ingest(R.resoAdapter({ base: BASE }), { box: SEVIER, maxRecords: 1 }, fetch);
  assert.equal(r.listings.length, 1);
  assert.equal(r.truncated, true);
  assert.equal(r.pages, 1);
});

test('U132 a server error stops ingest with its message', async () => {
  const fetch = fakeFetch([[() => true, json('odata-error.json')]]);
  await assert.rejects(R.ingest(R.resoAdapter({ base: BASE }), {}, fetch), /BogusField/);
});

test('U133 the RentCast adapter pages by offset while pages come back full', async () => {
  const page = (offset, n) => Array.from({ length: n }, (_, i) => ({ id: 'r' + (offset + i), latitude: 35.9, longitude: -83.5, status: 'Active', propertyType: 'Land' }));
  const fetch = fakeFetch([[() => true, (u) => { const o = +qs(u).offset; return o === 0 ? page(0, 2) : page(o, 1); }]]);
  const r = await R.ingest(R.rentcastAdapter({ key: 'rc-key', limit: 2 }), { box: SEVIER }, fetch);
  assert.deepEqual(fetch.calls.map((c) => qs(c.url).offset), ['0', '2']);
  assert.equal(r.listings.length, 3);
  assert.ok(r.listings.every((l) => l.SourceSystemName === 'RentCast' && l.ListingKey.startsWith('rentcast:')));
  for (const c of fetch.calls) {
    assert.equal(c.headers['X-Api-Key'], 'rc-key');
    assert.ok(!c.url.includes('rc-key'));
  }
});

test('U134 the RentCast adapter reads the fixture page and drops what falls outside the box', async () => {
  const fetch = fakeFetch([[() => true, json('rentcast-sale.json')]]);
  const r = await R.ingest(R.rentcastAdapter({ key: 'k' }), { box: SEVIER }, fetch);
  assert.deepEqual(r.listings.map((l) => l.City), ['Sevierville']);
  assert.equal(r.raw, 2);              // the record with no id never becomes a listing
  assert.equal(r.dropped, 1);          // Fort Payne is outside the Sevier box
});

test('U135 a RentCast error message stops ingest', async () => {
  const fetch = fakeFetch([[() => true, { status: 401, message: 'Invalid API key' }]]);
  await assert.rejects(R.ingest(R.rentcastAdapter({ key: 'k' }), { box: SEVIER }, fetch), /RentCast: Invalid API key/);
});

test('U136 GeoJSON output is points in lon/lat order with the format named, and reads back the same', async () => {
  const fetch = fakeFetch([[(u) => u.includes('$skip=3'), json('odata-page2.json')], [() => true, json('odata-page1.json')]]);
  const r = await R.ingest(R.resoAdapter({ base: BASE, sourceName: 'Reference' }), { box: SEVIER }, fetch);
  const g = R.toGeoJSON(r.listings, { source: 'Reference', box: SEVIER });
  assert.equal(g.type, 'FeatureCollection');
  assert.equal(g.metadata.format, 'RESO Data Dictionary 2.0 Property (subset)');
  assert.equal(g.metadata.count, 3);
  assert.deepEqual(g.features[0].geometry, { type: 'Point', coordinates: [-83.552, 35.861] });
  assert.equal(g.features[0].id, 'TN-1001');
  const back = R.fromGeoJSON(JSON.parse(JSON.stringify(g)));
  assert.deepEqual(back, r.listings);
});

test('U137 reading a GeoJSON file cleans it again, so a hand-edited file cannot sneak a hidden listing in', () => {
  const g = { features: [
    { properties: { ListingKey: 'ok', Latitude: 35, Longitude: -85 } },
    { properties: { ListingKey: 'hidden', Latitude: 35, Longitude: -85, InternetEntireListingDisplayYN: false } },
    { properties: null }, null
  ] };
  assert.deepEqual(R.fromGeoJSON(g).map((l) => l.ListingKey), ['ok']);
  assert.deepEqual(R.fromGeoJSON(null), []);
  assert.deepEqual(R.fromGeoJSON({ features: 'x' }), []);
});

test('U138 with no next link, a full page asks again with $skip and a short page ends it', async () => {
  const all = Array.from({ length: 7 }, (_, i) => ({ ListingKey: 'S' + i, Latitude: 35.9, Longitude: -83.5 }));
  const fetch = fakeFetch([[() => true, (u) => { const p = qs(u); const skip = +(p.$skip || 0); return { value: all.slice(skip, skip + +p.$top) }; }]]);
  const r = await R.ingest(R.resoAdapter({ base: BASE, top: 3 }), {}, fetch);
  assert.deepEqual(fetch.calls.map((c) => qs(c.url).$skip || '0'), ['0', '3', '6']);
  assert.equal(r.listings.length, 7);
  assert.equal(r.truncated, false);
  assert.ok(fetch.calls.every((c) => qs(c.url).$top === '3'));
});

test('U139 a server next link wins over $skip paging, and an exact last page costs one empty request', async () => {
  const fetch = fakeFetch([[(u) => u.includes('page=2'), { value: [] }],
    [() => true, { value: [{ ListingKey: 'a', Latitude: 35.9, Longitude: -83.5 }], '@odata.nextLink': BASE + '/Property?page=2' }]]);
  const r = await R.ingest(R.resoAdapter({ base: BASE, top: 1 }), {}, fetch);
  assert.equal(fetch.calls.length, 2);
  assert.ok(!fetch.calls[1].url.includes('$skip'));
  assert.equal(r.listings.length, 1);
});

test('U140 ingest says why records were dropped', async () => {
  const fetch = fakeFetch([[(u) => u.includes('$skip=3'), json('odata-page2.json')], [() => true, json('odata-page1.json')]]);
  const r = await R.ingest(R.resoAdapter({ base: BASE }), { box: SEVIER }, fetch);
  assert.deepEqual(r.reasons, { 'not for internet display': 1, 'outside the box': 1 });
  assert.equal(R.dropReason({ Latitude: 1 }), 'no ListingKey');
  assert.equal(R.dropReason({ ListingKey: 'a' }), 'no usable location');
  assert.equal(R.dropReason(null), 'not a record');
});
