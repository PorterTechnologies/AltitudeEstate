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

  const C = window.AECore;
  const { ZMAX, STORE, SW, PRESETS, SLOPES, ZW, fmt, hex } = C;
  const $ = (id) => document.getElementById(id);

  /* ---------- settings: remembered in this browser only ---------- */
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { stored = null; }
  const { s: S, firstRun } = C.sanitize(stored);
  let saveT = 0;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { /* storage blocked */ } }, 250);
  }

  /* ---------- colour classes: settings -> lookup table of packed RGBA per (class, hillshade) ---------- */
  let LUT = C.buildLUT(S, null);
  function buildLUT() { LUT = C.buildLUT(S, LUT); }
  const zoneList = () => C.zoneList(S.zoneW);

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
      const d = C.derive(px, z, y);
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

  // Point readout always uses the most detailed tiles, whatever the map zoom.
  async function queryPoint(ll) {
    const z = CFG.demMaxZoom, p = map.project(ll, z), tx = Math.floor(p.x / 256), ty = Math.floor(p.y / 256);
    const d = await getDem(z, tx, ty);
    return C.readPoint(d, p.x - tx * 256, p.y - ty * 256);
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
  const ovPane = map.createPane('overlays');      // map features (state lines, water, ...): above the colours, below property lines
  ovPane.style.zIndex = 300;
  ovPane.style.pointerEvents = 'none';
  const parcelPane = map.createPane('parcels');   // property lines: above the elevation colours, below place names
  parcelPane.style.zIndex = 360;
  parcelPane.style.pointerEvents = 'none';

  // CARTO's base map and place names need a free key, injected at build time from the CARTO_KEY
  // repository secret. Without one, the relief view shows shaded terrain alone and place names are hidden.
  // The CARTO style follows the Porter Tech light/dark theme (PTTheme, from pt-theme.js).
  const BUILT_CARTO_KEY = '__CARTO_KEY__';
  const cartoKey = CFG.cartoKey || (BUILT_CARTO_KEY.indexOf('__') === 0 ? '' : BUILT_CARTO_KEY);
  const cartoTone = () => (typeof PTTheme !== 'undefined' && PTTheme.current() === 'light' ? 'light' : 'dark');
  const cartoUrl = (style) => 'https://basemaps.cartocdn.com/rastertiles/' + style + '/{z}/{x}/{y}{r}.png?key=' + encodeURIComponent(cartoKey);
  const CARTO = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
  const USGS = '<a href="https://www.usgs.gov/programs/national-geospatial-program/national-map">USGS The National Map</a>';
  const BASES = {
    relief: cartoKey ? L.tileLayer(cartoUrl(cartoTone() + '_nolabels'), { maxNativeZoom: 19, attribution: CARTO }) : null,
    topo: L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, attribution: USGS }),
    sat: L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 16, attribution: USGS })
  };
  const labels = cartoKey ? L.tileLayer(cartoUrl(cartoTone() + '_only_labels'), { pane: 'labels', maxNativeZoom: 19, attribution: CARTO }) : null;
  document.addEventListener('pt-themechange', () => {
    if (BASES.relief) BASES.relief.setUrl(cartoUrl(cartoTone() + '_nolabels'));
    if (labels) labels.setUrl(cartoUrl(cartoTone() + '_only_labels'));
  });

  /* Map features: one tile layer per public service, made the first time it is switched on. Drawn
     services get each tile's box from AECore.overlayTileUrl; the theme recolours them with CSS (app.css). */
  const OvLayer = L.TileLayer.extend({
    getTileUrl(c) { return C.overlayTileUrl(this.options.def, c.x, c.y, c.z, this.options.scale); }
  });
  const ovLayers = {};
  function ovLayer(o) {
    if (ovLayers[o.id]) return ovLayers[o.id];
    const opts = { pane: 'overlays', className: 'ov ov-' + o.id, minZoom: o.minZoom, maxZoom: o.maxZoom || 17, zIndex: o.z, opacity: o.opacity || 1,
      maxNativeZoom: o.maxNativeZoom || 17, attribution: o.attr,
      def: o, scale: (window.devicePixelRatio || 1) >= 1.5 ? 2 : 1 };
    ovLayers[o.id] = o.kind === 'tile' ? L.tileLayer(o.url, opts) : new OvLayer('', opts);
    return ovLayers[o.id];
  }
  function syncOverlays() {
    for (const o of C.OVERLAYS) {
      const on = S.ov.includes(o.id), lyr = ovLayers[o.id];
      if (on && !(lyr && map.hasLayer(lyr))) ovLayer(o).addTo(map);
      if (!on && lyr && map.hasLayer(lyr)) map.removeLayer(lyr);
    }
  }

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
      const { W, H } = job;
      if (!this._img || this._img.width !== W || this._img.height !== H) {
        this._img = new ImageData(W, H);
        this._u32 = new Uint32Array(this._img.data.buffer);
      }
      C.renderOverlay(job, S, LUT, this._u32);
      this._ctx.putImageData(this._img, 0, 0);
    }
  });
  const terrain = new TerrainLayer();

  /* ---------- property lines: public parcel maps, each lot coloured by how much of it the highlight covers ---------- */
  // Lots come from keyless public county/state parcel services (see PARCEL_SOURCES in core.js), fetched per
  // web-map cell and cached. Each lot's ground is sampled from the same elevation tiles as the overlay, so a
  // lot reads 'in' when at least half of it is in the band, 'part' when some is, and 'out' when none is.
  const PSRC = Array.isArray(CFG.parcelSources) ? CFG.parcelSources : C.PARCEL_SOURCES;
  const PGAPS = Array.isArray(CFG.parcelGaps) ? CFG.parcelGaps : C.PARCEL_GAPS;
  const PDZ = Math.min(CFG.demMaxZoom, 14);   // one DEM zoom for scoring, so a lot scores the same at any map zoom
  const parcelRenderer = L.canvas({ pane: 'parcels', padding: 0.3 });
  const parcelGroup = L.layerGroup();
  const parcels = new Map();   // lot key -> { p, layer, cells, e, sl, band, tier, sk }
  const pcells = new Map();    // source/z/x/y -> { keys, kids, state, t }
  const MAXCELLS = 160;
  let pLoading = 0, pTimer = 0, viewIds = [], selKey = '', scoring = false, restyleRaf = 0;

  const viewBox = () => { const b = map.getBounds(); return [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]; };
  const parcelsCovered = () => C.parcelSourcesFor(viewBox(), PSRC).length > 0;
  const parcelsActive = () => S.parcels && map.getZoom() >= C.PARCEL_MIN_ZOOM;
  const lightTheme = () => typeof PTTheme !== 'undefined' && PTTheme.current() === 'light';
  const cellId = (src, c) => src.id + '/' + c.z + '/' + c.x + '/' + c.y;

  function parcelStyle(t, sel) {
    const hl = hex(SW[S.color]), line = lightTheme() ? '#3b4656' : '#e6edf5';
    if (sel) return { stroke: true, color: lightTheme() ? '#0b1220' : '#ffffff', weight: 3, opacity: 1, fill: true, fillColor: hl, fillOpacity: 0.2, dashArray: null };
    if (S.pOnly && S.hl && t !== 'in') return { stroke: false, fill: false, dashArray: null };
    if (t === 'in') return { stroke: true, color: hl, weight: 2.5, opacity: 1, fill: true, fillColor: hl, fillOpacity: 0.14, dashArray: null };
    if (t === 'part') return { stroke: true, color: hl, weight: 1.5, opacity: 0.9, fill: false, dashArray: '5 4' };
    if (t === 'out') return { stroke: true, color: line, weight: 0.8, opacity: 0.4, fill: false, dashArray: null };
    return { stroke: true, color: line, weight: 1, opacity: 0.75, fill: false, dashArray: null };
  }

  // Show or hide the layer for the current zoom and setting, then fetch what the view needs after a short pause.
  function updateParcels() {
    clearTimeout(pTimer);
    if (!parcelsActive()) {
      if (map.hasLayer(parcelGroup)) map.removeLayer(parcelGroup);
      if (selKey) setSel('');
      viewIds = [];
      syncParcelText();
      return;
    }
    if (!map.hasLayer(parcelGroup)) parcelGroup.addTo(map);
    pTimer = setTimeout(loadView, 350);
    syncParcelText();
  }
  function loadView() {
    if (!parcelsActive()) return;
    const want = C.cellsFor(viewBox(), C.CELL_Z).slice(0, 30);
    viewIds = [];
    for (const src of C.parcelSourcesFor(viewBox(), PSRC)) {
      for (const c of want) {
        if (!C.parcelSourcesFor(C.cellBox(c), [src]).length) continue;
        viewIds.push(cellId(src, c));
        loadCell(src, c);
      }
    }
    evictCells();
    syncParcelText();
  }
  function touchCell(id) {
    const r = pcells.get(id);
    if (!r) return;
    pcells.delete(id); pcells.set(id, r);
    for (const k of r.kids) touchCell(k);
  }
  function loadCell(src, c) {
    const id = cellId(src, c), have = pcells.get(id);
    if (have && (have.state !== 'fail' || Date.now() - have.t < 30000)) { touchCell(id); return; }
    const rec = { keys: [], kids: [], state: 'loading', t: Date.now() };
    pcells.set(id, rec);
    pLoading++;
    fetch(C.parcelQueryUrl(src, C.cellBox(c)), { credentials: 'omit' })
      .then((res) => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.json(); })
      .then((j) => {
        const { list, more } = C.parseParcels(j, src);
        rec.state = 'ok';
        if (pcells.get(id) !== rec) return;   // dropped from the cache while loading
        for (const p of list) addParcel(p, id, rec);
        // The service caps how many lots one answer holds; a dense cell is split into four smaller ones.
        if (more && c.z < 17) {
          for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
            const k = { x: c.x * 2 + dx, y: c.y * 2 + dy, z: c.z + 1 };
            rec.kids.push(cellId(src, k));
            loadCell(src, k);
          }
        }
        scoreSoon();
      })
      .catch(() => { rec.state = 'fail'; rec.t = Date.now(); })
      .finally(() => { pLoading--; syncParcelText(); });
  }
  function addParcel(p, id, rec) {
    rec.keys.push(p.key);
    let q = parcels.get(p.key);
    if (q) { q.cells.add(id); return; }
    const ll = p.polys.map((poly) => poly.map((r) => r.map(([x, y]) => [y, x])));
    const layer = L.polygon(ll.length === 1 ? ll[0] : ll, Object.assign({ pane: 'parcels', renderer: parcelRenderer, interactive: false }, parcelStyle('plain', false)));
    q = { p, layer, cells: new Set([id]), e: null, sl: null, band: null, tier: 'plain', sk: 'plain' };
    parcels.set(p.key, q);
    parcelGroup.addLayer(layer);
  }
  // Keep the cache bounded: drop the cells used longest ago, and any lot no remaining cell holds.
  function evictCells() {
    const keep = new Set(viewIds);
    for (const [id, r] of pcells) {
      if (pcells.size <= MAXCELLS) break;
      if (r.state === 'loading' || keep.has(id)) continue;
      pcells.delete(id);
      for (const k of r.keys) {
        const q = parcels.get(k);
        if (q && q.cells.delete(id) && !q.cells.size && k !== selKey) { parcelGroup.removeLayer(q.layer); parcels.delete(k); }
      }
    }
  }

  // Read the elevation and slope under each new lot's sample points, grouped by DEM tile.
  function scoreSoon() {
    if (scoring) return;
    scoring = true;
    setTimeout(() => { scoring = false; scoreParcels(); }, 0);
  }
  function scoreParcels() {
    const n = 1 << PDZ, W = 256 * n, byTile = new Map(), batch = [];
    for (const q of parcels.values()) {
      if (q.e) continue;
      batch.push(q);
      const pts = C.parcelSamples(q.p, 120);
      q.e = new Float32Array(pts.length).fill(NaN);
      q.sl = new Uint8Array(pts.length);
      pts.forEach(([lng, lat], i) => {
        const sn = Math.sin(lat * Math.PI / 180);
        const wx = (lng + 180) / 360 * W, wy = (0.5 - Math.log((1 + sn) / (1 - sn)) / (4 * Math.PI)) * W;
        const tx = Math.floor(wx / 256), ty = Math.floor(wy / 256), k = tx + '/' + ty;
        let list = byTile.get(k);
        if (!list) byTile.set(k, list = { tx, ty, pts: [] });
        list.pts.push([q, i, Math.min(255, Math.floor(wx) - tx * 256), Math.min(255, Math.floor(wy) - ty * 256)]);
      });
    }
    if (!byTile.size) return;
    Promise.all([...byTile.values()].map((t) => getDem(PDZ, t.tx, t.ty).then((d) => {
      for (const [q, i, px, py] of t.pts) { const o = py * 256 + px; q.e[i] = d.elev[o] * C.FT; q.sl[i] = d.slope[o]; }
    }, () => {}))).then(() => { for (const q of batch) q.sig = null; restyleParcels(); });
  }

  function restyleSoon() {
    if (restyleRaf) return;
    restyleRaf = requestAnimationFrame(() => { restyleRaf = 0; restyleParcels(); });
  }
  function restyleParcels() {
    const theme = lightTheme() ? 'l' : 'd', sig = (S.hl ? 1 : 0) + S.mode + S.lo + '-' + S.hi + S.slope + S.zoneW + S.zonesOff.join('.');
    for (const q of parcels.values()) {
      if (q.sig !== sig) { q.sig = sig; q.band = q.e ? C.parcelBand(q.e, q.sl, S) : null; q.tier = C.parcelTier(q.band); }
      const sel = q.p.key === selKey, sk = q.tier + (S.pOnly ? 'o' : '') + (sel ? 's' : '') + S.color + theme;
      if (q.sk !== sk) { q.sk = sk; q.layer.setStyle(parcelStyle(q.tier, sel)); }
    }
    if (selKey) renderLot();
    syncParcelText();
  }
  // Lots whose outline touches the view, and how many of those the highlight mostly covers.
  function viewCounts() {
    const [w, s, e, n] = viewBox();
    let all = 0, hit = 0;
    for (const q of parcels.values()) {
      const b = q.p.bbox;
      if (b[0] > e || b[2] < w || b[1] > n || b[3] < s) continue;
      all++;
      if (q.tier === 'in') hit++;
    }
    return { all, hit };
  }
  const inWord = () => (S.mode === 'range' ? 'mostly in your range' : 'mostly in the zones you picked');
  function syncParcelText() {
    const st = $('pStatus'), lots = $('propLots');
    let t = '', lotsT = '';
    if (S.parcels) {
      if (!parcelsCovered()) t = 'Property lines cover ' + C.PARCEL_COVERAGE + ' for now.';
      else if (map.getZoom() < C.PARCEL_MIN_ZOOM) t = 'Zoom in closer to see property lines.';
      else {
        const v = viewCounts(), failed = viewIds.some((id) => (pcells.get(id) || {}).state === 'fail');
        const c = map.getCenter(), gap = v.all ? '' : C.parcelGapAt(c.lng, c.lat, PGAPS, PSRC);
        if (pLoading) t = 'Loading property lines…';
        else if (gap) t = gap + ' County’s property lines aren’t available here yet.';
        else if (!v.all && failed) t = 'Property lines aren’t loading right now. Try again in a minute.';
        else t = v.all + (v.all === 1 ? ' lot' : ' lots') + ' in view' + (S.hl ? ', ' + v.hit + ' ' + inWord() + '.' : '.');
        if (S.hl && v.all) lotsT = v.hit ? v.hit + (v.hit === 1 ? ' lot' : ' lots') + ' on this map ' + (v.hit === 1 ? 'is ' : 'are ') + inWord() + '. Tap one for its acres and a listing check.'
          : 'No lot on this map is ' + inWord() + ' yet.';
      }
    }
    st.textContent = t;
    st.hidden = !t;
    lots.textContent = lotsT;
    lots.hidden = !lotsT;
  }

  // Tapping inside a lot picks the smallest lot under the finger (a lot drawn inside a larger one wins).
  function lotAt(ll) {
    if (!parcelsActive()) return null;
    let best = null;
    for (const q of parcels.values()) if (C.inParcel(ll.lng, ll.lat, q.p) && (!best || q.p.acres < best.p.acres)) best = q;
    return best;
  }
  function setSel(k) {
    if (k === selKey) { renderLot(); return; }
    selKey = k;
    restyleParcels();
    renderLot();
  }
  function renderLot() {
    const q = selKey && parcels.get(selKey), box = $('iLot');
    if (!q) { box.hidden = true; return; }
    const p = q.p, rec = $('iLotRecord');
    const kids = [el('strong', { text: p.addr || (p.pid ? 'Parcel ' + p.pid : 'Property') })];
    if (p.owner) kids.push(el('span', { class: 'muted', text: 'Owner on record: ' + p.owner }));
    $('iLotName').replaceChildren(...kids);
    $('iLotFacts').replaceChildren(...C.parcelFacts(p, q.band, S).map((t) => el('span', { text: t })));
    $('iLotZillow').href = C.parcelZillowUrl(p, PF);
    if (p.link) { rec.href = p.link; rec.hidden = false; } else { rec.removeAttribute('href'); rec.hidden = true; }
    box.hidden = false;
  }
  map.on('moveend', updateParcels);
  document.addEventListener('pt-themechange', restyleParcels);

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

  // Built with DOM calls rather than HTML strings, so the page needs no inline style attributes (see the CSP in build.py).
  function el(tag, props, kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'data') Object.assign(n.dataset, v);
      else if (k === 'bg') n.style.background = v;
      else if (k === 'text') n.textContent = v;
      else n.setAttribute(k, v);
    }
    for (const c of kids || []) n.append(c);
    return n;
  }
  function renderStatic() {
    $('presets').replaceChildren(...PRESETS.map(([, , l], i) => el('button', { type: 'button', class: 'chip', data: { p: String(i) }, text: l })));
    $('slopeChips').replaceChildren(...SLOPES.map(([v, l]) => el('button', { type: 'button', class: 'chip', data: { s: String(v) }, text: l })));
    $('swatches').replaceChildren(...Object.keys(SW).map((k) => el('button', { type: 'button', class: 'swatch', data: { c: k }, 'aria-label': k + ' highlight', bg: hex(SW[k]) })));
    $('zoneW').replaceChildren(...ZW.map((w) => el('button', { type: 'button', data: { w: String(w) }, text: fmt(w) + ' ft' })));
    $('ovList').replaceChildren(...C.OVERLAYS.map((o) => el('label', { class: 'opt', id: 'ovRow-' + o.id },
      [el('input', { type: 'checkbox', id: 'ov-' + o.id, data: { ov: o.id } }), ' ' + o.label])));
  }
  function renderZones() {
    $('zoneChips').replaceChildren(...zoneList().map((z) => el('button', { type: 'button', class: 'chip', data: { z: String(z.i) } },
      [el('span', { class: 'sw', bg: hex(z.rgb) }), C.zoneLabel(z)])));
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
    $('optParcels').checked = S.parcels;
    $('optPOnly').checked = S.pOnly;
    $('optPOnly').disabled = !S.parcels || !S.hl;
    $('optPOnlyRow').classList.toggle('off', !S.parcels || !S.hl);
    for (const o of C.OVERLAYS) $('ov-' + o.id).checked = S.ov.includes(o.id);
  }

  function updateSummary() {
    const el = $('summary'), sw = document.createElement('span'), { text, swatch } = C.summary(S);
    sw.className = 'sw';
    sw.style.background = swatch;
    el.replaceChildren(sw, document.createTextNode(text));
  }

  function updateHint() {
    const h = $('hint');
    const z = map.getZoom();
    let msg = S.hl && S.slope && z < 12 ? 'Slope filter is rough at this zoom. Zoom in for lot-level detail.' : '';
    if (!msg) {
      const wait = S.parcels && z >= 12 && z < C.PARCEL_MIN_ZOOM && parcelsCovered() ? ['property lines'] : [];
      const hid = C.overlaysHidden(S.ov, z);
      msg = [C.zoomInHint(wait.concat(hid.filter((o) => z < o.minZoom).map((o) => o.label))),
        C.zoomOutHint(hid.filter((o) => z >= o.minZoom).map((o) => o.label))].filter(Boolean).join(' ');
    }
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
    restyleSoon();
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
    $('iGmaps').href = C.gmapsUrl(ll.lat, ll.lng);
    const lot = lotAt(ll);
    setSel(lot ? lot.p.key : '');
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
    const facts = C.infoFacts(r, S);
    const f = $('iFacts');
    f.replaceChildren(...facts.map((t) => el('span', { text: t })));
  }
  function closeInfo() {
    info.hidden = true;
    qSeq++;
    if (marker) { marker.remove(); marker = null; }
    setSel('');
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
    const { lo, hi } = C.matchRange(lastQ.ft);
    S.mode = 'range'; S.hl = true; S.lo = lo; S.hi = hi;
    syncTerrain(); refresh();
    toast(`Highlighting ${fmt(S.lo)}–${fmt(S.hi)} ft`);
  };
  $('iShare').onclick = async () => {
    if (!lastQ) return;
    const z = Math.max(14, map.getZoom());
    const url = C.shareUrl(location.href, z, lastQ.lat, lastQ.lng, S.hl && S.mode === 'range' ? S : null);
    const text = `${fmt(lastQ.ft)} ft · ${lastQ.lat.toFixed(5)}, ${lastQ.lng.toFixed(5)}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Altitude Estate spot', text, url }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    toast((await copyText(url)) ? 'Link copied' : url, 4000);
  };

  $('iCoords').onclick = async () => {
    const t = $('iCoords').textContent;
    if (t) toast((await copyText(t)) ? 'Coordinates copied' : t, 3000);
  };

  /* ---------- search: place names via OpenStreetMap Nominatim, or raw coordinates ---------- */
  let found = [], searchSeq = 0;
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
    const c = C.parseLL(text), ll = c && L.latLng(c.lat, c.lng);
    if (ll) { hideResults(); map.setView(ll, Math.max(map.getZoom(), 14)); showInfoAt(ll); return; }
    const seq = ++searchSeq;
    setResults([{ label: 'Searching…' }]);
    try {
      const b = map.getBounds();
      const res = await fetch(C.nominatimUrl(text, [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()]), { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const list = C.parseNominatim(await res.json());
      if (seq !== searchSeq) return;
      if (!list.length) { setResults([{ label: 'No matches. Try adding a state, like "Ellijay GA".' }]); return; }
      setResults(list);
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
    if (r.bb) map.fitBounds([[r.bb[0], r.bb[2]], [r.bb[1], r.bb[3]]], { maxZoom: 14 });
    else map.setView(ll, 13);
    showInfoAt(ll);
  }
  $('searchForm').addEventListener('submit', (e) => { e.preventDefault(); q.blur(); doSearch(q.value); });
  q.addEventListener('input', () => { $('clearQ').hidden = !q.value; if (!q.value) hideResults(); });
  $('clearQ').onclick = () => { q.value = ''; $('clearQ').hidden = true; hideResults(); q.focus(); };
  results.addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) pickResult(+li.dataset.i); });
  // Arrow keys move between the search box and the results; Enter picks one.
  const resultItems = () => [...results.querySelectorAll('li[data-i]')];
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && !results.hidden) { const first = resultItems()[0]; if (first) { e.preventDefault(); first.focus(); } }
  });
  results.addEventListener('keydown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (!li) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickResult(+li.dataset.i); return; }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = resultItems(), k = items.indexOf(li) + (e.key === 'ArrowDown' ? 1 : -1);
    if (k < 0) q.focus(); else if (items[k]) items[k].focus();
  });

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
    else if (e.target.id === 'optParcels') { S.parcels = e.target.checked; refresh(); updateParcels(); updateHint(); return; }
    else if (e.target.id === 'optPOnly') { S.pOnly = e.target.checked; refresh(); return; }
    else if (e.target.dataset.ov) {
      const id = e.target.dataset.ov;
      S.ov = e.target.checked ? [...new Set(S.ov.concat(id))] : S.ov.filter((x) => x !== id);
      syncOverlays(); refresh(); return;
    }
    applyBase();
  });

  /* ---------- bottom sheet ---------- */
  function setSheet(open) {
    sheet.classList.toggle('open', open);
    sheetToggle.setAttribute('aria-expanded', String(open));
    $('cueText').textContent = open ? 'Done' : 'Adjust';
    if (open) placeSoon();
  }
  // A tap toggles the sheet; a swipe up or down on its head opens or closes it, as on a phone's own sheets.
  let swipe = null, swallowClick = false;
  sheetToggle.addEventListener('pointerdown', (e) => {
    swipe = { y: e.clientY };
    try { sheetToggle.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
  });
  sheetToggle.addEventListener('pointerup', (e) => {
    if (!swipe) return;
    const dy = e.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dy) > 24) { setSheet(dy < 0); swallowClick = true; setTimeout(() => { swallowClick = false; }, 400); }
  });
  sheetToggle.addEventListener('pointercancel', () => { swipe = null; });
  sheetToggle.onclick = () => {
    if (swallowClick) { swallowClick = false; return; }
    setSheet(!sheet.classList.contains('open'));
  };
  const sheetObs = new ResizeObserver(() => document.documentElement.style.setProperty('--sheet-h', sheet.offsetHeight + 'px'));
  sheetObs.observe(sheet);

  /* ---------- controls ---------- */
  $('hlOn').onchange = () => { S.hl = $('hlOn').checked; syncTerrain(); refresh(); };
  $('modeRange').onclick = () => { S.mode = 'range'; refresh(); };
  $('modeZones').onclick = () => { S.mode = 'zones'; refresh(); };
  // The two range inputs sit on one track. Touch and mouse go through the track itself, which moves the
  // nearer thumb: overlapping native range inputs are unreliable to grab by touch on phones.
  // Keyboard users still tab to each input and use the arrow keys.
  const dual = rMin.parentElement;
  let dragging = null;
  function dualValue(x) {
    const r = dual.getBoundingClientRect(), pad = 14;
    const t = Math.min(1, Math.max(0, (x - r.left - pad) / Math.max(1, r.width - 2 * pad)));
    return Math.round(t * ZMAX / 50) * 50;
  }
  function dualMove(v) {
    if (!dragging || +dragging.value === v) return;
    dragging.value = v;
    dragging.dispatchEvent(new Event('input', { bubbles: true }));
  }
  dual.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return;
    const v = dualValue(e.clientX), a = +rMin.value, b = +rMax.value;
    dragging = v < a ? rMin : v > b ? rMax : (v - a <= b - v ? rMin : rMax);
    try { dual.setPointerCapture(e.pointerId); } catch (err) { /* capture is optional */ }
    dragging.focus({ preventScroll: true });
    e.preventDefault();
    dualMove(v);
  });
  dual.addEventListener('pointermove', (e) => { if (dragging) dualMove(dualValue(e.clientX)); });
  dual.addEventListener('pointerup', () => { dragging = null; });
  dual.addEventListener('pointercancel', () => { dragging = null; });
  rMin.addEventListener('input', () => { C.sliderLo(S, +rMin.value); refresh(); });
  rMax.addEventListener('input', () => { C.sliderHi(S, +rMax.value); refresh(); });
  // Enter commits a typed value (and drops the phone keyboard) in every browser, Safari included.
  for (const box of [minIn, maxIn]) box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } });
  // Typed values accept "1,800", "2.5k" and "900m"; anything unreadable puts the old value back.
  minIn.addEventListener('change', () => {
    const v = C.parseFt(minIn.value);
    if (v !== null) C.typedLo(S, v);
    minIn.value = fmt(S.lo);
    refresh();
  });
  maxIn.addEventListener('change', () => {
    const v = C.parseFt(maxIn.value);
    if (v !== null) C.typedHi(S, v);
    maxIn.value = fmt(S.hi);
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
    if (!Object.prototype.hasOwnProperty.call(SW, b.dataset.c)) return;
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

  /* ---------- homes and land for sale: link-outs filtered to the map area ---------- */
  // There is no listings feed here (none is free to use from a public page); the buttons hand the
  // map area and filters to Zillow and Realtor.com in a new tab.
  let PF;
  try { PF = C.sanitizeProp(JSON.parse(localStorage.getItem(C.PROP_KEY) || 'null')); } catch (e) { PF = C.sanitizeProp(null); }
  const pSel = { pmin: $('pMin'), pmax: $('pMax'), beds: $('pBeds'), baths: $('pBaths'), acres: $('pAcres') };
  const opt = (v, t) => el('option', { value: String(v), text: t });
  function renderProp() {
    $('propType').replaceChildren(...C.PTYPES.map(([k, l]) => el('button', { type: 'button', data: { t: k }, text: l })));
    pSel.pmin.replaceChildren(...C.PRICES.map((v) => opt(v, v ? C.money(v) : 'No min')));
    pSel.pmax.replaceChildren(...C.PRICES.map((v) => opt(v, v ? C.money(v) : 'No max')));
    pSel.beds.replaceChildren(...C.ROOMS.map((v) => opt(v, v ? v + '+' : 'Any')));
    pSel.baths.replaceChildren(...C.ROOMS.map((v) => opt(v, v ? v + '+' : 'Any')));
    pSel.acres.replaceChildren(...C.ACRES.map((v) => opt(v, v ? v + '+ acres' : 'Any')));
  }
  let place = null, placeKey = '', placeBusy = false, placeT = 0, placeSeq = 0, propVisible = !('IntersectionObserver' in window);
  // Only look the map centre up while the for-sale filters are actually on screen.
  if (!propVisible) new IntersectionObserver((es) => { propVisible = es[es.length - 1].isIntersecting; if (propVisible) placeSoon(); }).observe($('propBlock'));
  function syncProp() {
    for (const b of $('propType').children) b.setAttribute('aria-pressed', String(b.dataset.t === PF.type));
    for (const [k, sel] of Object.entries(pSel)) sel.value = String(PF[k]);
    $('pBedsRow').hidden = $('pBathsRow').hidden = PF.type === 'land';
    const b = map.getBounds();
    $('goZillow').href = C.zillowUrl({ west: b.getWest(), east: b.getEast(), south: b.getSouth(), north: b.getNorth() }, map.getZoom(), PF);
    const r = C.realtorUrl(place);
    const go = $('goRealtor');
    go.dataset.state = r ? 'ready' : placeBusy ? 'busy' : placeKey ? 'none' : 'idle';
    go.textContent = placeBusy ? 'Realtor.com…' : 'Realtor.com';
    if (r) { go.href = r; go.removeAttribute('aria-disabled'); }
    else { go.removeAttribute('href'); go.setAttribute('aria-disabled', 'true'); }
    $('propWhere').textContent = place ? 'Near ' + place.label : '';
    if (selKey && !info.hidden) renderLot();
  }
  function setProp(patch) {
    PF = C.sanitizeProp(Object.assign({}, PF, patch));
    try { localStorage.setItem(C.PROP_KEY, JSON.stringify(PF)); } catch (e) { /* storage blocked */ }
    syncProp();
  }
  $('propType').addEventListener('click', (e) => { const b = e.target.closest('button[data-t]'); if (b) setProp({ type: b.dataset.t }); });
  for (const [k, sel] of Object.entries(pSel)) sel.addEventListener('change', () => setProp({ [k]: +sel.value }));
  // Realtor.com wants a ZIP or town, so look up the map centre (OpenStreetMap, at most once per area and pause).
  function placeSoon() {
    clearTimeout(placeT);
    placeT = setTimeout(async () => {
      if (!sheet.classList.contains('open') || !propVisible) return;
      const c = map.getCenter(), key = c.lat.toFixed(2) + ',' + c.lng.toFixed(2);
      if (key === placeKey) return;
      placeKey = key; place = null; placeBusy = true; syncProp();
      const seq = ++placeSeq;
      try {
        const res = await fetch(C.reverseUrl(c.lat, c.lng), { headers: { Accept: 'application/json' } });
        const p = res.ok ? C.parseReverse(await res.json()) : null;
        if (seq === placeSeq) { place = p; placeBusy = false; syncProp(); }
      } catch (e) {
        if (seq === placeSeq) { place = null; placeKey = ''; placeBusy = false; syncProp(); }
      }
    }, 1200);
  }
  $('goRealtor').addEventListener('click', (e) => {
    if (place) return;
    e.preventDefault();
    if (placeBusy) toast('Still finding this area for Realtor.com…');
    else if (placeKey) toast('Realtor.com covers US places only. Zillow works anywhere on the map.');
    else { toast('Finding this area for Realtor.com…'); placeSoon(); }
  });
  $('btnSale').onclick = () => {
    setSheet(true);
    syncProp();
    const blk = $('propBlock');
    setTimeout(() => { blk.scrollIntoView({ block: 'start', behavior: 'smooth' }); blk.focus({ preventScroll: true }); }, 60);
  };
  map.on('moveend', () => { syncProp(); placeSoon(); });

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
  // Shared links look like #14/35.61234/-83.51234 (zoom/lat/lon), optionally with /1800-3000 (a range in feet).
  function fromHash() {
    const h = C.parseHash(location.hash);
    if (!h) return false;
    if (h.lo !== undefined && (S.mode !== 'range' || !S.hl || S.lo !== h.lo || S.hi !== h.hi)) {
      S.mode = 'range'; S.hl = true; S.lo = h.lo; S.hi = h.hi;
      syncTerrain(); refresh();
      toast('Showing the shared range, ' + C.rangeLabel(S));
    }
    const ll = L.latLng(h.lat, h.lng);
    map.setView(ll, h.z);
    showInfoAt(ll);
    return true;
  }
  window.addEventListener('hashchange', fromHash);

  /* ---------- start ---------- */
  renderStatic();
  renderZones();
  renderProp();
  if (window.matchMedia('(min-width: 900px)').matches) setSheet(true);
  if (!fromHash()) {
    if (S.view) map.setView(S.view.c, S.view.z);
    else map.setView(CFG.home, CFG.homeZoom);
  }
  applyBase();
  syncOverlays();
  syncProp();
  updateParcels();
  map.on('moveend', () => {
    const c = map.getCenter();
    S.view = { c: [+c.lat.toFixed(5), +c.lng.toFixed(5)], z: map.getZoom() };
    save();
    updateHint();
  });
  if (firstRun) setTimeout(() => { if ($('toast').hidden) toast(window.matchMedia('(min-width: 900px)').matches ? 'Tap anywhere for elevation, slope and which way the ground faces.' : 'Tap anywhere for elevation and slope. Tap Adjust to change the range.', 4500); }, 900);

  window.__ae = { map, S, ovLayers, last: () => lastQ,
    stats: () => ({ pending, ok: okCount, fail: failCount, tiles: terrain._job ? terrain._job.tiles.filter(Boolean).length : 0 }),
    parcels: () => ({ loading: pLoading, shown: map.hasLayer(parcelGroup), sel: selKey, status: $('pStatus').textContent,
      list: [...parcels.values()].map((q) => ({ key: q.p.key, tier: q.tier, bbox: q.p.bbox, scored: !!(q.band), pt: C.parcelSamples(q.p, 9)[0],
        style: { stroke: q.layer.options.stroke, color: q.layer.options.color, dash: q.layer.options.dashArray || '' } })) }) };
})();
