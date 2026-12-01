/*! Altitude Estate core | Copyright (C) 2026 Porter Tech LLC | SPDX-License-Identifier: AGPL-3.0-or-later
    Pure logic with no DOM or map access, so Node can unit-test it (test/unit) and the page can inline it.
    In the browser it sets window.AECore; under Node it is a CommonJS module. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AECore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- constants ---------- */
  const FT = 3.28084;            // feet per metre
  const ZMAX = 7000;             // top of the slider and zone scale, in feet
  const LO_MAX = 29000;          // highest typed low end (Everest is 29,032 ft)
  const HI_MAX = 29050;          // highest typed high end
  const GAP = 50;                // smallest range, in feet
  const STORE = 'altitude-estate:v1';
  const SW = { magenta: [255, 79, 184], cyan: [34, 211, 238], gold: [255, 206, 61] };
  // Hypsometric tints, ft -> rgb: valley green, foothill olive, sand, tan, brown, mauve, snow.
  const RAMP = [[0, [46, 125, 80]], [1000, [84, 158, 78]], [2000, [163, 199, 92]], [3000, [229, 212, 124]],
    [4000, [222, 160, 84]], [5000, [189, 110, 64]], [6000, [152, 98, 108]], [7000, [238, 238, 242]]];
  // "4k+" means everything from 4,000 ft up, so its top is the highest allowed value, not the slider's end.
  const PRESETS = [[0, 1000, 'Under 1k'], [1000, 2000, '1–2k'], [2000, 3000, '2–3k'], [3000, 4000, '3–4k'], [4000, HI_MAX, '4k+']];
  const SLOPES = [[0, 'Any'], [30, '≤ 30%'], [20, '≤ 20%'], [15, '≤ 15%'], [10, '≤ 10%'], [5, '≤ 5%']];
  const ZW = [250, 500, 1000];
  const BASES = ['relief', 'topo', 'sat'];
  const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const DEF = Object.freeze({ mode: 'range', lo: 1800, hi: 3000, color: 'magenta', zoneW: 500, zonesOff: [], slope: 0,
    strength: 55, base: 'relief', labels: true, hl: true, parcels: true, pOnly: false, ov: [], view: null });

  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

  /* ---------- settings ---------- */
  // Clamp a number into [lo, hi]; anything that isn't a finite number (or is null, '' or a boolean) gives d.
  function num(v, lo, hi, d) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return d;
    v = Number(v);
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
  }

  // Raw stored value (any JSON) -> { s: valid settings, firstRun }.
  function sanitize(raw) {
    let firstRun = false;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) { firstRun = true; raw = {}; }
    const s = Object.assign({}, DEF, { zonesOff: [] }, raw);
    if (typeof s.color !== 'string' || !own(SW, s.color)) s.color = DEF.color;
    if (!ZW.includes(s.zoneW)) s.zoneW = DEF.zoneW;
    s.zonesOff = Array.isArray(s.zonesOff)
      ? [...new Set(s.zonesOff.filter((i) => Number.isInteger(i) && i >= 0 && i <= Math.ceil(ZMAX / s.zoneW)))] : [];
    if (s.mode !== 'range' && s.mode !== 'zones') s.mode = DEF.mode;
    if (!BASES.includes(s.base)) s.base = DEF.base;
    s.lo = Math.round(num(s.lo, 0, LO_MAX, DEF.lo));
    s.hi = Math.round(num(s.hi, GAP, HI_MAX, DEF.hi));
    if (s.hi <= s.lo) s.hi = s.lo + GAP;
    if (!SLOPES.some(([v]) => v === s.slope)) s.slope = 0;
    s.strength = num(s.strength, 20, 90, DEF.strength);
    s.hl = s.hl !== false;
    s.labels = s.labels !== false;
    s.parcels = s.parcels !== false;
    s.pOnly = s.pOnly === true;
    s.ov = Array.isArray(s.ov) ? [...new Set(s.ov.filter((id) => typeof id === 'string' && OVERLAY_IDS.includes(id)))] : [];
    const v = s.view;
    s.view = v && typeof v === 'object' && Array.isArray(v.c) && validLatLng(+v.c[0], +v.c[1])
      ? { c: [+v.c[0], +v.c[1]], z: num(v.z, 4, 17, 7) } : null;
    return { s, firstRun };
  }

  /* ---------- range edits (all keep 0 <= lo < hi, hi - lo >= GAP) ---------- */
  function sliderLo(S, v) { S.lo = Math.max(0, Math.min(v, S.hi - GAP)); return S; }
  function sliderHi(S, v) { S.hi = Math.min(HI_MAX, Math.max(v, S.lo + GAP)); return S; }
  function typedLo(S, v) {
    S.lo = Math.max(0, Math.min(v, LO_MAX));
    if (S.hi <= S.lo) S.hi = S.lo + GAP;
    return S;
  }
  function typedHi(S, v) {
    S.hi = Math.max(GAP, Math.min(v, HI_MAX));
    if (S.lo >= S.hi) S.lo = Math.max(0, S.hi - GAP);
    return S;
  }
  // "Highlight ±250 ft" around a reading, snapped to 50 ft.
  function matchRange(ft) {
    const c = Math.round(ft / 50) * 50;
    const lo = Math.max(0, Math.min(LO_MAX, c - 250));
    const hi = Math.max(lo + GAP, Math.min(HI_MAX, c + 250));
    return { lo, hi };
  }

  /* ---------- colour classes ---------- */
  function rampAt(ft) {
    if (!(ft > RAMP[0][0])) return RAMP[0][1].slice();
    for (let k = 1; k < RAMP.length; k++) {
      if (ft <= RAMP[k][0]) {
        const [a, ca] = RAMP[k - 1], [b, cb] = RAMP[k], t = (ft - a) / (b - a);
        return ca.map((v, j) => Math.round(v + (cb[j] - v) * t));
      }
    }
    return RAMP[RAMP.length - 1][1].slice();
  }
  function zoneList(w) {
    const n = Math.ceil(ZMAX / w), out = [];
    for (let i = 0; i <= n; i++) out.push({ i, lo: i * w, hi: i < n ? (i + 1) * w : Infinity, rgb: rampAt(i < n ? i * w + w / 2 : ZMAX) });
    return out;
  }
  function zoneLabel(z) { return z.hi === Infinity ? fmt(z.lo) + '+' : fmt(z.lo) + '–' + fmt(z.hi); }

  function pack(r, g, b, a) {
    return ((Math.round(a * 255) << 24) | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r)) >>> 0;
  }
  function unpack(u) { return [u & 255, (u >>> 8) & 255, (u >>> 16) & 255, (u >>> 24) & 255]; }

  // Settings -> lookup table of packed RGBA indexed by (class << 8 | hillshade).
  // Classes. Range: 0 none, 1 in range, 2 in range but too steep, 3 outside. Zones: 1 + 2*zone (+1 when too steep).
  function buildLUT(S, lut) {
    const A = S.strength / 100, relief = S.base === 'relief', cls = [[0, 0, 0, 0]];
    if (S.hl && S.mode === 'range') {
      const c = SW[S.color];
      cls[1] = [c[0], c[1], c[2], A];
      cls[2] = [c[0], c[1], c[2], A * 0.22];
      cls[3] = [6, 9, 12, A * 0.72];
    } else if (S.hl) {
      const Z = zoneList(S.zoneW), off = new Set(S.zonesOff);
      const anyOff = Z.some((z) => off.has(z.i)), allOff = Z.every((z) => off.has(z.i));
      const dim = anyOff && !allOff ? [6, 9, 12, A * 0.6] : [0, 0, 0, 0];
      for (const z of Z) {
        const on = !off.has(z.i);
        cls[1 + 2 * z.i] = on ? [z.rgb[0], z.rgb[1], z.rgb[2], A] : dim;
        cls[2 + 2 * z.i] = on ? [z.rgb[0], z.rgb[1], z.rgb[2], A * 0.22] : dim;
      }
    }
    if (!lut || lut.length < cls.length * 256) lut = new Uint32Array(Math.max(64, cls.length) * 256);
    for (let k = 0; k < cls.length; k++) {
      const h = cls[k] || cls[0], ha = h[3];
      for (let s = 0; s < 256; s++) {
        // Moonlit hillshade: light slopes add white, shadowed slopes add black. Flat ground (0.707) adds nothing.
        let bc = 0, ba = 0;
        if (relief) {
          const v = s / 255;
          if (v >= 0.7071) { bc = 255; ba = Math.min(1, (v - 0.7071) / 0.2929) * 0.5; }
          else { ba = Math.min(1, (0.7071 - v) / 0.7071) * 0.62; }
        }
        const oa = ha + ba * (1 - ha);
        if (oa <= 0) { lut[(k << 8) | s] = 0; continue; }
        const w = ba * (1 - ha);
        lut[(k << 8) | s] = pack((h[0] * ha + bc * w) / oa, (h[1] * ha + bc * w) / oa, (h[2] * ha + bc * w) / oa, oa);
      }
    }
    return lut;
  }

  // Colour class of one DEM pixel; mirrors the inner loop of renderOverlay.
  function classify(eFt, slope, S) {
    if (!S.hl || !(eFt > -2000)) return 0;
    const steep = S.slope > 0 && slope > S.slope;
    if (S.mode === 'range') return eFt < S.lo || eFt > S.hi ? 3 : (steep ? 2 : 1);
    const nz = Math.ceil(ZMAX / S.zoneW);
    let b = Math.floor(eFt / S.zoneW);
    b = b < 0 ? 0 : (b > nz ? nz : b);
    return 1 + 2 * b + (steep ? 1 : 0);
  }

  // Paint the overlay canvas from cached DEM tiles. job maps each canvas column/row to a tile and pixel.
  function renderOverlay(job, S, lut, out) {
    const { W, H, nx, colT, colP, rowT, rowP, tiles } = job;
    const mode = !S.hl ? 0 : (S.mode === 'range' ? 1 : 2);
    const smax = S.slope > 0 ? S.slope : 1e9, lo = S.lo, hi = S.hi, w = S.zoneW, nz = Math.ceil(ZMAX / w);
    for (let j = 0, o = 0; j < H; j++) {
      const tr = rowT[j];
      if (tr < 0) { out.fill(0, o, o + W); o += W; continue; }
      const base = tr * nx, pr = rowP[j] * 256;
      for (let i = 0; i < W; i++, o++) {
        const t = tiles[base + colT[i]];
        if (!t) { out[o] = 0; continue; }
        const idx = pr + colP[i];
        let k = 0;
        if (mode !== 0) {
          const e = t.elev[idx] * FT;
          if (e > -2000) {
            if (mode === 1) k = e < lo || e > hi ? 3 : (t.slope[idx] > smax ? 2 : 1);
            else {
              let b = Math.floor(e / w);
              b = b < 0 ? 0 : (b > nz ? nz : b);
              k = 1 + 2 * b + (t.slope[idx] > smax ? 1 : 0);
            }
          }
        }
        out[o] = lut[(k << 8) | t.shade[idx]];
      }
    }
    return out;
  }

  /* ---------- terrain math ---------- */
  // Terrarium encoding: metres = R*256 + G + B/256 - 32768. px is RGBA bytes.
  function decodeTerrarium(px, n) {
    n = n || (px.length >> 2);
    const elev = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) elev[i] = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768;
    return elev;
  }
  function encodeTerrarium(m) {
    const v = m + 32768, r = Math.floor(v / 256), g = Math.floor(v) - r * 256, b = Math.floor((v - Math.floor(v)) * 256);
    return [r, g, b];
  }

  function tileLat(ty, z) {
    const n = Math.PI - 2 * Math.PI * ty / Math.pow(2, z);
    return Math.atan(Math.sinh(n)) * 180 / Math.PI;
  }
  // Ground metres per DEM pixel at the middle of tile row ty.
  function pixelRes(z, ty) { return 40075016.686 * Math.cos(tileLat(ty + 0.5, z) * Math.PI / 180) / (256 * Math.pow(2, z)); }

  // Horn's 3x3 gradient. gx = dz/d(east), gy = dz/d(south), both in metres per metre.
  function derive(px, z, ty) {
    const N = 65536, elev = decodeTerrarium(px, N), slope = new Uint8Array(N), shade = new Uint8Array(N);
    const res = pixelRes(z, ty);
    const ex = Math.min(8, Math.max(1, Math.pow(1.4, 12 - z)));   // exaggerate relief when zoomed out
    for (let r = 0; r < 256; r++) {
      const r0 = r > 0 ? r - 1 : 0, r2 = r < 255 ? r + 1 : 255, dy = (r2 - r0) * 4 * res;
      const o0 = r0 * 256, o1 = r * 256, o2 = r2 * 256;
      for (let c = 0; c < 256; c++) {
        const c0 = c > 0 ? c - 1 : 0, c2 = c < 255 ? c + 1 : 255, dx = (c2 - c0) * 4 * res;
        const a = elev[o0 + c0], b = elev[o0 + c], cc = elev[o0 + c2], d = elev[o1 + c0], f = elev[o1 + c2];
        const g = elev[o2 + c0], h = elev[o2 + c], k = elev[o2 + c2];
        const gx = (cc + 2 * f + k - a - 2 * d - g) / dx;
        const gy = (g + 2 * h + k - a - 2 * b - cc) / dy;
        const sp = Math.sqrt(gx * gx + gy * gy) * 100;
        slope[o1 + c] = sp > 255 ? 255 : sp;
        const sx = gx * ex, sy = gy * ex;
        const lit = (0.5 * sx + 0.5 * sy + 0.70711) / Math.sqrt(sx * sx + sy * sy + 1);   // sun from NW, 45° up
        shade[o1 + c] = lit <= 0 ? 0 : (lit >= 1 ? 255 : lit * 255);
      }
    }
    return { elev, slope, shade, z, res };
  }

  function gradAt(E, r, c, res) {
    const r0 = r > 0 ? r - 1 : 0, r2 = r < 255 ? r + 1 : 255, c0 = c > 0 ? c - 1 : 0, c2 = c < 255 ? c + 1 : 255;
    const o0 = r0 * 256, o1 = r * 256, o2 = r2 * 256, dx = (c2 - c0) * 4 * res, dy = (r2 - r0) * 4 * res;
    const gx = (E[o0 + c2] + 2 * E[o1 + c2] + E[o2 + c2] - E[o0 + c0] - 2 * E[o1 + c0] - E[o2 + c0]) / dx;
    const gy = (E[o2 + c0] + 2 * E[o2 + c] + E[o2 + c2] - E[o0 + c0] - 2 * E[o0 + c] - E[o0 + c2]) / dy;
    return [gx, gy];
  }

  // Readout at fractional pixel (x, y) inside a derived tile: bilinear elevation, Horn slope, downhill aspect.
  function readPoint(d, x, y) {
    const E = d.elev;
    const u = Math.min(255, Math.max(0, x - 0.5)), v = Math.min(255, Math.max(0, y - 0.5));
    const i0 = Math.floor(u), j0 = Math.floor(v), i1 = Math.min(255, i0 + 1), j1 = Math.min(255, j0 + 1), fx = u - i0, fy = v - j0;
    const m = (E[j0 * 256 + i0] * (1 - fx) + E[j0 * 256 + i1] * fx) * (1 - fy) + (E[j1 * 256 + i0] * (1 - fx) + E[j1 * 256 + i1] * fx) * fy;
    const [gx, gy] = gradAt(E, Math.round(v), Math.round(u), d.res);
    const g = Math.hypot(gx, gy);
    let aspect = Math.atan2(-gx, gy) * 180 / Math.PI;   // downhill direction, degrees clockwise from north
    if (aspect < 0) aspect += 360;
    return { m, ft: m * FT, slope: g * 100, deg: Math.atan(g) * 180 / Math.PI, aspect };
  }

  function aspectName(deg) { return DIRS[((Math.round(deg / 22.5) % 16) + 16) % 16]; }

  /* ---------- text input ---------- */
  function validLatLng(lat, lng) { return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180; }

  // Coordinates as people paste them: "35.6, -83.3", "35.6N 83.3W", "N35.6 W83.3", 35°36'12"N 83°18'7"W.
  // Returns { lat, lng } or null.
  function parseLL(text) {
    const t = String(text == null ? '' : text).trim()
      .replace(/[′’‘`´]/g, "'").replace(/[″“”]/g, '"').replace(/''/g, '"').replace(/[º˚]/g, '°');
    if (!t) return null;
    const plain = /^([-+]?\d{1,2}(?:\.\d+)?)\s*[,\s;]\s*([-+]?\d{1,3}(?:\.\d+)?)$/.exec(t);
    if (plain) {
      const lat = +plain[1], lng = +plain[2];
      return validLatLng(lat, lng) ? { lat, lng } : null;
    }
    const NUM = "([-+]?\\d{1,3}(?:\\.\\d+)?)\\s*°?\\s*(?:(\\d{1,2}(?:\\.\\d+)?)\\s*'\\s*)?(?:(\\d{1,2}(?:\\.\\d+)?)\\s*\"\\s*)?";
    const lead = /^[NSEW]/i.test(t);
    const re = new RegExp(lead ? '([NSEW])\\s*' + NUM : NUM + '([NSEW])?', 'gi');
    const parts = [];
    let m;
    while ((m = re.exec(t)) !== null) {
      if (m[0] === '') { re.lastIndex++; continue; }
      const h = (lead ? m[1] : m[4]) || '', d = lead ? m[2] : m[1], mi = lead ? m[3] : m[2], se = lead ? m[4] : m[3];
      parts.push({ h: h.toUpperCase(), d, mi, se });
    }
    // Nothing but separators may be left over, and there must be exactly two parts.
    const rest = t.replace(re, '').replace(/[\s,;]/g, '');
    if (rest || parts.length !== 2) return null;
    const vals = parts.map((p) => {
      const deg = Number(p.d), min = p.mi === undefined ? 0 : Number(p.mi), sec = p.se === undefined ? 0 : Number(p.se);
      if (min >= 60 || sec >= 60) return null;
      if ((p.mi !== undefined || p.se !== undefined) && !Number.isInteger(deg)) return null;
      let v = Math.abs(deg) + min / 60 + sec / 3600;
      if (deg < 0 || /^-/.test(p.d) || p.h === 'S' || p.h === 'W') v = -v;
      if (/^-/.test(p.d) && (p.h === 'S' || p.h === 'W')) return null;   // "-35S" is contradictory
      return { v, axis: p.h === 'N' || p.h === 'S' ? 'lat' : (p.h === 'E' || p.h === 'W' ? 'lng' : '') };
    });
    if (vals.includes(null)) return null;
    let [a, b] = vals;
    if (a.axis === 'lng' || b.axis === 'lat') [a, b] = [b, a];
    if (a.axis === 'lng' || b.axis === 'lat') return null;   // both the same axis
    const lat = +a.v.toFixed(7), lng = +b.v.toFixed(7);
    return validLatLng(lat, lng) ? { lat, lng } : null;
  }

  // Elevation typed into a box: "1800", "1,800", "1800 ft", "2.5k", "900m" (metres). Returns whole feet or null.
  function parseFt(s) {
    let t = String(s == null ? '' : s).trim().toLowerCase().replace(/[,\s_]/g, '');
    let mult = 1;
    t = t.replace(/(feet|foot|ft|')$/, '');
    if (/(metres|meters|m)$/.test(t)) { mult = FT; t = t.replace(/(metres|meters|m)$/, ''); }
    else if (t.endsWith('k')) { mult = 1000; t = t.slice(0, -1); }
    if (!/^(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
    const v = Math.round(parseFloat(t) * mult);
    return Number.isFinite(v) ? v : null;
  }

  /* ---------- shared links ---------- */
  // #zoom/lat/lon, optionally /lo-hi (an elevation range in feet): #14/35.61234/-83.51234/1800-3000
  function parseHash(hash) {
    const m = /^#(\d{1,2})\/([-+]?\d{1,2}(?:\.\d+)?)\/([-+]?\d{1,3}(?:\.\d+)?)(?:\/(\d{1,5})-(\d{1,5}))?\/?$/.exec(String(hash || ''));
    if (!m) return null;
    const lat = +m[2], lng = +m[3];
    if (!validLatLng(lat, lng)) return null;
    const out = { z: num(+m[1], 4, 17, 14), lat, lng };
    if (m[4] !== undefined) {
      const lo = +m[4], hi = +m[5];
      if (lo <= LO_MAX && hi <= HI_MAX && hi - lo >= GAP) { out.lo = lo; out.hi = hi; }
    }
    return out;
  }
  function formatHash(z, lat, lng, range) {
    let h = '#' + Math.round(z) + '/' + lat.toFixed(5) + '/' + lng.toFixed(5);
    if (range) h += '/' + Math.round(range.lo) + '-' + Math.round(range.hi);
    return h;
  }
  function shareUrl(href, z, lat, lng, range) { return String(href).split('#')[0] + formatHash(z, lat, lng, range); }
  function gmapsUrl(lat, lng) { return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`; }

  /* ---------- readout text ---------- */
  function infoFacts(r, S) {
    const facts = [r.slope < 2 ? 'Flat ground' : `Slope ${Math.round(r.slope)}% (${Math.round(r.deg)}°)`];
    if (r.slope >= 2) facts.push('Faces ' + aspectName(r.aspect));
    if (S.mode === 'range') {
      if (r.ft < S.lo) facts.push(`${fmt(S.lo - r.ft)} ft below your range`);
      else if (r.ft > S.hi) facts.push(`${fmt(r.ft - S.hi)} ft above your range`);
      else facts.push(S.slope && r.slope > S.slope ? 'Right height, steeper than your limit' : 'In your range');
    } else {
      const w = S.zoneW, lo = Math.max(0, Math.floor(r.ft / w) * w);
      facts.push(lo >= ZMAX ? `${fmt(ZMAX)}+ ft zone` : `${fmt(lo)}–${fmt(lo + w)} ft zone`);
    }
    return facts;
  }
  function rangeLabel(S) { return S.hi >= HI_MAX ? `${fmt(S.lo)}+ ft` : `${fmt(S.lo)}–${fmt(S.hi)} ft`; }
  // Text and swatch background for the collapsed sheet.
  function summary(S) {
    let text, swatch;
    if (!S.hl) { swatch = '#3b4954'; text = 'Highlight off'; }
    else if (S.mode === 'range') { swatch = hex(SW[S.color]); text = rangeLabel(S); }
    else {
      const Z = zoneList(S.zoneW), off = new Set(S.zonesOff), on = Z.filter((z) => !off.has(z.i)).length;
      swatch = `linear-gradient(90deg,${hex(Z[1].rgb)},${hex(Z[Math.floor(Z.length / 2)].rgb)},${hex(Z[Z.length - 1].rgb)})`;
      text = `${fmt(S.zoneW)}-ft zones · ${on} of ${Z.length} on`;
    }
    if (S.hl && S.slope) text += ` · ≤ ${S.slope}% slope`;
    return { text, swatch };
  }

  /* ---------- place search (OpenStreetMap Nominatim) ---------- */
  function nominatimUrl(text, box) {
    const vb = box ? '&viewbox=' + box.map((v) => (+v).toFixed(3)).join(',') : '';
    return 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=us' + vb + '&q=' + encodeURIComponent(String(text).trim());
  }
  function parseNominatim(list) {
    if (!Array.isArray(list)) return [];
    return list.map((r) => {
      const lat = Number(r && r.lat), lon = Number(r && r.lon);
      const bb = r && Array.isArray(r.boundingbox) ? r.boundingbox.map(Number) : null;
      return { label: String((r && r.display_name) || ''), lat, lon, bb: bb && bb.length === 4 && bb.every(Number.isFinite) ? bb : null };
    }).filter((r) => r.label && validLatLng(r.lat, r.lon));
  }

  /* ---------- homes and land for sale (link-outs, no listings data of our own) ---------- */
  // The page has no listings feed: these build searches on the listing sites, filtered to the map area.
  const PROP_KEY = 'altitude-estate:prop:v1';
  const PTYPES = [['any', 'Any'], ['house', 'Houses'], ['land', 'Land']];
  const PRICES = [0, 50000, 100000, 150000, 200000, 250000, 300000, 400000, 500000, 750000, 1000000, 1500000, 2000000];
  const ROOMS = [0, 1, 2, 3, 4, 5];
  const ACRES = [0, 1, 2, 5, 10, 20, 40, 80];
  const SQFT_PER_ACRE = 43560;
  const PDEF = Object.freeze({ type: 'any', pmin: 0, pmax: 0, beds: 0, baths: 0, acres: 0 });

  // Stored filters -> valid filters. 0 means "no limit"; a max at or below the min is dropped.
  function sanitizeProp(raw) {
    const f = Object.assign({}, PDEF, raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
    const pick = (v, list) => (list.includes(v) ? v : 0);
    if (!PTYPES.some(([k]) => k === f.type)) f.type = PDEF.type;
    f.pmin = pick(f.pmin, PRICES); f.pmax = pick(f.pmax, PRICES);
    if (f.pmax && f.pmax <= f.pmin) f.pmax = 0;
    f.beds = pick(f.beds, ROOMS); f.baths = pick(f.baths, ROOMS); f.acres = pick(f.acres, ACRES);
    if (f.type === 'land') { f.beds = 0; f.baths = 0; }
    return { type: f.type, pmin: f.pmin, pmax: f.pmax, beds: f.beds, baths: f.baths, acres: f.acres };
  }

  const money = (n) => (n >= 1e6 ? '$' + (n / 1e6).toString().replace(/\.0$/, '') + 'M' : '$' + Math.round(n / 1000) + 'k');
  function propLabel(f) {
    f = sanitizeProp(f);
    const bits = [f.type === 'house' ? 'Houses' : f.type === 'land' ? 'Land' : 'Homes and land'];
    if (f.pmin && f.pmax) bits.push(money(f.pmin) + '–' + money(f.pmax));
    else if (f.pmin) bits.push(money(f.pmin) + '+');
    else if (f.pmax) bits.push('up to ' + money(f.pmax));
    if (f.beds) bits.push(f.beds + '+ bd');
    if (f.baths) bits.push(f.baths + '+ ba');
    if (f.acres) bits.push(f.acres + '+ ac');
    return bits.join(' · ');
  }

  // Zillow search over a map box: b = { west, east, south, north } in degrees, z = map zoom.
  function zillowUrl(b, z, f) {
    f = sanitizeProp(f);
    const fs = {};
    if (f.pmin || f.pmax) { fs.price = {}; if (f.pmin) fs.price.min = f.pmin; if (f.pmax) fs.price.max = f.pmax; }
    if (f.beds) fs.beds = { min: f.beds };
    if (f.baths) fs.baths = { min: f.baths };
    if (f.acres) fs.lot = { min: f.acres * SQFT_PER_ACRE };
    const off = (keys) => keys.forEach((k) => { fs[k] = { value: false }; });
    if (f.type === 'house') off(['tow', 'mf', 'con', 'land', 'apa', 'manu']);
    if (f.type === 'land') off(['sf', 'tow', 'mf', 'con', 'apa', 'manu']);
    const r6 = (v) => Math.round(v * 1e6) / 1e6;
    const state = {
      isMapVisible: true, isListVisible: true,
      mapBounds: { west: r6(b.west), east: r6(b.east), south: r6(b.south), north: r6(b.north) },
      mapZoom: Math.round(num(z, 3, 18, 11)), filterState: fs
    };
    return 'https://www.zillow.com/homes/for_sale/?searchQueryState=' + encodeURIComponent(JSON.stringify(state));
  }

  // Nominatim reverse lookup for the map centre, so Realtor.com gets a ZIP or "City_ST".
  function reverseUrl(lat, lng) {
    return 'https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&addressdetails=1&lat=' + (+lat).toFixed(5) + '&lon=' + (+lng).toFixed(5);
  }
  function parseReverse(j) {
    const a = j && typeof j === 'object' && j.address && typeof j.address === 'object' ? j.address : null;
    if (!a || a.country_code !== 'us') return null;
    const iso = String(a['ISO3166-2-lvl4'] || '');
    const st = /^US-[A-Z]{2}$/.test(iso) ? iso.slice(3) : '';
    const zip = /^\d{5}/.test(String(a.postcode || '')) ? String(a.postcode).slice(0, 5) : '';
    const city = String(a.city || a.town || a.village || a.hamlet || a.county || '').trim();
    if (!zip && !(city && st)) return null;
    return { zip, city, st, label: zip ? (city ? city + ', ' + st + ' ' + zip : zip) : city + ', ' + st };
  }
  // Realtor.com takes a ZIP or City_ST in the path; filters are set on their page.
  function realtorUrl(place) {
    if (!place) return null;
    const loc = place.zip || (place.city.replace(/[^A-Za-z0-9 .'-]/g, '').trim().replace(/\s+/g, '-') + '_' + place.st);
    return 'https://www.realtor.com/realestateandhomes-search/' + encodeURIComponent(loc).replace(/%5F/gi, '_');
  }

  /* ---------- property lines: public parcel maps, scored against the elevation band ---------- */
  // Public, keyless county and state parcel services (ArcGIS REST). bbox is [west, south, east, north].
  // Tennessee's statewide layer skips nine counties that keep their own assessment systems. Davidson
  // comes from Metro Nashville's own layer (stacked condo floors left out, so a tower reads as one lot);
  // the other eight have no public keyless layer since the Comptroller took its copy down, so they are
  // listed in PARCEL_GAPS and the app says so there instead of claiming a fault. Fields are null where
  // a layer has no fixed schema, and parcelFields() then guesses from the attribute names.
  const PARCEL_MIN_ZOOM = 14;
  const CELL_Z = 14;            // parcels are fetched and cached per web-map tile at this zoom
  const TN_BOX = [-90.32, 34.98, -81.64, 36.68];
  const TN_FIELDS = { owner: 'OWNER', owner2: 'OWNER2', addr: 'ADDRESS', acres: 'DEEDAC', pid: 'PARCELID', county: 'COUNTY_NAME', link: 'LINK_TPAD' };
  const PARCEL_SOURCES = [
    { id: 'tn', state: 'TN', url: 'https://services1.arcgis.com/YuVBSS7Y1of2Qud1/arcgis/rest/services/Tennessee_Property_Boundaries_Public_Use/FeatureServer/0',
      bbox: TN_BOX, max: 2000, fields: TN_FIELDS, linkHost: 'assessment.cot.tn.gov', credit: 'Tennessee Comptroller of the Treasury' },
    { id: 'tn-davidson', state: 'TN', county: 'Davidson', url: 'https://services2.arcgis.com/HdTo6HJqh92wn4D8/arcgis/rest/services/Parcels_view/FeatureServer/0',
      bbox: [-87.055, 35.968, -86.512, 36.406], max: 1000, where: "FEATURETYPE NOT IN ('Multistory Cond','Multistory Comm')",
      fields: { owner: 'Owner', addr: 'PropAddr', city: 'PropCity', acres: 'Acres', pid: 'STANPAR' },
      credit: 'Metro Nashville Planning Department and Assessor of Property' },
    { id: 'al-limestone', state: 'AL', county: 'Limestone', url: 'https://gis.limestonecounty-al.gov/arcgis/rest/services/Limestone_Parcels/MapServer/0',
      bbox: [-87.27, 34.55, -86.76, 35.01], max: 2000, credit: 'Limestone County, Alabama',
      fields: { owner: 'OwnerName', owner2: 'OwnerName2', addr: 'PropertyAddr1', city: 'PropertyCity', acres: 'CALC_ACRE', pid: 'ParcelNo' } }
  ];
  // Tennessee counties the statewide layer leaves out and no public layer fills (rough boxes).
  const PARCEL_GAPS = Object.freeze([
    ['Hamilton', [-85.476, 34.983, -84.942, 35.459]],
    ['Knox', [-84.269, 35.796, -83.651, 36.187]],
    ['Montgomery', [-87.641, 36.313, -87.113, 36.642]],
    ['Rutherford', [-86.700, 35.618, -86.139, 36.099]],
    ['Shelby', [-90.305, 34.993, -89.633, 35.409]],
    ['Williamson', [-87.215, 35.696, -86.599, 36.054]],
    ['Chester', [-88.843, 35.247, -88.352, 35.592]],
    ['Hickman', [-87.744, 35.609, -87.201, 35.994]]
  ].map(([county, bbox]) => Object.freeze({ county, bbox: Object.freeze(bbox) })));
  const PARCEL_COVERAGE = 'most of Tennessee and Limestone County, Alabama';
  const PARCEL_HOSTS = [...new Set(PARCEL_SOURCES.map((s) => new URL(s.url).origin))];

  const boxHit = (a, b) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
  function parcelSourcesFor(box, list) { return (list || PARCEL_SOURCES).filter((s) => boxHit(s.bbox, box)); }
  // The gap county a point falls in, or ''. Davidson's box overlaps Williamson's and Rutherford's, so a
  // point inside a source's own county box is never a gap.
  function parcelGapAt(lng, lat, gaps, list) {
    const pt = [lng, lat, lng, lat];
    if ((list || PARCEL_SOURCES).some((s) => s.county && boxHit(s.bbox, pt))) return '';
    const g = (gaps || PARCEL_GAPS).find((x) => boxHit(x.bbox, pt));
    return g ? g.county : '';
  }

  // Web-map tile cells (x, y at CELL_Z) covering a lon/lat box, and each cell's own box.
  function lonToTile(lng, z) { return Math.floor((lng + 180) / 360 * Math.pow(2, z)); }
  function latToTile(lat, z) {
    const r = lat * Math.PI / 180;
    return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z));
  }
  function cellsFor(box, z) {
    z = z || CELL_Z;
    const n = Math.pow(2, z), out = [];
    const x0 = lonToTile(box[0], z), x1 = lonToTile(box[2], z), y0 = Math.max(0, latToTile(box[3], z)), y1 = Math.min(n - 1, latToTile(box[1], z));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x, y, z });
    return out;
  }
  function cellBox(c) {
    const n = Math.pow(2, c.z);
    return [c.x / n * 360 - 180, tileLat(c.y + 1, c.z), (c.x + 1) / n * 360 - 180, tileLat(c.y, c.z)];
  }

  function parcelQueryUrl(src, box) {
    const r = (v) => (+v).toFixed(6);
    const fields = src.fields ? [...new Set(Object.values(src.fields))].join(',') : '*';
    return src.url + '/query?' + new URLSearchParams({
      where: src.where || '1=1', geometry: box.map(r).join(','), geometryType: 'esriGeometryEnvelope', inSR: '4326',
      spatialRel: 'esriSpatialRelIntersects', outFields: fields, returnGeometry: 'true', outSR: '4326',
      geometryPrecision: '6', resultRecordCount: String(src.max || 1000), f: 'geojson'
    }).toString();
  }

  // Field names for a layer with no fixed schema: the first attribute whose name fits each role.
  const GUESS = {
    owner: /^(owner|owner_?name|owner1|own_?name|ownername1)$/i,
    owner2: /^(owner2|owner_?name2|ownername2)$/i,
    addr: /^(prop(erty)?_?addr(ess)?1?|propaddr|situs(_?addr(ess)?)?|address|loc_?addr(ess)?|location)$/i,
    acres: /^(deed_?ac(res)?|calc_?acres?|calcacres|acres|acreage|gis_?acres|ac)$/i,
    pid: /^(parcel_?id|parcelno|parcel_?num(ber)?|pin|stanpar|apn|gislink)$/i,
    county: /^(county|county_?name)$/i
  };
  function parcelFields(props, fixed) {
    if (fixed) return fixed;
    const keys = Object.keys(props || {}), out = {};
    for (const [role, re] of Object.entries(GUESS)) { const k = keys.find((n) => re.test(n)); if (k) out[role] = k; }
    return out;
  }
  function cleanText(v, max) {
    if (v === null || v === undefined) return '';
    const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > (max || 80) ? s.slice(0, (max || 80) - 1) + '…' : s;
  }
  // Tennessee writes street addresses number-last ("DUNCAN LN 419"); put the number first.
  function tidyAddress(s) {
    s = cleanText(s);
    const m = /^(.*[A-Z].*?)\s+(\d+[A-Z]?)$/i.exec(s);
    return m && !/^\d/.test(s) ? m[2] + ' ' + m[1] : s;
  }
  // Only an https link to the source's own assessor site is kept.
  function safeLink(u, host) {
    if (!host || typeof u !== 'string') return '';
    try {
      const url = new URL(u.trim());
      return url.protocol === 'https:' && url.hostname === host && !url.username && !url.password ? url.href : '';
    } catch (e) { return ''; }
  }

  function ringArea(r) {
    let a = 0;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]);
    return Math.abs(a / 2);
  }
  // Acres of polygons (each [outer, ...holes]) in lon/lat, by a local equirectangular projection.
  function polysAcres(polys, lat) {
    const k = Math.pow(6371008.8 * Math.PI / 180, 2) * Math.cos(lat * Math.PI / 180);
    let deg2 = 0;
    for (const p of polys) { deg2 += ringArea(p[0]); for (let i = 1; i < p.length; i++) deg2 -= ringArea(p[i]); }
    return Math.max(0, deg2) * k / 4046.8564224;
  }
  // Even-odd test over every ring of every polygon (holes included).
  function inParcel(lng, lat, p) {
    if (lng < p.bbox[0] || lng > p.bbox[2] || lat < p.bbox[1] || lat > p.bbox[3]) return false;
    let inside = false;
    for (const poly of p.polys) for (const r of poly) {
      for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
        if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  }

  function normParcel(f, src) {
    const g = f && f.geometry;
    if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return null;
    const polys = (g.type === 'Polygon' ? [g.coordinates] : g.coordinates)
      .map((p) => (Array.isArray(p) ? p : []).filter((r) => Array.isArray(r) && r.length >= 4 && r.every((pt) => Array.isArray(pt) && validLatLng(+pt[1], +pt[0])))
        .map((r) => r.map((pt) => [+pt[0], +pt[1]])))
      .filter((p) => p.length);
    if (!polys.length) return null;
    const bbox = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of polys) for (const [x, y] of p[0]) {
      if (x < bbox[0]) bbox[0] = x;
      if (y < bbox[1]) bbox[1] = y;
      if (x > bbox[2]) bbox[2] = x;
      if (y > bbox[3]) bbox[3] = y;
    }
    const a = f.properties || {}, F = parcelFields(a, src.fields), get = (role, max) => (F[role] ? cleanText(a[F[role]], max) : '');
    const owners = [get('owner'), get('owner2')].filter(Boolean);
    let acres = F.acres ? parseFloat(a[F.acres]) : NaN;
    const calc = polysAcres(polys, (bbox[1] + bbox[3]) / 2);
    if (!(acres > 0 && acres < 1e6)) acres = calc;
    const pid = get('pid', 40);
    const city = get('city', 40);
    let addr = tidyAddress(get('addr'));
    if (addr && city) addr += ', ' + city;
    return {
      key: src.id + ':' + (pid || (f.id !== undefined ? f.id : a.OBJECTID !== undefined ? a.OBJECTID : bbox.map((v) => v.toFixed(6)).join(','))),
      src: src.id, state: src.state || '', owner: owners.join(' & '), addr, acres, pid,
      county: get('county', 30) || src.county || '', link: F.link ? safeLink(a[F.link], src.linkHost) : '',
      polys, bbox
    };
  }

  // A layer's GeoJSON answer -> parcels, plus whether the layer held back more than it sent.
  function parseParcels(j, src) {
    if (!j || typeof j !== 'object') throw new Error('not JSON');
    if (j.error) throw new Error('parcel service: ' + cleanText(j.error.message || j.error.code || 'error'));
    const more = !!(j.exceededTransferLimit || (j.properties && j.properties.exceededTransferLimit));
    const list = (Array.isArray(j.features) ? j.features : []).map((f) => normParcel(f, src)).filter(Boolean);
    return { list, more };
  }

  // Up to n points spread over the parcel, for reading the elevation it covers.
  function parcelSamples(p, n) {
    n = n || 120;
    const [w, s, e, nn] = p.bbox, cos = Math.cos((s + nn) / 2 * Math.PI / 180);
    const wm = Math.max(1e-9, (e - w) * cos), hm = Math.max(1e-9, nn - s);
    const step = Math.sqrt(wm * hm / n), cols = Math.max(1, Math.round(wm / step)), rows = Math.max(1, Math.round(hm / step));
    const out = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = w + (c + 0.5) / cols * (e - w), y = s + (r + 0.5) / rows * (nn - s);
      if (inParcel(x, y, p)) out.push([x, y]);
    }
    if (!out.length) {   // a sliver thinner than the grid: fall back to its vertices
      const ring = p.polys[0][0];
      for (let i = 0; i < ring.length - 1 && out.length < 8; i += Math.max(1, Math.floor(ring.length / 8))) out.push(ring[i]);
    }
    return out;
  }

  // How much of a parcel's sampled ground the current highlight lights up. elev in feet, slope in %.
  function parcelBand(elev, slope, S) {
    const n = elev ? elev.length : 0;
    if (!n) return null;
    let lo = Infinity, hi = -Infinity, hit = 0, good = 0;
    const off = new Set(S.zonesOff);
    for (let i = 0; i < n; i++) {
      const e = elev[i];
      if (!(e > -2000)) continue;
      good++;
      if (e < lo) lo = e;
      if (e > hi) hi = e;
      const k = classify(e, slope[i], S);
      if (S.mode === 'range' ? k === 1 : (k > 0 && k % 2 === 1 && !off.has((k - 1) / 2))) hit++;
    }
    if (!good) return null;
    return { share: S.hl ? hit / good : null, lo, hi, n: good };
  }
  function parcelTier(b) {
    if (!b || b.share === null) return 'plain';
    return b.share >= 0.5 ? 'in' : b.share > 0 ? 'part' : 'out';
  }
  function parcelFacts(p, b, S) {
    const out = [];
    if (p.acres > 0) out.push((p.acres >= 10 ? Math.round(p.acres) : p.acres >= 1 ? p.acres.toFixed(1) : p.acres.toFixed(2)) + ' acres');
    if (b) {
      out.push(Math.round(b.hi - b.lo) < 20 ? 'About ' + fmt(b.lo) + ' ft' : fmt(b.lo) + '–' + fmt(b.hi) + ' ft');
      if (b.share !== null) out.push(Math.round(b.share * 100) + '% ' + (S.mode === 'range' ? 'in your range' : 'in the zones you picked'));
    }
    if (p.county) out.push(p.county + (/county$/i.test(p.county) ? '' : ' County') + (p.state ? ', ' + p.state : ''));
    return out;
  }
  // Zillow, framed on one parcel: any listing on that lot shows up there.
  function parcelZillowUrl(p, f) {
    const [w, s, e, n] = p.bbox, dx = Math.max(0.0015, (e - w) * 0.15), dy = Math.max(0.0012, (n - s) * 0.15);
    return zillowUrl({ west: w - dx, east: e + dx, south: s - dy, north: n + dy }, 17, f);
  }

  /* ---------- map features (overlays) ---------- */
  // Free public map services drawn over the elevation colours, toggled in the layers menu. An 'export'
  // layer is an ArcGIS MapServer drawn on request, one image per 256-px web-map tile; a 'tile' layer is a
  // cached tile service. z orders them on the map (fills underneath, lines on top). minZoom is where a
  // service starts to draw: FEMA's flood zones only draw at street scale (1:36,000 and closer).
  const WEB_MERC = 20037508.342789244;   // half the width of the web-Mercator world, in metres
  const OVERLAYS = Object.freeze([
    { id: 'states', label: 'State lines', kind: 'export', z: 7, minZoom: 4,
      url: 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer',
      layers: [0, 2, 4, 6, 8, 10, 12, 14], attr: '<a href="https://tigerweb.geo.census.gov/">U.S. Census Bureau TIGERweb</a>' },
    { id: 'counties', label: 'County lines', kind: 'export', z: 6, minZoom: 6,
      url: 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer',
      layers: [1, 3, 5, 7, 9, 11, 13], attr: '<a href="https://tigerweb.geo.census.gov/">U.S. Census Bureau TIGERweb</a>' },
    { id: 'water', label: 'Lakes, rivers and streams', kind: 'tile', z: 4, minZoom: 4, maxNativeZoom: 16,
      url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSHydroCached/MapServer/tile/{z}/{y}/{x}',
      attr: '<a href="https://www.usgs.gov/national-hydrography">USGS National Hydrography Dataset</a>' },
    { id: 'faults', label: 'Fault lines', kind: 'export', z: 5, minZoom: 4,
      url: 'https://earthquake.usgs.gov/arcgis/rest/services/haz/Qfaults/MapServer',
      layers: [21, 22], attr: '<a href="https://www.usgs.gov/programs/earthquake-hazards/faults">USGS Quaternary Fault and Fold Database</a>' },
    { id: 'forests', label: 'National forests', kind: 'export', z: 3, minZoom: 4,
      url: 'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_ForestSystemBoundaries_01/MapServer',
      layers: [0, 1], attr: '<a href="https://data.fs.usda.gov/geodata/edw/datasets.php">USDA Forest Service</a>' },
    { id: 'public', label: 'Parks and public land', kind: 'tile', z: 1, minZoom: 4, maxZoom: 11, maxNativeZoom: 9, opacity: 0.5,
      url: 'https://services.arcgis.com/v01gqwM5QqNysAAi/ArcGIS/rest/services/PADUS3_0Manager_Type/MapServer/tile/{z}/{y}/{x}',
      attr: '<a href="https://www.usgs.gov/programs/gap-analysis-project/science/pad-us-data-overview">USGS PAD-US 3.0</a>' },
    { id: 'flood', label: 'FEMA flood zones', kind: 'export', z: 2, minZoom: 14, oversample: 2, opacity: 0.55,
      url: 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer',
      layers: [28], attr: '<a href="https://www.fema.gov/flood-maps/national-flood-hazard-layer">FEMA National Flood Hazard Layer</a>' }
  ].map(Object.freeze));
  const OVERLAY_IDS = OVERLAYS.map((o) => o.id);
  // Every host the overlays load images from; build.py must allow each in img-src (a unit test checks).
  const OVERLAY_HOSTS = Object.freeze([...new Set(OVERLAYS.map((o) => new URL(o.url).origin))]);

  function overlayById(id) { return OVERLAYS.find((o) => o.id === id) || null; }

  // A web-map tile -> its box in web-Mercator metres [xmin, ymin, xmax, ymax].
  function tileBox3857(x, y, z) {
    const size = 2 * WEB_MERC / Math.pow(2, z);
    const xmin = -WEB_MERC + x * size, ymax = WEB_MERC - y * size;
    return [xmin, ymax - size, xmin + size, ymax];
  }

  // The image for one tile of an overlay. scale 2 asks a drawn service for a 512-px image at 192 dpi, so
  // lines stay the same width on screen but sharp on high-density displays. oversample 2 doubles the pixels
  // at the same dpi, which halves the map scale the service draws at: FEMA's flood layer stops drawing just
  // past 1:36,000, and a zoom-14 tile at 256 px sits right on that line, so rounding blanked some tiles.
  function overlayTileUrl(o, x, y, z, scale) {
    if (o.kind === 'tile') return o.url.replace('{z}', z).replace('{y}', y).replace('{x}', x);
    const dpi = scale >= 2 ? 192 : 96, px = (dpi / 96) * 256 * (o.oversample || 1);
    const box = tileBox3857(x, y, z).map((v) => v.toFixed(2)).join(',');
    return o.url + '/export?bbox=' + box + '&bboxSR=3857&imageSR=3857&size=' + px + ',' + px +
      (px === 256 ? '' : '&dpi=' + dpi) + '&format=png32&transparent=true&layers=show:' + o.layers.join(',') + '&f=image';
  }

  // "Zoom in to see property lines and flood zones." / "Zoom out to see parks and public land."
  function zoomHint(verb, names) {
    const n = (names || []).filter(Boolean).map((t) => String(t).replace(/^FEMA /, '').replace(/^./, (c) => c.toLowerCase()));
    if (!n.length) return '';
    return 'Zoom ' + verb + ' to see ' + (n.length === 1 ? n[0] : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1]) + '.';
  }
  function zoomInHint(names) { return zoomHint('in', names); }
  function zoomOutHint(names) { return zoomHint('out', names); }

  // Overlays that are on but can't draw at this zoom: flood zones below street zoom, public land close in.
  function overlaysHidden(ov, z) {
    return (ov || []).map(overlayById).filter((o) => o && (z < o.minZoom || z > (o.maxZoom || Infinity)));
  }

  return {
    FT, ZMAX, LO_MAX, HI_MAX, GAP, STORE, SW, RAMP, PRESETS, SLOPES, ZW, BASES, DIRS, DEF,
    fmt, hex, num, sanitize, sliderLo, sliderHi, typedLo, typedHi, matchRange,
    rampAt, zoneList, zoneLabel, pack, unpack, buildLUT, classify, renderOverlay,
    decodeTerrarium, encodeTerrarium, tileLat, pixelRes, derive, gradAt, readPoint, aspectName,
    validLatLng, parseLL, parseFt, parseHash, formatHash, shareUrl, gmapsUrl,
    infoFacts, rangeLabel, summary, nominatimUrl, parseNominatim,
    PROP_KEY, PTYPES, PRICES, ROOMS, ACRES, PDEF, sanitizeProp, propLabel, money, zillowUrl, reverseUrl, parseReverse, realtorUrl,
    PARCEL_MIN_ZOOM, CELL_Z, PARCEL_SOURCES, PARCEL_COVERAGE, PARCEL_HOSTS, PARCEL_GAPS, parcelSourcesFor, parcelGapAt, cellsFor, cellBox, parcelQueryUrl,
    parcelFields, cleanText, tidyAddress, safeLink, polysAcres, inParcel, normParcel, parseParcels, parcelSamples, parcelBand,
    parcelTier, parcelFacts, parcelZillowUrl,
    OVERLAYS, OVERLAY_IDS, OVERLAY_HOSTS, overlayById, tileBox3857, overlayTileUrl, overlaysHidden, zoomInHint, zoomOutHint
  };
});
