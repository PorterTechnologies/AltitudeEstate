# SPDX-License-Identifier: AGPL-3.0-or-later
"""Browser test harness: the built page + synthetic terrain tiles, driven by Playwright (Chromium).

Every external request is blocked except place search, which a test can answer with canned results.
Run: python3 build.py && python3 -m pytest test/e2e   (set CHROME=/path/to/chrome to use a local Chrome)
"""
import json
import math
import os
import pathlib
import sys

import pytest
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from tileserver import elev_m, serve  # noqa: E402

DIST = HERE.parent.parent / "dist"
SHOTS = HERE.parent / "shots"
STORE = "altitude-estate:v1"
M_PER_DEG = 2 * math.pi * 6378137.0 / 360
PHONE = dict(viewport={"width": 412, "height": 915}, device_scale_factor=2.625, is_mobile=True, has_touch=True)
DESKTOP = dict(viewport={"width": 1280, "height": 800}, device_scale_factor=1)

# Runs before the page's own scripts: point the DEM at the local server, record CSP violations and
# copies, and hide the Web Share API so "Share spot" takes the copy-link path.
INIT = """
window.AE_CONFIG = { demUrl: location.origin + '__DEM__{z}/{x}/{y}.png', parcelSources: __PARCELS__ };
window.__csp = [];
window.__copied = [];
document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied.push(String(t)); } }, configurable: true });
"""


# One synthetic parcel layer over the test terrain (east Tennessee), served by tileserver.py.
PARCEL_FIELDS = {"owner": "OWNER", "addr": "ADDRESS", "acres": "DEEDAC", "pid": "PARCELID", "county": "COUNTY_NAME", "link": "LINK"}


def parcel_source(path="/parcels/test", max=1000, fields=PARCEL_FIELDS):
    """JS source for one entry of AE_CONFIG.parcelSources (its url is on the test server)."""
    return ("{ id: 'test', state: 'TN', url: location.origin + %s, bbox: [-85.0, 35.0, -82.0, 36.5], max: %d, fields: %s, "
            "linkHost: 'assessment.cot.tn.gov', credit: 'Test' }" % (json.dumps(path), max, json.dumps(fields)))


# Map-feature (overlay) services. Their image requests are answered with a small stand-in PNG and
# recorded, so tests can check what the page asked for without reaching the real services.
OVERLAY_HOSTS = ("https://tigerweb.geo.census.gov/", "https://earthquake.usgs.gov/", "https://apps.fs.usda.gov/",
                 "https://services.arcgis.com/", "https://hazards.fema.gov/",
                 "https://basemap.nationalmap.gov/arcgis/rest/services/USGSHydroCached/")


