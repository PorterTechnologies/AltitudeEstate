# SPDX-License-Identifier: AGPL-3.0-or-later
"""Map features in the layers menu (O01-O12 in TESTS.md): state and county lines, lakes and rivers,
fault lines, national forests, parks and public land, and FEMA flood zones.

The services' image requests are answered with a stand-in PNG by conftest.py, so these tests check what
the page asks for, where the images land and how the menu behaves, without reaching the real services.
"""
from urllib.parse import parse_qs, urlparse

import pytest

KNOX = (35.96, -83.92)
IDS = ["states", "counties", "water", "faults", "forests", "public", "flood"]
SERVICE = {
    "states": "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/export?",
    "counties": "https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/export?",
    "water": "https://basemap.nationalmap.gov/arcgis/rest/services/USGSHydroCached/MapServer/tile/",
    "faults": "https://earthquake.usgs.gov/arcgis/rest/services/haz/Qfaults/MapServer/export?",
    "forests": "https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_ForestSystemBoundaries_01/MapServer/export?",
    "public": "https://services.arcgis.com/v01gqwM5QqNysAAi/ArcGIS/rest/services/PADUS3_0Manager_Type/MapServer/tile/",
    "flood": "https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/export?",
}


def q(url):
    return {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}


def open_menu(a):
    if a.page.is_hidden("#layersPop"):
        a.close_sheet()
        a.press("#btnLayers")
        a.page.wait_for_selector("#layersPop", state="visible")


def toggle(a, oid):
    open_menu(a)
    a.page.locator("#ov-" + oid).scroll_into_view_if_needed()
    a.press("#ov-" + oid)
    a.page.wait_for_timeout(250)


def hits(a, oid):
    return [u for u in a.overlay_hits if u.startswith(SERVICE[oid])
            and (oid not in ("states", "counties") or q(u)["layers"] == ("show:0,2,4,6,8,10,12,14" if oid == "states" else "show:1,3,5,7,9,11,13"))]


def wait_hits(a, oid, timeout=15000):
    a.page.wait_for_function("(id) => { const l = window.__ae.ovLayers[id]; return !!l && l._loading === false; }",
                             arg=oid, timeout=timeout)
    a.page.wait_for_timeout(200)
    return hits(a, oid)


def tiles(a, oid):
    """Loaded tile images of one overlay: [{src, pane, cls}]."""
    return a.page.evaluate("""(id) => [...document.querySelectorAll('.leaflet-overlays-pane .ov-' + id + ' img.leaflet-tile-loaded')]
        .map((i) => ({ src: i.src, pane: i.closest('.leaflet-pane').className }))""", oid)


def test_O01_menu_lists_seven_features_all_off_and_nothing_loads(open_app):
    a = open_app(phone=False)
    open_menu(a)
    labels = a.page.eval_on_selector_all("#ovList label", "ls => ls.map((l) => l.textContent.trim())")
    assert labels == ["State lines", "County lines", "Lakes, rivers and streams", "Fault lines",
                      "National forests", "Parks and public land", "FEMA flood zones"]
    assert not any(a.page.is_checked("#ov-" + i) for i in IDS)
    assert a.S("ov") == []
    assert a.overlay_hits == []
    assert a.errors == [] and a.csp() == []


def test_O02_state_lines_load_as_export_tiles_for_the_view(open_app):
    a = open_app(phone=False)
    a.view(*KNOX, 8)
    toggle(a, "states")
    got = wait_hits(a, "states")
    assert got, "no state-line tiles were requested"
    for u in got:
        p = q(u)
        assert p["size"] == "256,256" and "dpi" not in p          # desktop is 1x
        assert p["bboxSR"] == "3857" and p["transparent"] == "true" and p["f"] == "image"
        xmin, ymin, xmax, ymax = map(float, p["bbox"].split(","))
        assert abs((xmax - xmin) - 2 * 20037508.342789244 / 2 ** 8) < 1   # one zoom-8 tile wide
    # Knoxville's own tile is among them.
    x = -83.92 / 180 * 20037508.342789244
    assert any(float(q(u)["bbox"].split(",")[0]) <= x <= float(q(u)["bbox"].split(",")[2]) for u in got)
    shown = tiles(a, "states")
    assert shown and all("leaflet-overlays-pane" in t["pane"] for t in shown)
    assert a.S("ov") == ["states"]
    assert a.errors == [] and a.csp() == []


