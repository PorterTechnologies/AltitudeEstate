// SPDX-License-Identifier: AGPL-3.0-or-later
// The single-file build: self-contained, subpath-safe, CSP hashes, CARTO key handling.
// Needs `npm ci` (for Leaflet) and python3.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'ae-build-'));

function build(name, key) {
  const out = path.join(TMP, name + '.html');
  const env = Object.assign({}, process.env, { CARTO_KEY: key || '' });
  const r = spawnSync('python3', [path.join(ROOT, 'build.py'), out], { env, encoding: 'utf8' });
  return { r, out, html: r.status === 0 ? fs.readFileSync(out, 'utf8') : '' };
}
const plain = build('plain');

test('U60 build succeeds and leaves no placeholders behind', () => {
  assert.equal(plain.r.status, 0, plain.r.stderr);
  for (const p of ['/*LEAFLET_CSS*/', '/*APP_CSS*/', '/*LEAFLET_JS*/', '/*CORE_JS*/', '/*APP_JS*/', '/*CSP*/']) {
    assert.ok(!plain.html.includes(p), p);
  }
  assert.ok(plain.html.includes('window.AECore') || plain.html.includes('root.AECore'));
});

test('U61 page is self-contained: no external scripts or styles and no relative asset paths', () => {
  const h = plain.html;
  assert.doesNotMatch(h, /<script[^>]+src=/i);
  assert.doesNotMatch(h, /<link[^>]+rel=["']?stylesheet/i);
  // Every src/href is absolute, a fragment or a data: URI, so the page works under /vibecoded/AltitudeEstate/.
  for (const [, url] of h.matchAll(/\s(?:src|href)="([^"]*)"/g)) {
    assert.match(url, /^(https:\/\/|#|data:)/, url);
  }
});

test('U62 CSP allows exactly the inline scripts and styles, by hash', () => {
  const h = plain.html;
  const csp = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(h)[1];
  const hash = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
  const scripts = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => hash(m[1]));
  const styles = [...h.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => hash(m[1]));
  assert.equal(scripts.length, 2);
  assert.equal(styles.length, 2);
  const dir = (name) => csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + ' '));
  assert.equal(dir('script-src'), 'script-src ' + scripts.join(' '));
  assert.equal(dir('style-src'), 'style-src ' + styles.join(' '));
  assert.equal(dir('default-src'), "default-src 'none'");
  assert.match(dir('connect-src'), /https:\/\/nominatim\.openstreetmap\.org/);
  assert.match(dir('connect-src'), /https:\/\/s3\.amazonaws\.com/);
  assert.match(dir('img-src'), /https:\/\/basemaps\.cartocdn\.com/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  // The CSP meta tag must come before anything it governs.
  assert.ok(h.indexOf('Content-Security-Policy') < h.indexOf('<style>'));
});

test('U63 without a CARTO key the page builds with an empty key and no placeholder', () => {
  assert.match(plain.html, /const BUILT_CARTO_KEY = '';/);
  assert.match(plain.r.stdout, /CARTO key: not set/);
});

test('U64 a CARTO key is injected exactly once; a malformed key fails the build', () => {
  const ok = build('keyed', 'test-key-0123456789');
  assert.equal(ok.r.status, 0, ok.r.stderr);
  assert.equal(ok.html.split('test-key-0123456789').length - 1, 1);
  assert.doesNotMatch(ok.r.stdout, /test-key-0123456789/, 'the key is not printed');
  const bad = build('bad', "abc'; alert(1); '");
  assert.notEqual(bad.r.status, 0);
  assert.match(bad.r.stderr, /CARTO_KEY contains characters/);
});