def _png(w, h, rgba):
    """A plain one-colour RGBA PNG."""
    import struct
    import zlib

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)
    raw = b"".join(b"\x00" + bytes(rgba) * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


STAND_IN_PNG = _png(8, 8, (153, 153, 153, 255))


def analytic(lat, lon):
    """True elevation (m), slope (%) and downhill aspect (deg) of the synthetic terrain."""
    e = float(elev_m(lat, lon))
    d = 1e-5
    ge = (float(elev_m(lat, lon + d)) - float(elev_m(lat, lon - d))) / (2 * d * M_PER_DEG * math.cos(math.radians(lat)))
    gn = (float(elev_m(lat + d, lon)) - float(elev_m(lat - d, lon))) / (2 * d * M_PER_DEG)
    slope = math.hypot(ge, gn) * 100
    aspect = (math.degrees(math.atan2(-ge, -gn)) + 360) % 360
    return e, slope, aspect


class App:
    """One open page plus helpers for the app's state and controls."""

    def __init__(self, page, base, phone):
        self.page, self.base, self.phone = page, base, phone
        self.errors, self.searches, self.overlay_hits = [], [], []
        self.nominatim = None      # callable(url) -> (status, json body)

    # -- network --
    def route(self, route):
        url = route.request.url
        if url.startswith(self.base):
            return route.continue_()
        if url.startswith(OVERLAY_HOSTS):
            self.overlay_hits.append(url)
            return route.fulfill(status=200, content_type="image/png", body=STAND_IN_PNG)
        if url.startswith("https://nominatim.openstreetmap.org/") and self.nominatim:
            self.searches.append(url)
            status, body = self.nominatim(url)
            return route.fulfill(status=status, content_type="application/json", body=json.dumps(body),
                                 headers={"Access-Control-Allow-Origin": "*"})
        if url.startswith("https://nominatim.openstreetmap.org/"):
            self.searches.append(url)
        return route.abort()

    # -- state --
    def S(self, key=None):
        s = self.page.evaluate("JSON.parse(JSON.stringify(window.__ae.S))")
        return s if key is None else s[key]

    def stats(self):
        return self.page.evaluate("window.__ae.stats()")

    def wait_idle(self, timeout=60000):
        self.page.wait_for_function(
            "() => window.__ae && window.__ae.stats().ok > 0 && window.__ae.stats().pending === 0", timeout=timeout)
        self.page.wait_for_timeout(350)

    def text(self, sel):
        return self.page.inner_text(sel)

    def visible(self, sel):
        return self.page.is_visible(sel)

    # -- input --
    def press(self, sel):
        (self.page.tap if self.phone else self.page.click)(sel)

    def press_at(self, x, y):
        if self.phone:
            self.page.touchscreen.tap(x, y)
        else:
            self.page.mouse.click(x, y)

    def open_sheet(self):
        if self.page.get_attribute("#sheetToggle", "aria-expanded") != "true":
            self.press("#sheetToggle")
            self.page.wait_for_timeout(450)

    def close_sheet(self):
        if self.page.get_attribute("#sheetToggle", "aria-expanded") == "true":
            self.press("#sheetToggle")
            self.page.wait_for_timeout(450)

    def set_range_input(self, el_id, value):
        self.page.evaluate(
            "([id, v]) => { const r = document.getElementById(id); r.value = v; r.dispatchEvent(new Event('input', {bubbles: true})); }",
            [el_id, value])

    def type_into(self, sel, text):
        self.page.fill(sel, text)
        self.page.press(sel, "Enter")
        self.page.wait_for_timeout(100)

    def view(self, lat, lng, z, idle=True):
        self.page.evaluate("([a, b, z]) => window.__ae.map.setView([a, b], z, {animate: false})", [lat, lng, z])
        if idle:
            self.wait_idle()

    def tap_latlng(self, lat, lng, z=13):
        """Centre the map on a point, tap it, and wait for the readout."""
        self.close_sheet()
        self.view(lat, lng, z)
        x, y = self.page.evaluate("([a, b]) => { const p = window.__ae.map.latLngToContainerPoint([a, b]); return [p.x, p.y]; }", [lat, lng])
        self.press_at(x, y)
        self.page.wait_for_function("() => window.__ae.last() !== null", timeout=30000)
        self.page.wait_for_timeout(200)
        return self.page.evaluate("window.__ae.last()")

    def toast(self):
        return self.page.inner_text("#toast") if self.visible("#toast") else ""

    def wait_toast(self, needle, timeout=15000):
        self.page.wait_for_function(
            "(t) => { const e = document.getElementById('toast'); return !e.hidden && e.textContent.includes(t); }",
            arg=needle, timeout=timeout)

    def csp(self):
        return self.page.evaluate("window.__csp")

    def copied(self):
        return self.page.evaluate("window.__copied")


@pytest.fixture(scope="session")
def server():
    assert (DIST / "index.html").exists(), "build first: python3 build.py"
    srv, port = serve(DIST)
    yield f"http://127.0.0.1:{port}"
    srv.shutdown()


@pytest.fixture(scope="session")
def pw():
    with sync_playwright() as p:
        yield p


@pytest.fixture(scope="session")
def browser(pw):
    b = pw.chromium.launch(executable_path=os.environ.get("CHROME") or None, args=["--no-sandbox"])
    yield b
    b.close()


@pytest.fixture(scope="session")
def webkit(pw):
    """Safari's engine, for the iPhone profiles. CI installs it next to Chromium."""
    b = pw.webkit.launch()
    yield b
    b.close()


@pytest.fixture
def open_app(browser, server, request, pw):
    """open_app(path='/index.html', phone=True, dem='/t/', storage=None, wait=True, device=None, parcels=None, **context options) -> App

    device names a Playwright device profile ("iPhone 14", "Pixel 7"); it picks that device's
    screen, touch and browser engine, so iPhone profiles run in WebKit. parcels is the JS for one
    parcel source (see parcel_source); the default is the synthetic grid on the test server."""
    opened = []

    def _open(path="/index.html", phone=True, dem="/t/", storage=None, wait=True, nominatim=None, device=None, parcels=None, **ctx_kw):
        engine = browser
        if device:
            kw = dict(pw.devices[device])
            if kw.pop("default_browser_type", "chromium") == "webkit":
                engine = request.getfixturevalue("webkit")
            phone = bool(kw.get("has_touch"))
        else:
            kw = dict(PHONE if phone else DESKTOP)
        kw["locale"] = "en-US"
        kw.update(ctx_kw)
        ctx = engine.new_context(**kw)
        ctx.add_init_script(INIT.replace("__DEM__", dem).replace("__PARCELS__", "[" + (parcels or parcel_source()) + "]"))
        if storage is not None:
            # Only before the first load, so a reload sees what the app itself saved.
            ctx.add_init_script(
                "if (!sessionStorage.getItem('__seeded')) { sessionStorage.setItem('__seeded', '1'); "
                f"localStorage.setItem({json.dumps(STORE)}, {json.dumps(storage)}); }}")
        page = ctx.new_page()
        app = App(page, server, phone)
        app.nominatim = nominatim
        page.on("pageerror", lambda e: app.errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: app.errors.append(f"console: {m.text}")
                if m.type == "error" and "Failed to load resource" not in m.text else None)
        page.route("**/*", app.route)
        opened.append((ctx, app))
        page.goto(server + path)
        page.wait_for_function("() => !!window.__ae", timeout=30000)
        if wait:
            app.wait_idle()
        return app

    yield _open
    failed = getattr(request.node, "rep_call", None)
    for i, (ctx, app) in enumerate(opened):
        if failed is not None and failed.failed:
            SHOTS.mkdir(exist_ok=True)
            try:
                app.page.screenshot(path=str(SHOTS / f"{request.node.name}_{i}.png"))
            except Exception:  # noqa: BLE001 - best effort
                pass
        ctx.close()


@pytest.fixture
def app(open_app):
    return open_app()


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    rep = outcome.get_result()
    if rep.when == "call":
        item.rep_call = rep
