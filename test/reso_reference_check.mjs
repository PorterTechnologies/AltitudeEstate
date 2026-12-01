// SPDX-License-Identifier: AGPL-3.0-or-later
// Checks a GeoJSON file that tools/ingest.mjs wrote from the RESO reference server (see
// .github/workflows/reso-reference.yml): every feature is a clean RESO listing, lookups are standard names
// whichever enum mode the server ran in, and a status filter only brought back that status.
//   node test/reso_reference_check.mjs FILE [--min N] [--status Active]
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const R = createRequire(import.meta.url)('../src/reso.js');

const [file, ...rest] = process.argv.slice(2);
const arg = (k, d) => { const i = rest.indexOf(k); return i >= 0 ? rest[i + 1] : d; };
const min = Number(arg('--min', '1')), status = arg('--status', null);
const g = JSON.parse(readFileSync(file, 'utf8'));
const problems = [];
const fail = (m) => problems.push(m);

if (g.type !== 'FeatureCollection' || !Array.isArray(g.features)) fail('not a FeatureCollection');
if (!/^RESO Data Dictionary/.test(g.metadata && g.metadata.format)) fail('metadata.format is missing');
if (g.features.length < min) fail(`only ${g.features.length} listings, expected at least ${min}`);
const keys = new Set();
for (const f of g.features) {
  const p = f.properties || {};
  const [lng, lat] = (f.geometry && f.geometry.coordinates) || [];
  if (!p.ListingKey) fail('a feature has no ListingKey');
  if (keys.has(p.ListingKey)) fail('repeated ListingKey ' + p.ListingKey);
  keys.add(p.ListingKey);
  if (f.geometry.type !== 'Point' || lng !== p.Longitude || lat !== p.Latitude) fail(p.ListingKey + ': geometry does not match Latitude/Longitude');
  if (p.StandardStatus && !R.STATUS.includes(p.StandardStatus)) fail(p.ListingKey + ': non-standard StandardStatus ' + p.StandardStatus);
  if (p.PropertyType && !R.PROPERTY_TYPES.includes(p.PropertyType)) fail(p.ListingKey + ': non-standard PropertyType ' + p.PropertyType);
  if (status && p.StandardStatus !== status) fail(p.ListingKey + ': status ' + p.StandardStatus + ' slipped past a ' + status + ' filter');
  if (p.InternetEntireListingDisplayYN === false) fail(p.ListingKey + ': listing marked not for internet display');
  if (p.InternetAddressDisplayYN === false && p.UnparsedAddress) fail(p.ListingKey + ': address shown though hidden');
}
// Reading the file back must give the same listings (the page will load it this way).
if (R.fromGeoJSON(g).length !== g.features.length) fail('fromGeoJSON dropped listings that ingest kept');

if (problems.length) { console.error(problems.slice(0, 20).join('\n')); process.exit(1); }
console.log(`ok: ${g.features.length} listings in ${file}`);
