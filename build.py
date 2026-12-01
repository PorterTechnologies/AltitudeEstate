#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Inline Leaflet + app CSS/JS into one self-contained dist/index.html.

Set CARTO_KEY (a free key from carto.com/basemaps/apikey) to enable the dark base map and place
names. A map-tile key is visible in the built page by design; restrict it to your domain at CARTO.

The page carries a Content-Security-Policy that allows only its own inline scripts and styles (by
SHA-256 hash) and only the map, elevation and search hosts it uses.
"""
import base64
import hashlib
import os
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent
LEAF = ROOT / "node_modules/leaflet/dist"
KEY_RE = re.compile(r"[A-Za-z0-9._~:=+/-]{8,300}")

# Hosts the page talks to. 'self' in connect-src lets the local test server stand in for the DEM host.
# The map-feature hosts must match OVERLAY_HOSTS in src/core.js (a unit test checks they do).
IMG_HOSTS = ["https://basemaps.cartocdn.com", "https://basemap.nationalmap.gov",
             "https://tigerweb.geo.census.gov", "https://earthquake.usgs.gov", "https://apps.fs.usda.gov",
             "https://services.arcgis.com", "https://hazards.fema.gov"]
# The parcel hosts must match PARCEL_HOSTS in src/core.js (a unit test checks they do).
CONNECT_HOSTS = ["https://s3.amazonaws.com", "https://nominatim.openstreetmap.org",
                 "https://services1.arcgis.com", "https://services2.arcgis.com", "https://gis.limestonecounty-al.gov"]


def read(p):
    return pathlib.Path(p).read_text(encoding="utf-8")


def sha256(text):
    return "'sha256-" + base64.b64encode(hashlib.sha256(text.encode("utf-8")).digest()).decode() + "'"


def csp_for(html):
    scripts = re.findall(r"<script>(.*?)</script>", html, flags=re.S)
    styles = re.findall(r"<style>(.*?)</style>", html, flags=re.S)
    return "; ".join([
        "default-src 'none'",
        "script-src " + " ".join(sha256(s) for s in scripts),
        "style-src " + " ".join(sha256(s) for s in styles),
        "img-src 'self' data: blob: " + " ".join(IMG_HOSTS),
        "connect-src 'self' " + " ".join(CONNECT_HOSTS),
        "base-uri 'none'",
        "form-action 'none'",
        "object-src 'none'",
    ])


def build(carto_key="", out=None):
    tpl = read(ROOT / "src/index.template.html")
    leaflet_js = re.sub(r"//# sourceMappingURL=.*$", "", read(LEAF / "leaflet.js"), flags=re.M)
    carto_key = (carto_key or "").strip()
    if carto_key and not KEY_RE.fullmatch(carto_key):
        raise SystemExit("CARTO_KEY contains characters a map key should not have")
    app_js = read(ROOT / "src/app.js")
    assert app_js.count("__CARTO_KEY__") == 1, "CARTO key placeholder missing from app.js"
    app_js = app_js.replace("__CARTO_KEY__", carto_key)
    parts = {
        "/*LEAFLET_CSS*/": read(LEAF / "leaflet.css"),
        # Porter Tech theme kit (src/pt-theme.*, copies of PorterTechnologies/vibecoded theme/) goes first.
        "/*APP_CSS*/": read(ROOT / "src/pt-theme.css") + read(ROOT / "src/app.css"),
        "/*LEAFLET_JS*/": leaflet_js,
        "/*PT_THEME_JS*/": read(ROOT / "src/pt-theme.js"),
        "/*CORE_JS*/": read(ROOT / "src/core.js"),
        "/*APP_JS*/": app_js,
    }
    for key, body in parts.items():
        assert tpl.count(key) == 1, f"placeholder {key} missing"
        assert "</script" not in body.lower() and "</style" not in body.lower(), f"{key} would break out of its tag"
        tpl = tpl.replace(key, body)
    assert tpl.count("/*CSP*/") == 1, "CSP placeholder missing"
    tpl = tpl.replace("/*CSP*/", csp_for(tpl))
    out = pathlib.Path(out) if out else ROOT / "dist/index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(tpl, encoding="utf-8")
    return out


def main():
    carto_key = os.environ.get("CARTO_KEY", "")
    out = build(carto_key, sys.argv[1] if len(sys.argv) > 1 else None)
    print("CARTO key:", "set" if carto_key.strip() else "not set (relief view without base map or place names)")
    print(f"wrote {out} ({out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
