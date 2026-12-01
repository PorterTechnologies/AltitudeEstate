// SPDX-License-Identifier: AGPL-3.0-or-later
// Map features: state and county lines, water, faults, forests, public land and flood zones.
// Run: node --test test/unit
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../../src/core.js');

const E = 20037508.342789244;
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);
const byId = (id) => C.overlayById(id);
const params = (u) => Object.fromEntries(new URL(u).searchParams);

test('U141 every overlay has a unique id, a label, an https service, a credit link and a sane zoom', () => {
  assert.equal(new Set(C.OVERLAY_IDS).size, C.OVERLAYS.length);
  assert.deepEqual(C.OVERLAY_IDS, ['states', 'counties', 'water', 'faults', 'forests', 'public', 'flood']);
  for (const o of C.OVERLAYS) {
    assert.match(o.url, /^https:\/\/[a-z0-9.-]+\//, o.id);
    assert.ok(o.label && typeof o.label === 'string', o.id);
    assert.match(o.attr, /^<a href="https:\/\/[^"<>]+">[^<>]+<\/a>$/, o.id);
    assert.ok(o.kind === 'export' || o.kind === 'tile', o.id);
    assert.ok(Number.isInteger(o.minZoom) && o.minZoom >= 4 && o.minZoom <= 17, o.id);
    if (o.kind === 'export') assert.ok(o.layers.length && o.layers.every(Number.isInteger), o.id);
    if (o.kind === 'tile') assert.match(o.url, /\/tile\/\{z\}\/\{y\}\/\{x\}$/, o.id);
    assert.ok(Object.isFrozen(o), o.id);
  }
});

test('U142 overlays stack fills underneath and lines on top', () => {
  const z = (id) => byId(id).z;
  assert.equal(new Set(C.OVERLAYS.map((o) => o.z)).size, C.OVERLAYS.length, 'no ties');
  assert.ok(z('public') < z('flood') && z('flood') < z('forests') && z('forests') < z('water'));
  assert.ok(z('water') < z('faults') && z('faults') < z('counties') && z('counties') < z('states'));
});

test('U143 OVERLAY_HOSTS lists exactly the origins the overlays load from', () => {
  assert.deepEqual([...C.OVERLAY_HOSTS].sort(), [...new Set(C.OVERLAYS.map((o) => new URL(o.url).origin))].sort());
  for (const h of C.OVERLAY_HOSTS) assert.match(h, /^https:\/\/[a-z0-9.-]+$/);
});

test('U144 build.py allows every overlay host in img-src', () => {
  const py = fs.readFileSync(path.join(__dirname, '../../build.py'), 'utf8');
  const hosts = /IMG_HOSTS\s*=\s*\[([\s\S]*?)\]/.exec(py)[1].match(/https:\/\/[^"']+/g);
  for (const h of C.OVERLAY_HOSTS) assert.ok(hosts.includes(h), h);
});

test('U145 tileBox3857: zoom 0 is the whole web-Mercator world', () => {
  const b = C.tileBox3857(0, 0, 0);
  [-E, -E, E, E].forEach((v, i) => close(b[i], v, 'edge ' + i));
});

test('U146 tileBox3857: zoom 1 splits the world into quarters, rows counted from the top', () => {
  const nw = C.tileBox3857(0, 0, 1), se = C.tileBox3857(1, 1, 1);
  [-E, 0, 0, E].forEach((v, i) => close(nw[i], v, 'nw ' + i));
  [0, -E, E, 0].forEach((v, i) => close(se[i], v, 'se ' + i));
});

test('U147 tileBox3857: a zoom-12 tile in Tennessee is 9.78 km square and holds its own corner', () => {
  // Tile 12/1093/1609 holds Knoxville (35.96 N, 83.92 W).
  const [x0, y0, x1, y1] = C.tileBox3857(1093, 1609, 12);
  close(x1 - x0, 2 * E / 4096, 'width');
  close(y1 - y0, 2 * E / 4096, 'height');
  const lng = x0 / E * 180, lat = Math.atan(Math.sinh(y1 / 6378137)) * 180 / Math.PI;
  assert.equal(Math.floor((lng + 180) / 360 * 4096 + 1e-6), 1093);
  const ty = Math.floor((1 - Math.log(Math.tan(lat * Math.PI / 180) + 1 / Math.cos(lat * Math.PI / 180)) / Math.PI) / 2 * 4096 + 1e-6);
  assert.equal(ty, 1609);
  assert.ok(x0 < -83.92 / 180 * E && -83.92 / 180 * E < x1, 'Knoxville is inside');
});

test('U148 a drawn overlay asks the MapServer export for one transparent 256-px PNG per tile', () => {
  const u = C.overlayTileUrl(byId('states'), 1069, 1612, 12, 1);
  assert.ok(u.startsWith('https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/export?'));
  const p = params(u);
  assert.equal(p.bboxSR, '3857');
  assert.equal(p.imageSR, '3857');
  assert.equal(p.size, '256,256');
  assert.equal(p.format, 'png32');
  assert.equal(p.transparent, 'true');
  assert.equal(p.f, 'image');
  assert.equal(p.layers, 'show:0,2,4,6,8,10,12,14');
  assert.equal(p.dpi, undefined);
  const box = p.bbox.split(',').map(Number);
  C.tileBox3857(1069, 1612, 12).forEach((v, i) => close(box[i], v, 'bbox ' + i));
});

test('U149 on high-density screens a drawn overlay asks for 512 px at 192 dpi, same box', () => {
  const lo = params(C.overlayTileUrl(byId('faults'), 5, 6, 4, 1));
  const hi = params(C.overlayTileUrl(byId('faults'), 5, 6, 4, 2));
  assert.equal(hi.size, '512,512');
  assert.equal(hi.dpi, '192');
  assert.equal(hi.bbox, lo.bbox);
  assert.equal(hi.layers, 'show:21,22');
});

test('U150 a cached overlay fills in z/y/x and ignores the screen density', () => {
  const o = byId('water');
  const u = C.overlayTileUrl(o, 17, 25, 6, 2);
  assert.equal(u, 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSHydroCached/MapServer/tile/6/25/17');
  assert.equal(C.overlayTileUrl(o, 17, 25, 6, 1), u);
  assert.match(C.overlayTileUrl(byId('public'), 1, 2, 3), /PADUS3_0Manager_Type\/MapServer\/tile\/3\/2\/1$/);
});

test('U151 county, forest and flood layers point at the right service layers', () => {
  assert.equal(params(C.overlayTileUrl(byId('counties'), 0, 0, 6)).layers, 'show:1,3,5,7,9,11,13');
  assert.equal(params(C.overlayTileUrl(byId('forests'), 0, 0, 6)).layers, 'show:0,1');
  const f = C.overlayTileUrl(byId('flood'), 0, 0, 14);
  assert.ok(f.startsWith('https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/export?'));
  assert.equal(params(f).layers, 'show:28');
});

test('U152 public land is upscaled past zoom 9, where its tile cache ends', () => {
  assert.equal(byId('public').maxNativeZoom, 9);
  assert.ok(byId('public').opacity < 1 && byId('flood').opacity < 1, 'fills are see-through');
});

test('U153 flood zones only draw at street scale; the hint names them until then', () => {
  assert.equal(byId('flood').minZoom, 14);
  assert.deepEqual(C.overlaysHidden(['flood', 'states'], 12).map((o) => o.id), ['flood']);
  assert.deepEqual(C.overlaysHidden(['flood', 'states'], 14), []);
  assert.deepEqual(C.overlaysHidden(['states', 'water'], 4), []);
  assert.deepEqual(C.overlaysHidden(['bogus'], 4), []);
  assert.deepEqual(C.overlaysHidden(undefined, 4), []);
});

test('U154 settings: map features default to off', () => {
  assert.deepEqual(C.sanitize(null).s.ov, []);
  assert.deepEqual(C.DEF.ov, []);
});

test('U155 settings: stored map features keep known ids once each and drop anything else', () => {
  const s = C.sanitize({ ov: ['states', 'water', 'states', 'nope', 7, null, '__proto__', 'flood'] }).s;
  assert.deepEqual(s.ov, ['states', 'water', 'flood']);
  for (const bad of ['states', 42, { states: true }, null]) assert.deepEqual(C.sanitize({ ov: bad }).s.ov, [], JSON.stringify(bad));
});

test('U156 sanitize never shares the default list, so toggling one page cannot change DEF', () => {
  const a = C.sanitize({}).s;
  a.ov.push('states');
  assert.deepEqual(C.DEF.ov, []);
  assert.deepEqual(C.sanitize({}).s.ov, []);
});

test('U157 overlayById finds each overlay and nothing else', () => {
  for (const id of C.OVERLAY_IDS) assert.equal(byId(id).id, id);
  assert.equal(byId('toString'), null);
  assert.equal(byId(''), null);
});

test('U158 the built page allows the overlay hosts in img-src only', () => {
  const out = path.join(require('node:os').tmpdir(), 'ae-overlays-' + process.pid + '.html');
  const r = require('node:child_process').spawnSync('python3', [path.join(__dirname, '../../build.py'), out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const html = fs.readFileSync(out, 'utf8');
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  const dir = (name) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + ' '));
  for (const h of C.OVERLAY_HOSTS) assert.ok(dir('img-src').split(' ').includes(h), h);
  for (const h of ['https://tigerweb.geo.census.gov', 'https://hazards.fema.gov', 'https://earthquake.usgs.gov']) {
    assert.ok(!dir('connect-src').split(' ').includes(h), h + ' is images only');
  }
});

test('U159 the zoom hint names everything that waits on zoom, in plain words', () => {
  assert.equal(C.zoomInHint([]), '');
  assert.equal(C.zoomInHint(undefined), '');
  assert.equal(C.zoomInHint(['property lines']), 'Zoom in to see property lines.');
  assert.equal(C.zoomInHint(['FEMA flood zones']), 'Zoom in to see flood zones.');
  assert.equal(C.zoomInHint(['property lines', 'FEMA flood zones']), 'Zoom in to see property lines and flood zones.');
  assert.equal(C.zoomInHint(['County lines', 'property lines', 'FEMA flood zones']),
    'Zoom in to see county lines, property lines and flood zones.');
});

test('U160 flood tiles ask for twice the pixels at the same dpi, so every zoom-14 tile is inside FEMA\'s drawing scale', () => {
  const f = byId('flood');
  const q1 = new URL(C.overlayTileUrl(f, 4242, 6424, 14, 1)).searchParams;
  const q2 = new URL(C.overlayTileUrl(f, 4242, 6424, 14, 2)).searchParams;
  assert.equal(q1.get('size'), '512,512'); assert.equal(q1.get('dpi'), '96');
  assert.equal(q2.get('size'), '1024,1024'); assert.equal(q2.get('dpi'), '192');
  // map scale = box width in metres / (pixels x metres per pixel at that dpi); FEMA stops drawing past ~1:36,112
  for (const q of [q1, q2]) {
    const b = q.get('bbox').split(',').map(Number), px = +q.get('size').split(',')[0];
    const scale = (b[2] - b[0]) / (px * 0.0254 / +q.get('dpi'));
    assert.ok(scale < 20000, String(scale));
  }
  // other drawn layers are unchanged
  assert.equal(new URL(C.overlayTileUrl(byId('states'), 0, 0, 4, 1)).searchParams.get('size'), '256,256');
});

test('U161 public land stops past zoom 11, where its zoom-9 tiles blur, and the hint says to zoom out', () => {
  assert.equal(byId('public').maxZoom, 11);
  assert.deepEqual(C.overlaysHidden(['public'], 11), []);
  assert.deepEqual(C.overlaysHidden(['public', 'flood'], 12).map((o) => o.id), ['public', 'flood']);
  assert.deepEqual(C.overlaysHidden(['public', 'flood'], 14).map((o) => o.id), ['public']);
  assert.equal(C.zoomOutHint(['Parks and public land']), 'Zoom out to see parks and public land.');
  assert.equal(C.zoomOutHint([]), '');
});