def test_O03_a_phone_asks_for_sharp_512px_tiles(open_app):
    a = open_app(phone=True)
    a.view(*KNOX, 9)
    toggle(a, "counties")
    got = wait_hits(a, "counties")
    assert got
    assert all(q(u)["size"] == "512,512" and q(u)["dpi"] == "192" for u in got)
    assert a.errors == [] and a.csp() == []


def test_O04_turning_a_feature_off_removes_it_and_the_choice_is_remembered(open_app):
    a = open_app(phone=False)
    a.view(*KNOX, 8)
    toggle(a, "states")
    toggle(a, "water")
    wait_hits(a, "water")
    toggle(a, "states")
    assert a.page.evaluate("!window.__ae.map.hasLayer(window.__ae.ovLayers.states)")
    assert a.page.evaluate("window.__ae.map.hasLayer(window.__ae.ovLayers.water)")
    assert a.page.locator(".leaflet-overlays-pane .ov-states").count() == 0
    assert a.S("ov") == ["water"]
    a.page.wait_for_timeout(300)
    a.page.reload()
    a.page.wait_for_function("() => !!window.__ae")
    assert a.S("ov") == ["water"]
    open_menu(a)
    assert a.page.is_checked("#ov-water") and not a.page.is_checked("#ov-states")
    assert a.page.evaluate("window.__ae.map.hasLayer(window.__ae.ovLayers.water)"), "a remembered feature is drawn on load"


def test_O05_water_and_public_land_use_cached_tiles(open_app):
    a = open_app(phone=False)
    a.view(*KNOX, 11)
    toggle(a, "water")
    toggle(a, "public")
    for oid in ("water", "public"):
        got = wait_hits(a, oid)
        assert got, oid
        for u in got:
            z, y, x = map(int, urlparse(u).path.rsplit("/", 3)[1:])
            assert z == (11 if oid == "water" else 9), (oid, u)    # public land stops at its cache's zoom 9
            assert "?" not in u
    assert a.page.evaluate("window.__ae.ovLayers.public.options.opacity") == 0.5
    assert a.errors == [] and a.csp() == []


def test_O06_flood_zones_wait_for_street_zoom_and_the_hint_says_so(open_app):
    a = open_app(phone=False)
    a.view(*KNOX, 12)
    toggle(a, "flood")
    a.page.keyboard.press("Escape")          # close the menu so the hint can show
    a.page.wait_for_selector("#layersPop", state="hidden")
    a.page.wait_for_timeout(300)
    assert hits(a, "flood") == []
    assert a.visible("#hint") and a.text("#hint") == "Zoom in to see property lines and flood zones."
    a.view(*KNOX, 14)
    got = wait_hits(a, "flood")
    assert got and all(q(u)["layers"] == "show:28" for u in got)
    assert not a.visible("#hint")
    assert a.errors == [] and a.csp() == []


def test_O07_features_sit_between_the_colours_and_the_property_lines(open_app):
    a = open_app(phone=False)
    z = a.page.evaluate("""() => ['terrain', 'overlays', 'parcels', 'labels']
        .map((p) => +getComputedStyle(window.__ae.map.getPane(p)).zIndex)""")
    assert z == sorted(z) and z[0] < z[1] < z[2]
    assert a.page.evaluate("getComputedStyle(window.__ae.map.getPane('overlays')).pointerEvents") == "none"
    a.view(*KNOX, 8)
    for oid in ("public", "counties", "states"):
        toggle(a, oid)
    order = a.page.evaluate("""() => ['public', 'counties', 'states']
        .map((id) => +window.__ae.ovLayers[id].getContainer().style.zIndex)""")
    assert order[0] < order[1] < order[2], "fills under county lines under state lines"


def test_O08_tapping_the_map_through_a_feature_still_reads_the_ground(open_app):
    a = open_app(phone=True)
    a.view(*KNOX, 13)
    toggle(a, "states")
    toggle(a, "counties")
    a.page.keyboard.press("Escape")
    r = a.tap_latlng(KNOX[0], KNOX[1], 13)
    assert isinstance(r.get("m"), (int, float)) and "slope" in r
    assert a.visible("#info")


