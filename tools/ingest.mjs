#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-or-later
// Pull for-sale listings for one box of the map from a RESO Web API server or RentCast, and write them as a
// GeoJSON file of RESO Data Dictionary records (see src/reso.js).
//
//   node tools/ingest.mjs --source reso --base https://api.example-mls.com/reso/odata --box -83.7,35.8,-83.4,36.0 --out listings.geojson
//   node tools/ingest.mjs --source rentcast --box -83.7,35.8,-83.4,36.0 --types Land --out listings.geojson
//
// Tokens come only from the environment: RESO_TOKEN for a RESO server, RENTCAST_API_KEY for RentCast.
// They are sent as request headers and never printed, logged or written to the output.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const R = createRequire(import.meta.url)('../src/reso.js');

const HELP = `Usage: node tools/ingest.mjs --source reso|rentcast [options]
  --base URL         RESO Web API service root (reso only)
  --box W,S,E,N      the map box in degrees; leave out to take everything the server gives (reso only)
  --types A,B        RESO PropertyType values, e.g. Land,Farm,Residential
  --status A,B       RESO StandardStatus values (default Active; "any" for no status filter)
  --enum MODE        auto (read $metadata), string or enum-type (default auto)
  --top N            records per page for a RESO server (default 200)
  --pages N          stop after N pages (default 20)
  --max N            stop after N listings (default 5000)
  --out FILE         write GeoJSON here (default: print a summary only)
  --dry-run          print the first request URL and stop; no network
Environment: RESO_TOKEN, RENTCAST_API_KEY`;

function fail(msg) { console.error('ingest: ' + msg); process.exit(2); }
const list = (s) => (s ? s.split(',').map((x) => x.trim()).filter(Boolean) : []);

function options(argv) {
  // "--box -83.7,..." reads as two flags to parseArgs, so glue a value that starts with a minus to its flag.
  const args = [];
  for (let i = 0; i < argv.length; i++) {
    if (/^--[a-z-]+$/.test(argv[i]) && /^-\d/.test(argv[i + 1] || '')) args.push(argv[i] + '=' + argv[++i]);
    else args.push(argv[i]);
  }
  const { values: v } = parseArgs({
    args,
    options: {
      source: { type: 'string' }, base: { type: 'string' }, box: { type: 'string' }, types: { type: 'string' },
      status: { type: 'string', default: 'Active' }, enum: { type: 'string', default: 'auto' }, top: { type: 'string' },
      pages: { type: 'string' }, max: { type: 'string' }, out: { type: 'string' }, 'dry-run': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  if (v.help) { console.log(HELP); process.exit(0); }
  if (!['reso', 'rentcast'].includes(v.source)) fail('--source must be reso or rentcast');
  let box = null;
  if (v.box) {
    box = v.box.split(',').map(Number);
    const [w, s, e, n] = box;
    if (box.length !== 4 || box.some((x) => !Number.isFinite(x)) || w >= e || s >= n || s < -90 || n > 90 || w < -180 || e > 180) fail('--box must be W,S,E,N in degrees');
  }
  if (v.source === 'rentcast' && !box) fail('--box is needed for RentCast');
  if (v.source === 'reso') {
    if (!v.base) fail('--base is needed for a RESO server');
    try { if (!/^https?:$/.test(new URL(v.base).protocol)) throw 0; } catch (e) { fail('--base must be an http(s) URL'); }
  }
  if (!['auto', 'string', 'enum-type'].includes(v.enum)) fail('--enum must be auto, string or enum-type');
  const int = (s, name) => { if (s === undefined) return undefined; const n = Number(s); if (!Number.isInteger(n) || n < 1) fail(name + ' must be a whole number'); return n; };
  const status = v.status.toLowerCase() === 'any' ? [] : list(v.status);
  return { source: v.source, base: v.base, box, types: list(v.types), status, enumMode: v.enum, top: int(v.top, '--top'),
    maxPages: int(v.pages, '--pages'), maxRecords: int(v.max, '--max'), out: v.out, dryRun: !!v['dry-run'] };
}

// Plain fetch with a timeout. Errors name the host and status, never the headers.
async function get(url, headers, as) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000), redirect: 'error' });
  if (!res.ok) {
    let detail = '';
    try { const j = await res.json(); detail = (j.error && j.error.message) || j.message || ''; } catch (e) { /* not JSON */ }
    throw new Error(`${new URL(url).host} answered ${res.status}${detail ? ': ' + String(detail).slice(0, 200) : ''}`);
  }
  return as === 'text' ? res.text() : res.json();
}

async function main() {
  const o = options(process.argv.slice(2));
  let adapter, meta = { source: o.source };
  if (o.source === 'reso') {
    const token = process.env.RESO_TOKEN || '';
    let enumStyle = o.enumMode === 'auto' ? 'string' : o.enumMode, ns, select;
    if (!o.dryRun) {
      const auth = token ? { Authorization: 'Bearer ' + token } : {};
      try {
        const md = await get(o.base.replace(/\/+$/, '') + '/$metadata', Object.assign({ Accept: 'application/xml' }, auth), 'text');
        if (o.enumMode === 'auto') enumStyle = R.enumStyleFrom(md);
        ns = R.enumNamespace(md) || undefined;
        select = R.selectFrom(md) || undefined;
      } catch (e) {
        if (o.enumMode === 'auto') fail('could not read $metadata (' + e.message + '); pass --enum string or enum-type');
      }
    }
    adapter = R.resoAdapter({ base: o.base, token, enumStyle, ns, top: o.top, select, sourceName: 'RESO Web API (' + new URL(o.base).host + ')' });
    meta = Object.assign(meta, { server: new URL(o.base).host, enumStyle });
  } else {
    const key = process.env.RENTCAST_API_KEY || '';
    if (!key && !o.dryRun) fail('RENTCAST_API_KEY is not set');
    adapter = R.rentcastAdapter({ key });
  }
  const q = { box: o.box, status: o.status, types: o.types, maxPages: o.maxPages, maxRecords: o.maxRecords };
  if (o.dryRun) { console.log(adapter.first(q).url); return; }

  const r = await R.ingest(adapter, q, get);
  const summary = { source: adapter.source, listings: r.listings.length, pages: r.pages, raw: r.raw, dropped: r.dropped, why: r.reasons, count: r.count, truncated: r.truncated,
    status: tally(r.listings, 'StandardStatus'), types: tally(r.listings, 'PropertyType') };
  if (o.out) {
    writeFileSync(o.out, JSON.stringify(R.toGeoJSON(r.listings, Object.assign(meta, { box: o.box, fetched: new Date().toISOString(), truncated: r.truncated })), null, 1) + '\n');
  }
  console.log(JSON.stringify(summary, null, 2));
}
function tally(ls, k) {
  const t = {};
  for (const l of ls) { const v = l[k] || '(none)'; t[v] = (t[v] || 0) + 1; }
  return t;
}

main().catch((e) => fail(e.message));
