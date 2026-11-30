/*! Altitude Estate | Copyright (C) 2026 Porter Tech LLC | SPDX-License-Identifier: AGPL-3.0-or-later
    Source: https://github.com/PorterTechnologies/AltitudeEstate */
(() => {
  'use strict';

  /* ---------- config (window.AE_CONFIG overrides; the local test harness uses it) ---------- */
  const CFG = Object.assign({
    demUrl: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
    demMaxZoom: 15,
    home: [35.75, -84.6],
    homeZoom: 7
  }, window.AE_CONFIG || {});

  const FT = 3.28084;            // feet per meter
  const ZMAX = 7000;             // top of the slider and zone scale, in feet
  const STORE = 'altitude-estate:v1';
  const $ = (id) => document.getElementById(id);
  const fmt = (n) => Math.round(n).toLocaleString('en-US');
  const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');

  const SW = { magenta: [255, 79, 184], cyan: [34, 211, 238], gold: [255, 206, 61] };
  // Hypsometric tints, ft -> rgb: valley green, foothill olive, sand, tan, brown, mauve, snow.
  const RAMP = [[0, [46, 125, 80]], [1000, [84, 158, 78]], [2000, [163, 199, 92]], [3000, [229, 212, 124]],
    [4000, [222, 160, 84]], [5000, [189, 110, 64]], [6000, [152, 98, 108]], [7000, [238, 238, 242]]];
  const PRESETS = [[0, 1000, 'Under 1k'], [1000, 2000, '1–2k'], [2000, 3000, '2–3k'], [3000, 4000, '3–4k'], [4000, 7000, '4k+']];
  const SLOPES = [[0, 'Any'], [30, '≤ 30%'], [20, '≤ 20%'], [15, '≤ 15%'], [10, '≤ 10%'], [5, '≤ 5%']];
  const ZW = [250, 500, 1000];
  const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  const DEF = { mode: 'range', lo: 1800, hi: 3000, color: 'magenta', zoneW: 500, zonesOff: [], slope: 0,
    strength: 55, base: 'relief', labels: true, hl: true, view: null };

  /* ---------- settings: remembered in this browser only ---------- */
  function num(v, lo, hi, d) { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }
  let firstRun = false;
  const S = (() => {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { s = null; }
    if (!s || typeof s !== 'object') { firstRun = true; s = {}; }
    s = Object.assign({}, DEF, s);
    if (!SW[s.color]) s.color = DEF.color;
    if (!ZW.includes(s.zoneW)) s.zoneW = DEF.zoneW;
    if (!Array.isArray(s.zonesOff)) s.zonesOff = [];
    if (s.mode !== 'range' && s.mode !== 'zones') s.mode = DEF.mode;
    if (!['relief', 'topo', 'sat'].includes(s.base)) s.base = DEF.base;
    s.lo = num(s.lo, 0, 29000, DEF.lo);
    s.hi = num(s.hi, 50, 29050, DEF.hi);
    if (s.hi <= s.lo) s.hi = s.lo + 50;
    if (!SLOPES.some(([v]) => v === s.slope)) s.slope = 0;
    s.strength = num(s.strength, 20, 90, DEF.strength);
    s.hl = s.hl !== false;
    s.labels = s.labels !== false;
    return s;
  })();
  let saveT = 0;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { /* storage blocked */ } }, 250);
  }

  /* ---------- colour classes: settings -> lookup table of packed RGBA per (class, hillshade) ---------- */
  function rampAt(ft) {
    if (ft <= RAMP[0][0]) return RAMP[0][1].slice();
    for (let k = 1; k < RAMP.length; k++) {
      if (ft <= RAMP[k][0]) {
        const [a, ca] = RAMP[k - 1], [b, cb] = RAMP[k], t = (ft - a) / (b - a);
        return ca.map((v, j) => Math.round(v + (cb[j] - v) * t));
      }
    }
    return RAMP[RAMP.length - 1][1].slice();
  }
  function zoneList() {
    const w = S.zoneW, n = Math.ceil(ZMAX / w), out = [];
    for (let i = 0; i <= n; i++) out.push({ i, lo: i * w, hi: i < n ? (i + 1) * w : Infinity, rgb: rampAt(i < n ? i * w + w / 2 : ZMAX) });
    return out;
  }

  let LUT = new Uint32Array(64 * 256);
  function pack(r, g, b, a) {
    return ((Math.round(a * 255) << 24) | (Math.round(b) << 16) | (Math.round(g) << 8) | Math.round(r)) >>> 0;
  }
  // Classes. Range: 0 none, 1 in range, 2 in range but too steep, 3 outside.
  // Zones: 1 + 2*zone (+1 when too steep).
  function buildLUT() {
    const A = S.strength / 100, relief = S.base === 'relief', cls = [[0, 0, 0, 0]];
    if (S.hl && S.mode === 'range') {
      const c = SW[S.color];
      cls[1] = [c[0], c[1], c[2], A];
      cls[2] = [c[0], c[1], c[2], A * 0.22];
      cls[3] = [6, 9, 12, A * 0.72];
    } else if (S.hl) {
      const Z = zoneList(), off = new Set(S.zonesOff);
      const anyOff = Z.some((z) => off.has(z.i)), allOff = Z.every((z) => off.has(z.i));
      const dim = anyOff && !allOff ? [6, 9, 12, A * 0.6] : [0, 0, 0, 0];
      for (const z of Z) {
        const on = !off.has(z.i);
        cls[1 + 2 * z.i] = on ? [z.rgb[0], z.rgb[1], z.rgb[2], A] : dim;
        cls[2 + 2 * z.i] = on ? [z.rgb[0], z.rgb[1], z.rgb[2], A * 0.22] : dim;
      }
    }
    if (LUT.length < cls.length * 256) LUT = new Uint32Array(cls.length * 256);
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
        if (oa <= 0) { LUT[(k << 8) | s] = 0; continue; }
        const w = ba * (1 - ha);
        LUT[(k << 8) | s] = pack((h[0] * ha + bc * w) / oa, (h[1] * ha + bc * w) / oa, (h[2] * ha + bc * w) / oa, oa);
      }
    }
  }

  /* ---------- elevation tiles: fetch, decode (terrarium), derive slope + hillshade ---------- */
  const cache = new Map();
  const MAXC = 96;
  let pending = 0, okCount = 0, failCount = 0;

  function getDem(z, x, y) {
    const n = 1 << z;
    if (y < 0 || y >= n) return Promise.reject(new Error('outside map'));
    x = ((x % n) + n) % n;
    const k = z + '/' + x + '/' + y;
    let p = cache.get(k);
    if (p) { cache.delete(k); cache.set(k, p); return p; }
    p = loadDem(z, x, y);
    cache.set(k, p);
    p.catch(() => { if (cache.get(k) === p) cache.delete(k); });
    while (cache.size > MAXC) cache.delete(cache.keys().next().value);
    return p;
  }

  async function loadDem(z, x, y) {
    pending++; showLoading();
    try {
      const url = CFG.demUrl.replace('{z}', z).replace('{x}', x).replace('{y}', y);
      const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const px = await decodePng(await res.blob());
      const d = derive(px, z, y);
      okCount++;
      return d;
    } catch (err) {
      failCount++; warnIfDead();
      throw err;
    } finally {
      pending--; showLoading();
    }
  }

  let scratch = null, sctx = null;
  async function decodePng(blob) {
    let img = null;
    if (typeof createImageBitmap === 'function') {
      try { img = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch (e) { img = null; }
    }
    if (!img) {
      img = await new Promise((resolve, reject) => {
        const u = URL.createObjectURL(blob), im = new Image();
        im.onload = () => { URL.revokeObjectURL(u); resolve(im); };
        im.onerror = () => { URL.revokeObjectURL(u); reject(new Error('decode failed')); };
        im.src = u;
      });
    }
    if (!scratch) {
      scratch = document.createElement('canvas');
      scratch.width = scratch.height = 256;
      sctx = scratch.getContext('2d', { willReadFrequently: true });
    }
    sctx.clearRect(0, 0, 256, 256);
    sctx.drawImage(img, 0, 0, 256, 256);
    if (img.close) img.close();
    return sctx.getImageData(0, 0, 256, 256).data;
  }

  function tileLat(ty, z) {
    const n = Math.PI - 2 * Math.PI * ty / Math.pow(2, z);
    return Math.atan(Math.sinh(n)) * 180 / Math.PI;
  }

  // Horn's 3x3 gradient. gx = dz/d(east), gy = dz/d(south), both in metres per metre.
  function derive(px, z, ty) {
    const N = 65536, elev = new Float32Array(N), slope = new Uint8Array(N), shade = new Uint8Array(N);
    for (let i = 0, j = 0; i < N; i++, j += 4) elev[i] = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768;
    const res = 40075016.686 * Math.cos(tileLat(ty + 0.5, z) * Math.PI / 180) / (256 * Math.pow(2, z));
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

  // Point readout always uses the most detailed tiles, whatever the map zoom.
  async function queryPoint(ll) {
    const z = CFG.demMaxZoom, p = map.project(ll, z), tx = Math.floor(p.x / 256), ty = Math.floor(p.y / 256);
    const d = await getDem(z, tx, ty), E = d.elev;
    const u = Math.min(255, Math.max(0, p.x - tx * 256 - 0.5)), v = Math.min(255, Math.max(0, p.y - ty * 256 - 0.5));
    const i0 = Math.floor(u), j0 = Math.floor(v), i1 = Math.min(255, i0 + 1), j1 = Math.min(255, j0 + 1), fx = u - i0, fy = v - j0;
    const m = (E[j0 * 256 + i0] * (1 - fx) + E[j0 * 256 + i1] * fx) * (1 - fy) + (E[j1 * 256 + i0] * (1 - fx) + E[j1 * 256 + i1] * fx) * fy;
    const [gx, gy] = gradAt(E, Math.round(v), Math.round(u), d.res);
    const g = Math.hypot(gx, gy);
    let aspect = Math.atan2(-gx, gy) * 180 / Math.PI;   // downhill direction, degrees clockwise from north
    if (aspect < 0) aspect += 360;
    return { m, ft: m * FT, slope: g * 100, deg: Math.atan(g) * 180 / Math.PI, aspect };
  }

  /* ---------- map and layers ---------- */
  // Fractional-DPR phones (a Pixel 8 is 2.625x) show hairline seams between base-map tiles; overlap them by 1px.
  // (Only the base and label tiles: the elevation overlay is a single canvas, so it has no seams.)
  const initTile = L.GridLayer.prototype._initTile;
  L.TileLayer.include({
    _initTile(tile) {
      initTile.call(this, tile);
      const s = this.getTileSize();
      tile.style.width = (s.x + 1) + 'px';
      tile.style.height = (s.y + 1) + 'px';
    }
  });
  const map = L.map('map', { zoomControl: false, minZoom: 4, maxZoom: 17, worldCopyJump: true });
  map.attributionControl.setPrefix(false);
  if (window.matchMedia('(pointer: fine)').matches) L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.createPane('terrain').style.zIndex = 250;
  const labelPane = map.createPane('labels');
  labelPane.style.zIndex = 380;
  labelPane.style.pointerEvents = 'none';

  // CARTO's dark base map and place names need a free key, injected at build time from the CARTO_KEY
  // repository secret. Without one, the relief view shows shaded terrain alone and place names are hidden.
  const BUILT_CARTO_KEY = '__CARTO_KEY__';
  const cartoKey = CFG.cartoKey || (BUILT_CARTO_KEY.indexOf('__') === 0 ? '' : BUILT_CARTO_KEY);
  const cartoUrl = (style) => 'https://basemaps.cartocdn.com/rastertiles/' + style + '/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(cartoKey);
  const CARTO = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
  const USGS = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';
  const BASES = {
    relief: cartoKey ? L.tileLayer(cartoUrl('dark_nolabels'), { maxNativeZoom: 19, attribution: CARTO }) : null,
    topo: L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, attribution: USGS }),
    sat: L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, attribution: USGS })
  };
  const labels = cartoKey ? L.tileLayer(cartoUrl('dark_only_labels'), { pane: 'labels', maxNativeZoom: 19, attribution: CARTO }) : null;

  /* Elevation overlay: one canvas covering the view plus a margin, drawn from the cached DEM tiles.
     A single canvas has no tile seams, and recolouring it on a slider drag is one pass over the pixels. */
  const PAD = 192;
  const TerrainLayer = L.Layer.extend({
    options: { pane: 'terrain', attribution: 'Elevation: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a>' },
    onAdd() {
      this._cv = L.DomUtil.create('canvas', 'leaflet-zoom-animated');
      this._ctx = this._cv.getContext('2d');
      this.getPane().appendChild(this._cv);
      this._gen = 0;
      this._update();
    },
    onRemove() {
      L.DomUtil.remove(this._cv);
      this._cv = null;
      this._job = null;
    },
    getEvents() {
      const ev = { moveend: this._update, viewreset: this._update, resize: this._update, zoom: this._onZoom };
      if (this._map.options.zoomAnimation && L.Browser.any3d) ev.zoomanim = this._animateZoom;
      return ev;
    },
    // During pinch and animated zoom, stretch the last drawing; redraw properly on moveend.
    _onZoom() {
      const j = this._job;
      if (j && this._cv) L.DomUtil.setTransform(this._cv, this._map.latLngToLayerPoint(j.nw), this._map.getZoomScale(this._map.getZoom(), j.zoom));
    },
    _animateZoom(e) {
      const j = this._job;
      if (j && this._cv) L.DomUtil.setTransform(this._cv, this._map._latLngToNewLayerPoint(j.nw, e.zoom, e.center), this._map.getZoomScale(e.zoom, j.zoom));
    },
    _update() {
      const map = this._map;
      if (!map || !this._cv) return;
      const size = map.getSize(), W = size.x + 2 * PAD, H = size.y + 2 * PAD, zoom = map.getZoom();
      const tl = map.containerPointToLayerPoint([-PAD, -PAD]).round();
      const origin = tl.add(map.getPixelOrigin());              // world pixel of canvas (0,0)
      const dz = Math.max(0, Math.min(CFG.demMaxZoom, Math.round(zoom)));
      const s = Math.pow(2, zoom - dz), n = 1 << dz;            // screen px per DEM px
      const colT = new Int32Array(W), colP = new Int32Array(W), rowT = new Int32Array(H), rowP = new Int32Array(H);
      let tx0 = Infinity, tx1 = -Infinity, ty0 = Infinity, ty1 = -Infinity;
      for (let i = 0; i < W; i++) {
        const p = Math.floor((origin.x + i + 0.5) / s), t = Math.floor(p / 256);
        colT[i] = t; colP[i] = p - t * 256;
        if (t < tx0) tx0 = t;
        if (t > tx1) tx1 = t;
      }
      for (let j = 0; j < H; j++) {
        const p = Math.floor((origin.y + j + 0.5) / s), t = Math.floor(p / 256);
        rowT[j] = t; rowP[j] = p - t * 256;
        if (t < ty0) ty0 = t;
        if (t > ty1) ty1 = t;
      }
      const nx = tx1 - tx0 + 1, ny = ty1 - ty0 + 1;
      for (let i = 0; i < W; i++) colT[i] -= tx0;
      for (let j = 0; j < H; j++) rowT[j] = rowT[j] < 0 || rowT[j] >= n ? -1 : rowT[j] - ty0;
      const job = this._job = { gen: ++this._gen, W, H, nx, colT, colP, rowT, rowP, tiles: new Array(nx * ny).fill(null), zoom, nw: map.layerPointToLatLng(tl) };
      if (this._cv.width !== W || this._cv.height !== H) { this._cv.width = W; this._cv.height = H; }
      this._cv.style.width = W + 'px';
      this._cv.style.height = H + 'px';
      L.DomUtil.setPosition(this._cv, tl);
      for (let ty = Math.max(0, ty0); ty <= Math.min(n - 1, ty1); ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
          const k = (ty - ty0) * nx + (tx - tx0);
          getDem(dz, tx, ty).then((d) => { if (job.gen === this._gen) { job.tiles[k] = d; this.redraw(); } }, () => {});
        }
      }
      this.redraw();
    },
    redraw() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this._draw(); });
    },
    _draw() {
      const job = this._job;
      if (!job || !this._cv) return;
      const { W, H, nx, colT, colP, rowT, rowP, tiles } = job;
      if (!this._img || this._img.width !== W || this._img.height !== H) {
        this._img = new ImageData(W, H);
        this._u32 = new Uint32Array(this._img.data.buffer);
      }
      const out = this._u32, lut = LUT, mode = !S.hl ? 0 : (S.mode === 'range' ? 1 : 2);
      const smax = S.slope > 0 ? S.slope : 1e9, lo = S.lo, hi = S.hi, w = S.zoneW, nz = Math.ceil(ZMAX / w);
      for (let j = 0, o = 0; j < H; j++) {
        const tr = rowT[j];
        if (tr < 0) { out.fill(0, o, o + W); o += W; continue; }
        const base = tr * nx, pr = rowP[j] * 256;
        for (let i = 0; i < W; i++, o++) {
          const t = tiles[base + colT[i]];
          if (t === null) { out[o] = 0; continue; }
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
      this._ctx.putImageData(this._img, 0, 0);
    }
  });
  const terrain = new TerrainLayer();

  let curBase = null;
  function applyBase() {
    if (curBase) map.removeLayer(curBase);
    curBase = BASES[S.base] || null;
    if (curBase) curBase.addTo(map);
    if (labels) {
      const want = S.base === 'relief' && S.labels;
      if (want && !map.hasLayer(labels)) labels.addTo(map);
      if (!want && map.hasLayer(labels)) map.removeLayer(labels);
    }
    syncTerrain();
    refresh();
  }
  function syncTerrain() {
    const want = S.hl || S.base === 'relief';
    if (want && !map.hasLayer(terrain)) terrain.addTo(map);
    if (!want && map.hasLayer(terrain)) map.removeLayer(terrain);
  }

  /* ---------- UI refs ---------- */
  const rMin = $('rMin'), rMax = $('rMax'), minIn = $('minIn'), maxIn = $('maxIn'), fill = $('dualFill');
  const sheet = $('sheet'), sheetToggle = $('sheetToggle'), info = $('info'), results = $('results');
  const pop = $('layersPop'), btnLayers = $('btnLayers'), q = $('q');

  function renderStatic() {
    $('presets').innerHTML = PRESETS.map(([, , l], i) => `<button type="button" class="chip" data-p="${i}">${l}</button>`).join('');
    $('slopeChips').innerHTML = SLOPES.map(([v, l]) => `<button type="button" class="chip" data-s="${v}">${l}</button>`).join('');
    $('swatches').innerHTML = Object.keys(SW).map((k) => `<button type="button" class="swatch" data-c="${k}" aria-label="${k} highlight" style="background:${hex(SW[k])}"></button>`).join('');
    $('zoneW').innerHTML = ZW.map((w) => `<button type="button" data-w="${w}">${fmt(w)} ft</button>`).join('');
  }
  function renderZones() {
    $('zoneChips').innerHTML = zoneList().map((z) => `<button type="button" class="chip" data-z="${z.i}"><span class="sw" style="background:${hex(z.rgb)}"></span>${z.hi === Infinity ? fmt(z.lo) + '+' : fmt(z.lo) + '–' + fmt(z.hi)}</button>`).join('');
  }

  function syncUI() {
    document.documentElement.style.setProperty('--hl', hex(SW[S.color]));
    $('hlOn').checked = S.hl;
    $('modeRange').setAttribute('aria-selected', String(S.mode === 'range'));
    $('modeZones').setAttribute('aria-selected', String(S.mode === 'zones'));
    $('paneRange').hidden = S.mode !== 'range';
    $('paneZones').hidden = S.mode !== 'zones';
    const a = Math.min(S.lo, ZMAX), b = Math.min(S.hi, ZMAX);
    rMin.value = a; rMax.value = b;
    fill.style.left = (a / ZMAX * 100) + '%';
    fill.style.width = (Math.max(0, b - a) / ZMAX * 100) + '%';
    rMin.style.zIndex = a > ZMAX - 500 ? 4 : 3;   // keep the low thumb grabbable at the top end
    if (document.activeElement !== minIn) minIn.value = fmt(S.lo);
    if (document.activeElement !== maxIn) maxIn.value = fmt(S.hi);
    for (const el of $('presets').children) { const p = PRESETS[+el.dataset.p]; el.setAttribute('aria-pressed', String(S.lo === p[0] && S.hi === p[1])); }
    for (const el of $('swatches').children) el.setAttribute('aria-pressed', String(el.dataset.c === S.color));
    for (const el of $('slopeChips').children) el.setAttribute('aria-pressed', String(+el.dataset.s === S.slope));
    for (const el of $('zoneW').children) el.setAttribute('aria-pressed', String(+el.dataset.w === S.zoneW));
    const off = new Set(S.zonesOff);
    for (const el of $('zoneChips').children) el.setAttribute('aria-pressed', String(!off.has(+el.dataset.z)));
    $('strength').value = S.strength;
    $('steepKey').hidden = !S.slope;
    for (const el of pop.querySelectorAll('input[name=base]')) el.checked = el.value === S.base;
    $('optLabels').checked = S.labels;
    $('optLabels').disabled = S.base !== 'relief';
    $('optLabelsRow').classList.toggle('off', S.base !== 'relief');
    $('optLabelsRow').hidden = !labels;
    $('onTop').hidden = !labels;
  }

  function updateSummary() {
    const el = $('summary'), sw = document.createElement('span');
    sw.className = 'sw';
    let text;
    if (!S.hl) {
      sw.style.background = '#3b4954';
      text = 'Highlight off';
    } else if (S.mode === 'range') {
      sw.style.background = hex(SW[S.color]);
      text = `${fmt(S.lo)}–${fmt(S.hi)} ft`;
    } else {
      const Z = zoneList(), off = new Set(S.zonesOff), on = Z.filter((z) => !off.has(z.i)).length;
      sw.style.background = `linear-gradient(90deg,${hex(Z[1].rgb)},${hex(Z[Math.floor(Z.length / 2)].rgb)},${hex(Z[Z.length - 1].rgb)})`;
      text = `${fmt(S.zoneW)}-ft zones · ${on} of ${Z.length} on`;
    }
    if (S.hl && S.slope) text += ` · ≤ ${S.slope}% slope`;
    el.textContent = '';
    el.append(sw, document.createTextNode(text));
  }

  function updateHint() {
    const h = $('hint');
    const msg = S.hl && S.slope && map.getZoom() < 12 ? 'Slope filter is rough at this zoom. Zoom in for lot-level detail.' : '';
    h.textContent = msg;
    h.hidden = !msg || !info.hidden || !results.hidden;
  }

  function refresh() {
    buildLUT();
    syncUI();
    updateSummary();
    updateHint();
    if (lastQ && !info.hidden) renderInfo(lastQ);
    save();
    if (map.hasLayer(terrain)) terrain.redraw();
  }

  /* ---------- tap a spot: elevation, slope, aspect ---------- */
  let marker = null, lastQ = null, qSeq = 0;
  function showInfoAt(ll) {
    hideResults();
    if (!marker) marker = L.circleMarker(ll, { radius: 8, weight: 3, color: '#fff', fillColor: hex(SW[S.color]), fillOpacity: 1 }).addTo(map);
    else marker.setLatLng(ll).setStyle({ fillColor: hex(SW[S.color]) });
    info.hidden = false;
    updateHint();
    $('iElev').textContent = 'Reading terrain…';
    $('iFacts').textContent = '';
    $('iCoords').textContent = `${ll.lat.toFixed(5)}, ${ll.lng.toFixed(5)}`;
    $('iGmaps').href = `https://www.google.com/maps/search/?api=1&query=${ll.lat.toFixed(6)},${ll.lng.toFixed(6)}`;
    const seq = ++qSeq;
    lastQ = null;
    queryPoint(ll).then((r) => {
      if (seq !== qSeq) return;
      lastQ = Object.assign({ lat: ll.lat, lng: ll.lng }, r);
      renderInfo(lastQ);
    }, () => {
      if (seq === qSeq) $('iElev').textContent = 'No elevation data here';
    });
  }
  function renderInfo(r) {
    const big = $('iElev'), small = document.createElement('small');
    big.textContent = fmt(r.ft) + ' ft';
    small.textContent = fmt(r.m) + ' m';
    big.appendChild(small);
    const facts = [r.slope < 2 ? 'Flat ground' : `Slope ${Math.round(r.slope)}% (${Math.round(r.deg)}°)`];
    if (r.slope >= 2) facts.push('Faces ' + DIRS[Math.round(r.aspect / 22.5) % 16]);
    if (S.mode === 'range') {
      if (r.ft < S.lo) facts.push(`${fmt(S.lo - r.ft)} ft below your range`);
      else if (r.ft > S.hi) facts.push(`${fmt(r.ft - S.hi)} ft above your range`);
      else facts.push(S.slope && r.slope > S.slope ? 'Right height, steeper than your limit' : 'In your range');
    } else {
      const w = S.zoneW, lo = Math.max(0, Math.floor(r.ft / w) * w);
      facts.push(lo >= ZMAX ? `${fmt(ZMAX)}+ ft zone` : `${fmt(lo)}–${fmt(lo + w)} ft zone`);
    }
    const f = $('iFacts');
    f.textContent = '';
    for (const t of facts) { const s = document.createElement('span'); s.textContent = t; f.appendChild(s); }
  }
  function closeInfo() {
    info.hidden = true;
    qSeq++;
    if (marker) { marker.remove(); marker = null; }
    updateHint();
  }

  async function copyText(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = t; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e2) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  $('iClose').onclick = closeInfo;
  $('iMatch').onclick = () => {
    if (!lastQ) return;
    const c = Math.round(lastQ.ft / 50) * 50;
    S.mode = 'range'; S.hl = true; S.lo = Math.max(0, c - 250); S.hi = c + 250;
    syncTerrain(); refresh();
    toast(`Highlighting ${fmt(S.lo)}–${fmt(S.hi)} ft`);
  };
  $('iShare').onclick = async () => {
    if (!lastQ) return;
    const z = Math.max(14, map.getZoom());
    const url = location.href.split('#')[0] + '#' + z + '/' + lastQ.lat.toFixed(5) + '/' + lastQ.lng.toFixed(5);
    const text = `${fmt(lastQ.ft)} ft · ${lastQ.lat.toFixed(5)}, ${lastQ.lng.toFixed(5)}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Altitude Estate spot', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    toast((await copyText(url)) ? 'Link copied' : url, 4000);
  };

  /* ---------- search: place names via OpenStreetMap Nominatim, or raw coordinates ---------- */
  let found = [], searchSeq = 0;
  function parseLL(t) {
    const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(t);
    if (!m) return null;
    const lat = +m[1], lon = +m[2];
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? L.latLng(lat, lon) : null;
  }
  function setResults(list) {
    found = list;
    results.textContent = '';
    list.forEach((r, i) => {
      const li = document.createElement('li');
      li.textContent = r.label;
      if (Number.isFinite(r.lat)) { li.dataset.i = String(i); li.tabIndex = 0; } else li.className = 'note';
      results.appendChild(li);
    });
    results.hidden = false;
    updateHint();
  }
  function hideResults() { results.hidden = true; updateHint(); }
  async function doSearch(text) {
    text = text.trim();
    if (!text) return;
    const ll = parseLL(text);
    if (ll) { hideResults(); map.setView(ll, Math.max(map.getZoom(), 14)); showInfoAt(ll); return; }
    const seq = ++searchSeq;
    setResults([{ label: 'Searching…' }]);
    try {
      const b = map.getBounds();
      const box = [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].map((v) => v.toFixed(3)).join(',');
      const res = await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=us&viewbox=' + box + '&q=' + encodeURIComponent(text), { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const list = await res.json();
      if (seq !== searchSeq) return;
      if (!Array.isArray(list) || !list.length) { setResults([{ label: 'No matches. Try adding a state, like "Ellijay GA".' }]); return; }
      setResults(list.map((r) => ({
        label: String(r.display_name || ''), lat: Number(r.lat), lon: Number(r.lon),
        bb: Array.isArray(r.boundingbox) ? r.boundingbox.map(Number) : null
      })));
    } catch (e) {
      if (seq === searchSeq) setResults([{ label: 'Search is unavailable right now. Pasting coordinates still works.' }]);
    }
  }
  function pickResult(i) {
    const r = found[i];
    if (!r || !Number.isFinite(r.lat)) return;
    hideResults();
    q.blur();
    const ll = L.latLng(r.lat, r.lon);
    if (r.bb && r.bb.length === 4 && r.bb.every(Number.isFinite)) map.fitBounds([[r.bb[0], r.bb[2]], [r.bb[1], r.bb[3]]], { maxZoom: 14 });
    else map.setView(ll, 13);
    showInfoAt(ll);
  }
  $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); q.blur(); doSearch(q.value); });
  q.addEventListener('input', () => { $('clearQ').hidden = !q.value; if (!q.value) hideResults(); });
  $('clearQ').onclick = () => { q.value = ''; $('clearQ').hidden = true; hideResults(); q.focus(); };
  results.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) pickResult(+li.dataset.i); });
  results.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const li = e.target.closest('li[data-i]'); if (li) pickResult(+li.dataset.i); } });

  /* ---------- layers popover ---------- */
  let popClosedAt = 0;
  function openLayers() { pop.hidden = false; btnLayers.setAttribute('aria-expanded', 'true'); }
  function closeLayers() { pop.hidden = true; btnLayers.setAttribute('aria-expanded', 'false'); popClosedAt = Date.now(); }
  btnLayers.onclick = () => (pop.hidden ? openLayers() : closeLayers());
  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !btnLayers.contains(e.target)) closeLayers();
  });
  pop.addEventListener('change', (e) => {
    if (e.target.name === 'base') S.base = e.target.value;
    else if (e.target.id === 'optLabels') S.labels = e.target.checked;
    applyBase();
  });

  /* ---------- bottom sheet ---------- */
  function setSheet(open) {
    sheet.classList.toggle('open', open);
    sheetToggle.setAttribute('aria-expanded', String(open));
  }
  sheetToggle.onclick = () => setSheet(!sheet.classList.contains('open'));
  const sheetObs = new ResizeObserver(() => document.documentElement.style.setProperty('--sheet-h', sheet.offsetHeight + 'px'));
  sheetObs.observe(sheet);

  /* ---------- controls ---------- */
  $('hlOn').onchange = () => { S.hl = $('hlOn').checked; syncTerrain(); refresh(); };
  $('modeRange').onclick = () => { S.mode = 'range'; refresh(); };
  $('modeZones').onclick = () => { S.mode = 'zones'; refresh(); };
  rMin.addEventListener('input', () => { S.lo = Math.min(+rMin.value, S.hi - 50); refresh(); });
  rMax.addEventListener('input', () => { S.hi = Math.max(+rMax.value, S.lo + 50); refresh(); });
  function parseFt(s) { const v = parseInt(String(s).replace(/[^\d]/g, ''), 10); return Number.isFinite(v) ? v : null; }
  minIn.addEventListener('change', () => {
    const v = parseFt(minIn.value);
    if (v !== null) { S.lo = Math.min(v, 29000); if (S.hi <= S.lo) S.hi = S.lo + 50; }
    refresh();
  });
  maxIn.addEventListener('change', () => {
    const v = parseFt(maxIn.value);
    if (v !== null) { S.hi = Math.max(50, Math.min(v, 29050)); if (S.lo >= S.hi) S.lo = Math.max(0, S.hi - 50); }
    refresh();
  });
  for (const el of [minIn, maxIn]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.blur(); });
  $('presets').onclick = (e) => {
    const b = e.target.closest('[data-p]');
    if (!b) return;
    const p = PRESETS[+b.dataset.p];
    S.lo = p[0]; S.hi = p[1]; S.hl = true;
    syncTerrain(); refresh();
  };
  $('swatches').onclick = (e) => {
    const b = e.target.closest('[data-c]');
    if (!b) return;
    S.color = b.dataset.c;
    if (marker) marker.setStyle({ fillColor: hex(SW[S.color]) });
    refresh();
  };
  $('slopeChips').onclick = (e) => { const b = e.target.closest('[data-s]'); if (b) { S.slope = +b.dataset.s; refresh(); } };
  $('zoneW').onclick = (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    S.zoneW = +b.dataset.w; S.zonesOff = [];
    renderZones(); refresh();
  };
  $('zoneChips').onclick = (e) => {
    const b = e.target.closest('[data-z]');
    if (!b) return;
    const i = +b.dataset.z, off = new Set(S.zonesOff);
    if (off.has(i)) off.delete(i); else off.add(i);
    S.zonesOff = [...off];
    refresh();
  };
  $('zAll').onclick = () => { S.zonesOff = []; refresh(); };
  $('zNone').onclick = () => { S.zonesOff = zoneList().map((z) => z.i); refresh(); };
  $('strength').addEventListener('input', () => { S.strength = +$('strength').value; refresh(); });

  /* ---------- location ---------- */
  let locLayer = null;
  $('btnLocate').onclick = () => { toast('Finding you…'); map.locate({ setView: true, maxZoom: 15, enableHighAccuracy: true, timeout: 15000 }); };
  map.on('locationfound', (e) => {
    if (locLayer) locLayer.remove();
    locLayer = L.layerGroup([
      L.circle(e.latlng, { radius: e.accuracy, weight: 1, color: '#4aa8ff', fillOpacity: 0.12, interactive: false }),
      L.circleMarker(e.latlng, { radius: 7, weight: 3, color: '#fff', fillColor: '#4aa8ff', fillOpacity: 1, interactive: false })
    ]).addTo(map);
    $('toast').hidden = true;
  });
  map.on('locationerror', (e) => toast(e.code === 1 ? 'Location is blocked for this site in your browser settings.' : 'Couldn’t get your location.'));

  /* ---------- feedback ---------- */
  let toastT = 0;
  function toast(msg, ms = 2600) {
    const t = $('toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, ms);
  }
  let loadT = 0;
  function showLoading() {
    clearTimeout(loadT);
    if (pending > 0) loadT = setTimeout(() => { $('loading').hidden = false; }, 250);
    else $('loading').hidden = true;
  }
  let warned = false;
  function warnIfDead() {
    if (!warned && failCount >= 6 && okCount === 0) {
      warned = true;
      toast('Elevation data isn’t loading. Check your connection, then reload.', 6000);
    }
  }

  /* ---------- map events, keyboard, links ---------- */
  map.on('click', (e) => {
    if (!pop.hidden) { closeLayers(); return; }
    if (Date.now() - popClosedAt < 450) return;
    showInfoAt(e.latlng);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!pop.hidden) closeLayers();
    else if (!results.hidden) hideResults();
    else if (!info.hidden) closeInfo();
  });
  // Shared links look like #14/35.61234/-83.51234 (zoom/lat/lon).
  function fromHash() {
    const m = /^#(\d{1,2})\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)$/.exec(location.hash);
    if (!m) return false;
    const ll = L.latLng(+m[2], +m[3]);
    map.setView(ll, num(+m[1], 4, 17, 14));
    showInfoAt(ll);
    return true;
  }
  window.addEventListener('hashchange', fromHash);

  /* ---------- start ---------- */
  renderStatic();
  renderZones();
  if (window.matchMedia('(min-width: 900px)').matches) setSheet(true);
  if (!fromHash()) {
    const v = S.view;
    if (v && Array.isArray(v.c) && Number.isFinite(+v.c[0]) && Number.isFinite(+v.c[1])) map.setView([+v.c[0], +v.c[1]], num(v.z, 4, 17, CFG.homeZoom));
    else map.setView(CFG.home, CFG.homeZoom);
  }
  applyBase();
  map.on('moveend', () => {
    const c = map.getCenter();
    S.view = { c: [+c.lat.toFixed(5), +c.lng.toFixed(5)], z: map.getZoom() };
    save();
    updateHint();
  });
  if (firstRun) setTimeout(() => toast('Tap anywhere for elevation, slope and which way the ground faces.', 4500), 900);

  window.__ae = { map, S, last: () => lastQ,
    stats: () => ({ pending, ok: okCount, fail: failCount, tiles: terrain._job ? terrain._job.tiles.filter(Boolean).length : 0 }) };
})();