@pytest.mark.parametrize("scheme", ["dark", "light"])
def test_O09_state_and_county_lines_are_retinted_for_the_theme(open_app, scheme):
    a = open_app(phone=False, color_scheme=scheme)
    a.view(*KNOX, 8)
    toggle(a, "states")
    toggle(a, "counties")
    f = a.page.evaluate("""() => ['states', 'counties'].map((id) => getComputedStyle(window.__ae.ovLayers[id].getContainer()).filter)""")
    assert "sepia(1)" in f[0]
    if scheme == "dark":
        assert "brightness(1.2)" in f[0] and f[1] == "brightness(1.55)"
    else:
        assert "brightness(0.62)" in f[0] and f[1] == "brightness(0.45)"


def test_O10_the_theme_button_retints_features_already_on(open_app):
    a = open_app(phone=False, color_scheme="dark")
    a.view(*KNOX, 8)
    toggle(a, "counties")
    a.page.keyboard.press("Escape")
    before = a.page.evaluate("getComputedStyle(window.__ae.ovLayers.counties.getContainer()).filter")
    a.press("[data-pt-toggle]")
    a.page.wait_for_timeout(350)
    after = a.page.evaluate("getComputedStyle(window.__ae.ovLayers.counties.getContainer()).filter")
    assert before == "brightness(1.55)" and after == "brightness(0.45)"


def test_O11_every_feature_at_once_loads_from_each_service_with_credits(open_app):
    a = open_app(phone=False)
    a.view(*KNOX, 14, idle=False)
    for oid in IDS:
        toggle(a, oid)
    for oid in IDS:
        if oid != "public":                  # public land stops at zoom 11 (O13), so it is checked further out
            assert wait_hits(a, oid), oid
    a.view(*KNOX, 11, idle=False)
    assert wait_hits(a, "public")
    credits = a.text(".leaflet-control-attribution")
    for c in ["U.S. Census Bureau TIGERweb", "USGS National Hydrography Dataset", "USGS Quaternary Fault and Fold Database",
              "USDA Forest Service", "USGS PAD-US 3.0", "FEMA National Flood Hazard Layer"]:
        assert c in credits, c
    assert a.csp() == [], "every service host is allowed by the page's CSP"
    assert a.errors == []


@pytest.mark.parametrize("device", ["Pixel 7", "iPhone 14"])
def test_O12_on_a_phone_the_whole_menu_fits_or_scrolls(open_app, device):
    a = open_app(device=device)
    open_menu(a)
    box = a.page.evaluate("""() => { const p = document.getElementById('layersPop'), r = p.getBoundingClientRect();
        return { bottom: r.bottom, vh: innerHeight, sh: p.scrollHeight, ch: p.clientHeight }; }""")
    assert box["bottom"] <= box["vh"], "the menu stays on screen"
    a.page.locator("#ov-flood").scroll_into_view_if_needed()
    r = a.page.evaluate("document.getElementById('ov-flood').getBoundingClientRect().bottom")
    assert r <= box["vh"]
    a.press("#ov-flood")
    a.page.wait_for_timeout(200)
    assert a.S("ov") == ["flood"]


def test_O13_public_land_hides_close_in_and_flood_tiles_draw_at_street_scale(open_app):
    a = open_app(phone=False)
    a.view(*KNOX, 12)
    toggle(a, "public")
    toggle(a, "flood")
    a.page.keyboard.press("Escape")
    a.page.wait_for_selector("#layersPop", state="hidden")
    a.page.wait_for_timeout(300)
    assert a.text("#hint") == "Zoom in to see property lines and flood zones. Zoom out to see parks and public land."
    assert tiles(a, "public") == []
    a.view(*KNOX, 14)
    got = wait_hits(a, "flood")
    assert got and all(q(u)["size"] == "512,512" and q(u)["dpi"] == "96" for u in got)
    assert a.text("#hint") == "Zoom out to see parks and public land." and tiles(a, "public") == []
    a.view(*KNOX, 11)
    assert wait_hits(a, "public") and a.text("#hint") == "Zoom in to see flood zones."
    assert a.errors == [] and a.csp() == []
