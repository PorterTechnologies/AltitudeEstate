/*! Altitude Estate listings | Copyright (C) 2026 Porter Tech LLC | SPDX-License-Identifier: AGPL-3.0-or-later
    Listings in the RESO Data Dictionary's shape, and the adapters that fill it.

    Every source is turned into RESO Property records (field names and values from the RESO Data
    Dictionary 2.0), so an MLS feed reached through the RESO Web API later drops in beside RentCast
    without touching the map code. Each adapter says how to ask its source for one box of the map and
    how to read the answers; ingest() pages through them with an injected fetch, so the whole path is
    unit-tested without the network. Keys and tokens are only ever passed in by the caller (the
    ingest tool reads them from the environment in CI); nothing here stores or prints them.

    Pure logic, no DOM: a CommonJS module under Node, window.AEReso in a browser. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AEReso = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- the RESO Data Dictionary subset kept for a listing ---------- */
  // name -> type. 's' text, 'n' number, 'i' whole number, 'b' yes/no, 'd' date (YYYY-MM-DD), 't' timestamp.
  const FIELDS = {
    ListingKey: 's', ListingId: 's', StandardStatus: 's', PropertyType: 's', PropertySubType: 's',
    ListPrice: 'n', UnparsedAddress: 's', City: 's', StateOrProvince: 's', PostalCode: 's', CountyOrParish: 's',
    Latitude: 'n', Longitude: 'n', LotSizeAcres: 'n', LotSizeSquareFeet: 'n', LivingArea: 'n',
    BedroomsTotal: 'i', BathroomsTotalInteger: 'i', BathroomsFull: 'i', BathroomsHalf: 'i', YearBuilt: 'i',
    ParcelNumber: 's', OnMarketDate: 'd', DaysOnMarket: 'i', ModificationTimestamp: 't',
    ListOfficeName: 's', ListAgentFullName: 's', OriginatingSystemName: 's', SourceSystemName: 's',
    InternetEntireListingDisplayYN: 'b', InternetAddressDisplayYN: 'b'
  };
  const SELECT = Object.keys(FIELDS).filter((k) => k !== 'SourceSystemName');

  // Lookup values from the Data Dictionary. Servers in "enum-type" mode send the members without spaces
  // (ActiveUnderContract); toDisplay() maps those back to the standard names.
  const STATUS = ['Active', 'Active Under Contract', 'Canceled', 'Closed', 'Coming Soon', 'Delete', 'Expired', 'Hold', 'Incomplete', 'Pending', 'Withdrawn'];
  const PROPERTY_TYPES = ['Business Opportunity', 'Commercial Lease', 'Commercial Sale', 'Farm', 'Land', 'Manufactured In Park',
    'Residential', 'Residential Income', 'Residential Lease'];
  const SUB_TYPES = ['Apartment', 'Cabin', 'Condominium', 'Duplex', 'Farm', 'Manufactured Home', 'Manufactured On Land', 'Mobile Home',
    'Quadruplex', 'Ranch', 'Single Family Residence', 'Townhouse', 'Triplex', 'Unimproved Land'];
  const pascal = (v) => v.replace(/[^A-Za-z0-9]/g, '');
  const DISPLAY = new Map([...STATUS, ...PROPERTY_TYPES, ...SUB_TYPES].map((v) => [pascal(v).toLowerCase(), v]));
  function toDisplay(v) {
    if (typeof v !== 'string') return null;
    const s = v.replace(/^.*'(.*)'$/, '$1').trim();     // a qualified literal like ns.StandardStatus'Active'
    return DISPLAY.get(pascal(s).toLowerCase()) || (s ? s : null);
  }

  /* ---------- cleaning ---------- */
  function text(v, max) {
    if (v === null || v === undefined || typeof v === 'object') return null;
    const s = String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return null;
    return s.length > (max || 120) ? s.slice(0, (max || 120) - 1) + '…' : s;
  }
  function number(v) {
    if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : null;
  }
  function yesNo(v) {
    if (v === true || v === false) return v;
    if (typeof v === 'string' && /^(true|false|y|n|yes|no)$/i.test(v.trim())) return /^(true|y|yes)$/i.test(v.trim());
    return null;
  }
  function date(v) {
    const s = text(v, 40);
    if (!s) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    return m && !isNaN(Date.parse(m[0] + 'T00:00:00Z')) ? m[0] : null;
  }
  function stamp(v) {
    const s = text(v, 40);
    const t = s ? Date.parse(s) : NaN;
    return isNaN(t) ? null : new Date(t).toISOString();
  }

  // One raw Property record (any source already mapped to RESO names) -> a clean listing, or null when it
  // has no key, no usable location, or the listing broker opted out of internet display.
  // Why normalize() turned a record away, for the ingest summary.
  function dropReason(rec) {
    if (!rec || typeof rec !== 'object') return 'not a record';
    if (!text(rec.ListingKey)) return 'no ListingKey';
    if (yesNo(rec.InternetEntireListingDisplayYN) === false) return 'not for internet display';
    return 'no usable location';
  }
  function normalize(rec, source) {
    if (!rec || typeof rec !== 'object') return null;
    const out = {};
    for (const [k, t] of Object.entries(FIELDS)) {
      const v = rec[k];
      let c = null;
      if (t === 's') c = text(v);
      else if (t === 'n') c = number(v);
      else if (t === 'i') { c = number(v); c = c === null ? null : Math.round(c); }
      else if (t === 'b') c = yesNo(v);
      else if (t === 'd') c = date(v);
      else if (t === 't') c = stamp(v);
      out[k] = c;
    }
    for (const k of ['StandardStatus', 'PropertyType', 'PropertySubType']) out[k] = toDisplay(rec[k]);
    if (!out.ListingKey) return null;
    if (out.InternetEntireListingDisplayYN === false) return null;     // IDX: the broker said not online
    const lat = out.Latitude, lng = out.Longitude;
    if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) return null;
    for (const k of ['ListPrice', 'LotSizeAcres', 'LotSizeSquareFeet', 'LivingArea', 'BedroomsTotal', 'BathroomsTotalInteger', 'DaysOnMarket']) {
      if (out[k] !== null && out[k] < 0) out[k] = null;
    }
    if (out.YearBuilt !== null && (out.YearBuilt < 1600 || out.YearBuilt > 2100)) out.YearBuilt = null;
    if (out.LotSizeAcres === null && out.LotSizeSquareFeet !== null) out.LotSizeAcres = +(out.LotSizeSquareFeet / 43560).toFixed(4);
    if (out.LotSizeAcres === null) {
      const area = number(rec.LotSizeArea), unit = text(rec.LotSizeUnits, 20);
      if (area !== null && area >= 0 && unit) {
        if (/^acres?$/i.test(unit)) out.LotSizeAcres = area;
        else if (/^square ?f(ee)?t$/i.test(unit)) out.LotSizeAcres = +(area / 43560).toFixed(4);
      }
    }
    if (out.StateOrProvince) out.StateOrProvince = out.StateOrProvince.toUpperCase();
    if (out.InternetAddressDisplayYN === false) out.UnparsedAddress = null;   // IDX: show the area, not the address
    if (!out.UnparsedAddress && out.InternetAddressDisplayYN !== false) {
      const street = [text(rec.StreetNumber, 20), text(rec.StreetDirPrefix, 4), text(rec.StreetName, 60), text(rec.StreetSuffix, 20)].filter(Boolean).join(' ');
      if (street) out.UnparsedAddress = street;
    }
    out.SourceSystemName = out.SourceSystemName || text(source, 40);
    return out;
  }

  /* ---------- RESO Web API (OData v4) ---------- */
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const coord = (v) => (+v).toFixed(6);
  // A literal for one lookup value: 'Active' in string mode, ns.StandardStatus'Active' in enum-type mode.
  function lookupLiteral(field, value, enumStyle, ns) {
    return enumStyle === 'enum-type' ? (ns || 'org.reso.metadata.enums') + '.' + field + q(pascal(value)) : q(value);
  }
  // $filter for a box, statuses and property types. Uses eq/or rather than "in", which older servers lack.
  function odataFilter(o) {
    o = o || {};
    const parts = [];
    if (o.box) {
      const [w, s, e, n] = o.box;
      parts.push(`Latitude ge ${coord(s)} and Latitude le ${coord(n)} and Longitude ge ${coord(w)} and Longitude le ${coord(e)}`);
    }
    for (const [field, vals] of [['StandardStatus', o.status], ['PropertyType', o.types]]) {
      if (!vals || !vals.length) continue;
      const any = vals.map((v) => `${field} eq ${lookupLiteral(field, v, o.enumStyle, o.ns)}`);
      parts.push(any.length > 1 ? '(' + any.join(' or ') + ')' : any[0]);
    }
    if (o.since) parts.push('ModificationTimestamp gt ' + new Date(o.since).toISOString());
    return parts.join(' and ');
  }
  function odataUrl(base, o) {
    o = o || {};
    const p = new URLSearchParams();
    const f = odataFilter(o);
    if (f) p.set('$filter', f);
    p.set('$select', (o.select || SELECT).join(','));
    p.set('$top', String(Math.max(1, Math.min(o.top || 200, 1000))));
    if (o.orderby !== false) p.set('$orderby', o.orderby || 'ListingKey');
    if (o.skip > 0) p.set('$skip', String(Math.floor(o.skip)));
    if (o.count) p.set('$count', 'true');
    // Spaces as %20 (some OData servers read "+" literally); "$" and "," left plain, which every server takes.
    const query = p.toString().replace(/\+/g, '%20').replace(/%24/g, '$').replace(/%2C/g, ',');
    return base.replace(/\/+$/, '') + '/' + (o.resource || 'Property') + '?' + query;
  }
  // Which way the server writes lookups, from its $metadata: an EnumType named StandardStatus means enum-type.
  function enumStyleFrom(metadataXml) {
    return /<EnumType\b[^>]*\bName="StandardStatus"/.test(String(metadataXml || '')) ? 'enum-type' : 'string';
  }
  // The fields of our subset that the server's Property entity actually has, so $select never names one it
  // lacks (a server answers 400 to that). Null when the document has no Property entity.
  function selectFrom(metadataXml) {
    const m = /<EntityType\b[^>]*\bName="Property"[^>]*>([\s\S]*?)<\/EntityType>/.exec(String(metadataXml || ''));
    if (!m) return null;
    const has = new Set([...m[1].matchAll(/<Property\b[^>]*\bName="([^"]+)"/g)].map((x) => x[1]));
    return SELECT.filter((k) => has.has(k));
  }
  function enumNamespace(metadataXml) {
    const m = /<Schema\b[^>]*\bNamespace="([^"]+)"[^>]*>(?:(?!<\/Schema>)[\s\S])*?<EnumType\b[^>]*\bName="StandardStatus"/.exec(String(metadataXml || ''));
    return m ? m[1] : null;
  }
  // An OData answer -> records, the next page (only on the same origin, so a token never leaves it) and the count.
  function parseOData(j, base) {
    if (!j || typeof j !== 'object') throw new Error('not JSON');
    if (j.error) throw new Error('RESO Web API: ' + (text(j.error.message, 200) || text(j.error.code, 40) || 'error'));
    const records = Array.isArray(j.value) ? j.value : [];
    let next = null;
    const raw = j['@odata.nextLink'];
    if (typeof raw === 'string' && raw) {
      try {
        const u = new URL(raw, base), b = new URL(base);
        if (u.origin === b.origin && /^https?:$/.test(u.protocol)) next = u.href;
      } catch (e) { next = null; }
    }
    const count = Number.isInteger(j['@odata.count']) ? j['@odata.count'] : null;
    return { records, next, count };
  }

  /* ---------- RentCast sale listings, mapped onto RESO ---------- */
  const RC_TYPES = {
    'Single Family': ['Residential', 'Single Family Residence'],
    Condo: ['Residential', 'Condominium'],
    Townhouse: ['Residential', 'Townhouse'],
    Manufactured: ['Residential', 'Manufactured Home'],
    'Multi-Family': ['Residential Income', null],
    Apartment: ['Residential Income', 'Apartment'],
    Land: ['Land', 'Unimproved Land']
  };
  // RESO PropertyType -> the RentCast types that make it up.
  const RC_FROM_RESO = {};
  for (const [rc, [t]] of Object.entries(RC_TYPES)) (RC_FROM_RESO[t] = RC_FROM_RESO[t] || []).push(rc);

  function fromRentCast(r) {
    if (!r || typeof r !== 'object' || r.id === undefined || r.id === null) return null;
    const [type, sub] = RC_TYPES[r.propertyType] || [null, null];
    const baths = number(r.bathrooms);
    const full = baths === null ? null : Math.floor(baths), half = baths === null ? null : (baths - Math.floor(baths) >= 0.25 ? 1 : 0);
    const lot = number(r.lotSize);
    return {
      ListingKey: 'rentcast:' + r.id,
      ListingId: r.mlsNumber,
      // RentCast says only Active or Inactive. Inactive does not say whether it sold, expired or was pulled.
      StandardStatus: r.status === 'Active' ? 'Active' : null,
      PropertyType: type, PropertySubType: sub,
      ListPrice: r.price, UnparsedAddress: r.formattedAddress, City: r.city, StateOrProvince: r.state, PostalCode: r.zipCode,
      CountyOrParish: r.county, Latitude: r.latitude, Longitude: r.longitude,
      LotSizeSquareFeet: lot, LotSizeAcres: lot === null ? null : +(lot / 43560).toFixed(4), LivingArea: r.squareFootage,
      BedroomsTotal: r.bedrooms, BathroomsFull: full, BathroomsHalf: half, BathroomsTotalInteger: full === null ? null : full + half,
      YearBuilt: r.yearBuilt, OnMarketDate: r.listedDate, DaysOnMarket: r.daysOnMarket, ModificationTimestamp: r.lastSeenDate,
      ListOfficeName: r.listingOffice && r.listingOffice.name, ListAgentFullName: r.listingAgent && r.listingAgent.name,
      OriginatingSystemName: r.mlsName, SourceSystemName: 'RentCast'
    };
  }
  const MI_PER_DEG = 69.0;
  // RentCast searches a circle, so a box becomes the circle around it; ingest() trims back to the box.
  function rentcastUrl(o) {
    const [w, s, e, n] = o.box, lat = (s + n) / 2, lng = (w + e) / 2;
    const dy = (n - s) / 2 * MI_PER_DEG, dx = (e - w) / 2 * MI_PER_DEG * Math.cos(lat * Math.PI / 180);
    const p = new URLSearchParams({
      latitude: lat.toFixed(6), longitude: lng.toFixed(6), radius: Math.min(100, Math.max(0.1, Math.hypot(dx, dy))).toFixed(2),
      status: (o.status && o.status[0] === 'Active') || !o.status ? 'Active' : 'Inactive', limit: String(o.limit || 500), offset: String(o.offset || 0)
    });
    const rc = [].concat(...(o.types || []).map((t) => RC_FROM_RESO[t] || []));
    if (rc.length) p.set('propertyType', rc.join('|'));
    return 'https://api.rentcast.io/v1/listings/sale?' + p.toString();
  }

  /* ---------- adapters ---------- */
  // An adapter: first(opts) -> request, then after each answer page(json, req) -> { records, next } where
  // next is the following request or null. A request is { url, headers }.
  // Servers page one of two ways: a server-driven @odata.nextLink, or none at all, leaving the client to
  // ask again with $skip (as the RESO reference server does). A full page with no next link means "ask
  // for the next $skip"; a short page means the end.
  function resoAdapter(cfg) {
    const base = cfg.base.replace(/\/+$/, '');
    const top = Math.max(1, Math.min(cfg.top || 200, 1000));
    const headers = () => Object.assign({ Accept: 'application/json' }, cfg.token ? { Authorization: 'Bearer ' + cfg.token } : {});
    const url = (o, skip) => odataUrl(base, Object.assign({}, o, { enumStyle: cfg.enumStyle, ns: cfg.ns, top, skip, select: cfg.select || undefined }));
    return {
      name: 'reso',
      source: cfg.sourceName || 'RESO Web API',
      first: (o) => ({ url: url(o, 0), headers: headers(), o, skip: 0 }),
      page(j, req) {
        const r = parseOData(j, base);
        let next = null;
        if (r.next) next = { url: r.next, headers: headers(), o: req && req.o, skip: null };
        else if (req && req.skip !== null && req.skip !== undefined && r.records.length >= top) {
          const skip = req.skip + r.records.length;
          next = { url: url(req.o, skip), headers: headers(), o: req.o, skip };
        }
        return { records: r.records, next, count: r.count };
      }
    };
  }
  function rentcastAdapter(cfg) {
    const limit = Math.max(1, Math.min(cfg.limit || 500, 500));
    const headers = { Accept: 'application/json', 'X-Api-Key': cfg.key };
    return {
      name: 'rentcast',
      source: 'RentCast',
      first: (o) => ({ url: rentcastUrl(Object.assign({}, o, { limit, offset: 0 })), headers, o, offset: 0 }),
      page(j, req) {
        if (j && !Array.isArray(j) && j.message) throw new Error('RentCast: ' + text(j.message, 200));
        const list = Array.isArray(j) ? j : [];
        const offset = req.offset + list.length;
        return {
          records: list.map(fromRentCast).filter(Boolean),
          next: list.length === limit ? { url: rentcastUrl(Object.assign({}, req.o, { limit, offset })), headers, o: req.o, offset } : null
        };
      }
    };
  }

  const inBox = (l, b) => l.Longitude >= b[0] && l.Longitude <= b[2] && l.Latitude >= b[1] && l.Latitude <= b[3];
  // Page through one adapter. fetchJson(url, headers) -> parsed JSON (throws on HTTP errors). Stops at
  // maxPages or maxRecords, de-duplicates by ListingKey, and keeps only listings inside the box.
  async function ingest(adapter, opts, fetchJson) {
    opts = opts || {};
    const maxPages = opts.maxPages || 20, maxRecords = opts.maxRecords || 5000;
    const seen = new Map(), reasons = {};
    let req = adapter.first(opts), pages = 0, raw = 0, dropped = 0, count = null, truncated = false;
    while (req) {
      if (pages >= maxPages || seen.size >= maxRecords) { truncated = true; break; }
      const j = await fetchJson(req.url, req.headers);
      pages++;
      const r = adapter.page(j, req);
      if (r.count !== undefined && r.count !== null) count = r.count;
      for (const rec of r.records) {
        raw++;
        const l = normalize(rec, adapter.source);
        if (!l || (opts.box && !inBox(l, opts.box))) {
          dropped++;
          const why = l ? 'outside the box' : dropReason(rec);
          reasons[why] = (reasons[why] || 0) + 1;
          continue;
        }
        if (seen.has(l.ListingKey)) continue;
        if (seen.size >= maxRecords) { truncated = true; continue; }
        seen.set(l.ListingKey, l);
      }
      req = r.next;
    }
    return { listings: [...seen.values()], pages, raw, dropped, reasons, count, truncated };
  }

  /* ---------- output: one GeoJSON file the page can load ---------- */
  function toGeoJSON(listings, meta) {
    return {
      type: 'FeatureCollection',
      metadata: Object.assign({ format: 'RESO Data Dictionary 2.0 Property (subset)', count: listings.length }, meta || {}),
      features: listings.map((l) => ({ type: 'Feature', id: l.ListingKey, geometry: { type: 'Point', coordinates: [l.Longitude, l.Latitude] }, properties: l }))
    };
  }
  // And back, for the page: every feature is cleaned again, since the file is just data.
  function fromGeoJSON(j) {
    const feats = j && Array.isArray(j.features) ? j.features : [];
    return feats.map((f) => normalize(f && f.properties, null)).filter(Boolean);
  }

  return {
    FIELDS, SELECT, STATUS, PROPERTY_TYPES, SUB_TYPES, RC_TYPES, toDisplay, normalize, dropReason,
    odataFilter, odataUrl, enumStyleFrom, enumNamespace, selectFrom, parseOData, fromRentCast, rentcastUrl,
    resoAdapter, rentcastAdapter, ingest, toGeoJSON, fromGeoJSON
  };
});
