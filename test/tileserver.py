#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Local test server: serves the built page (at / and at /vibecoded/AltitudeEstate/) plus synthetic
terrarium elevation tiles.

GET /t/{z}/{x}/{y}.png -> terrarium PNG computed from an analytic terrain function, so the
app's decoding, slope and readout math can be checked against known values offline.
GET /parcels/{name}/query?geometry=w,s,e,n&... -> an ArcGIS-style GeoJSON answer holding a grid of
square test lots (PARCEL_STEP degrees a side) that touch the box, capped at resultRecordCount.
GET /parcels/empty/query?... -> the same answer with no lots.
"""
import io
import json
import math
import re
import sys
import threading
import urllib.parse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

import numpy as np
from PIL import Image


def elev_m(lat, lon):
    """Fake southern-Appalachian terrain in metres: plateau, ridge-and-valley, a big massif."""
    lat = np.asarray(lat, dtype=np.float64)
    lon = np.asarray(lon, dtype=np.float64)
    base = 180 + 55 * (lat - 33.5)
    massif = 1500 * np.exp(-0.5 * (((lon + 83.45) / 0.38) ** 2 + ((lat - 35.62) / 0.22) ** 2))
    blue = 800 * np.exp(-0.5 * (((lon + 82.6) / 0.5) ** 2 + ((lat - 35.9) / 0.6) ** 2))
    t = (lon + 84.2) * np.cos(0.55) - (lat - 35.8) * np.sin(0.55)
    ridges = 160 * np.sin(t * 40) ** 2 * np.exp(-0.5 * ((lon + 84.3) / 0.5) ** 2)
    plateau = 380 / (1 + np.exp((lon + 85.15) * 14)) * np.exp(-0.5 * ((lat - 35.6) / 1.2) ** 2)
    fine = 12 * np.sin(lat * 110) * np.cos(lon * 90)
    return base + massif + blue + ridges + plateau + fine


SUBPATH = "/vibecoded/AltitudeEstate/"
_CACHE = {}
_LOCK = threading.Lock()


def tile_png(z, x, y):
    key = (z, x, y)
    with _LOCK:
        if key in _CACHE:
            return _CACHE[key]
    n = 2 ** z
    acc = np.zeros((256, 256))
    for oy in (0.25, 0.75):                        # 2x2 box filter, like real downsampled DEM tiles
        for ox in (0.25, 0.75):
            lon = (x * 256 + np.arange(256) + ox) / (256 * n) * 360 - 180
            py = (y * 256 + np.arange(256) + oy) / (256 * n)
            lat = np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * py))))
            LON, LAT = np.meshgrid(lon, lat)
            acc += elev_m(LAT, LON)
    v = acc / 4 + 32768
    r = np.floor(v / 256)
    g = np.floor(v) - r * 256
    b = np.floor((v - np.floor(v)) * 256)
    rgb = np.stack([r, g, b], -1).clip(0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(rgb, "RGB").save(buf, "PNG")
    data = buf.getvalue()
    with _LOCK:
        _CACHE[key] = data
    return data


PARCEL_STEP = 0.002


def parcel_grid(box, limit):
    """Square lots on a fixed grid, keyed G{i}_{j}, so a lot on a cell edge comes back the same from both cells."""
    w, s, e, n = box
    feats = []
    for j in range(math.floor(s / PARCEL_STEP), math.floor(n / PARCEL_STEP) + 1):
        for i in range(math.floor(w / PARCEL_STEP), math.floor(e / PARCEL_STEP) + 1):
            x0, y0 = round(i * PARCEL_STEP, 6), round(j * PARCEL_STEP, 6)
            x1, y1 = round(x0 + PARCEL_STEP, 6), round(y0 + PARCEL_STEP, 6)
            pid = f"G{i}_{j}"
            link = (f"https://assessment.cot.tn.gov/RE_Assessment/ParcelDetail.aspx?p={pid}" if (i + j) % 2 == 0
                    else "https://evil.example/steal")
            feats.append({"type": "Feature", "id": len(feats) + 1,
                          "properties": {"PARCELID": pid, "OWNER": f"TEST OWNER {abs(i) % 97}", "ADDRESS": f"TEST RD {abs(j) % 900 + 1}",
                                         "DEEDAC": 2.5, "COUNTY_NAME": "Testing", "LINK": link},
                          "geometry": {"type": "Polygon", "coordinates": [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]]}})
    more = len(feats) > limit
    return {"type": "FeatureCollection", "features": feats[:limit], "properties": {"exceededTransferLimit": True} if more else {}}


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        # /dead/... stands in for an elevation host that is down.
        if self.path.startswith("/dead/"):
            self.send_response(503)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        # Serve the page under the same subpath as the live site, too.
        if self.path.startswith(SUBPATH):
            self.path = "/" + self.path[len(SUBPATH):]
        pm = re.match(r"^/parcels/\w+/query\?(.*)$", self.path)
        if pm:
            q = urllib.parse.parse_qs(pm.group(1))
            box = [float(v) for v in q["geometry"][0].split(",")]
            # /parcels/empty/ answers with no lots, like the statewide layer over a county it skips.
            grid = ({"type": "FeatureCollection", "features": []} if self.path.startswith("/parcels/empty/")
                    else parcel_grid(box, int(q.get("resultRecordCount", ["1000"])[0])))
            body = json.dumps(grid).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/geo+json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        m = re.match(r"^/t/(\d+)/(\d+)/(\d+)\.png$", self.path)
        if not m:
            return super().do_GET()
        z, x, y = (int(v) for v in m.groups())
        data = tile_png(z, x, y)
        self.send_response(200)
        self.send_header("Content-Type", "image/png")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def serve(root, port=0):
    """Start the server on a background thread; returns (server, port)."""
    srv = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=str(root)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, srv.server_address[1]


if __name__ == "__main__":
    root = sys.argv[1]
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
    ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=root)).serve_forever()
