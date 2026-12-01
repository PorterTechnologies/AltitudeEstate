# SPDX-License-Identifier: AGPL-3.0-or-later
"""Property lines: lots drawn from a parcel service, coloured by how much of each lot the highlight
covers, with a lot card on tap. The parcel service is the synthetic grid in tileserver.py (square
0.002-degree lots over the test terrain). Numbered P01... to match TESTS.md."""
import json
import urllib.parse

import pytest

from conftest import analytic, parcel_source

FT = 3.28084
# East flank of the synthetic massif: the ground rises steadily to the east across the view.
LAT, LNG = 35.62, -83.70

WAIT_LOTS = """() => { const p = window.__ae.parcels();
  return p.shown && p.loading === 0 && p.list.length > 0 && p.list.every((l) => l.scored); }"""


def lots(app):
    return app.page.evaluate("window.__ae.parcels()")


def wait_lots(app, timeout=60000):
    app.page.wait_for_function(WAIT_LOTS, timeout=timeout)
    app.page.wait_for_timeout(400)
    return lots(app)


def go(app, z=15, lat=LAT, lng=LNG):
    app.view(lat, lng, z)
    return wait_lots(app)


def set_range(app, lo_ft, hi_ft):
    app.open_sheet()
    app.type_into("#maxIn", str(hi_ft))
    app.type_into("#minIn", str(lo_ft))
    app.page.wait_for_timeout(400)


def ground(bbox):
    """Analytic elevations (m) at the centre and four inset corners of a lot."""
    w, s, e, n = bbox
    dx, dy = (e - w) * 0.15, (n - s) * 0.15
    pts = [((s + n) / 2, (w + e) / 2), (s + dy, w + dx), (s + dy, e - dx), (n - dy, w + dx), (n - dy, e - dx)]
    return [analytic(a, b)[0] for a, b in pts]


def screen(app, lat, lng):
    return app.page.evaluate("([a, b]) => { const p = window.__ae.map.latLngToContainerPoint([a, b]); return [p.x, p.y]; }", [lat, lng])


def lot_near(app, x, y, tier=None):
    """The lot whose centre is closest to container point (x, y), optionally of one tier."""
    best, bd = None, 1e18
    for lot in lots(app)["list"]:
        if tier and lot["tier"] != tier:
            continue
        w, s, e, n = lot["bbox"]
        px, py = screen(app, (s + n) / 2, (w + e) / 2)
        d = (px - x) ** 2 + (py - y) ** 2
        if d < bd:
            best, bd = lot, d
    return best


def tap_lot(app, lot):
    w, s, e, n = lot["bbox"]
    x, y = screen(app, (s + n) / 2, (w + e) / 2)
    app.press_at(x, y)
    app.page.wait_for_function("(k) => window.__ae.parcels().sel === k", arg=lot["key"], timeout=15000)
    app.page.wait_for_timeout(200)


@pytest.fixture
def desk(open_app):
    return open_app(phone=False)


# ---------- drawing and scoring ----------

def test_P01_lines_load_at_lot_zoom_with_no_errors(desk):
    p = go(desk)
    assert p["shown"]
    assert len(p["list"]) > 40
    assert "lots in view" in p["status"]
    assert desk.page.locator(".leaflet-parcels-pane canvas").count() == 1
    assert desk.csp() == [] and desk.errors == []


def test_P02_lots_mostly_in_the_band_are_in_and_lots_below_it_are_out(desk):
    go(desk)
    lo_ft = round(analytic(LAT, LNG)[0] * FT / 50) * 50
    set_range(desk, lo_ft, 20000)
    lo_m = desk.S("lo") / FT
    p = wait_lots(desk)
    tiers = {lot["tier"] for lot in p["list"]}
    assert {"in", "out"} <= tiers, tiers
    checked = 0
    for lot in p["list"]:
        g = ground(lot["bbox"])
        if min(g) > lo_m + 12:
            assert lot["tier"] == "in", (lot, g)
            checked += 1
        elif max(g) < lo_m - 12:
            assert lot["tier"] == "out", (lot, g)
            checked += 1
    assert checked > 20


def test_P03_tiers_are_styled_in_highlight_colour_dashed_and_faint(desk):
    go(desk)
    set_range(desk, round(analytic(LAT, LNG)[0] * FT / 50) * 50, 20000)
    hl = desk.page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--hl').trim()").lower()
    by = {}
    for lot in wait_lots(desk)["list"]:
        by.setdefault(lot["tier"], lot["style"])
    assert by["in"]["color"].lower() == hl and by["in"]["stroke"]
    assert by["out"]["color"].lower() != hl and by["out"]["dash"] == ""
    if "part" in by:
        assert by["part"]["dash"] != ""


def test_P04_moving_the_range_rescored_lots(desk):
    go(desk)
    set_range(desk, 0, 20000)
    assert {lot["tier"] for lot in wait_lots(desk)["list"]} == {"in"}
    set_range(desk, 15000, 20000)
    assert {lot["tier"] for lot in wait_lots(desk)["list"]} == {"out"}


def test_P05_highlight_off_draws_plain_outlines(desk):
    go(desk)
    desk.open_sheet()
    desk.press(".switch")
    desk.page.wait_for_timeout(400)
    assert {lot["tier"] for lot in wait_lots(desk)["list"]} == {"plain"}
    assert desk.page.is_disabled("#optPOnly")


def test_P06_only_lots_mostly_in_range_hides_the_rest(desk):
    go(desk)
    set_range(desk, round(analytic(LAT, LNG)[0] * FT / 50) * 50, 20000)
    desk.press("#btnLayers")
    desk.page.click("#optPOnly")
    desk.page.wait_for_timeout(400)
    assert desk.S("pOnly") is True
    for lot in wait_lots(desk)["list"]:
        assert lot["style"]["stroke"] == (lot["tier"] == "in"), lot


# ---------- the lot card ----------

def test_P07_tapping_a_lot_opens_its_card_with_facts_and_links(desk):
    go(desk)
    set_range(desk, 0, 20000)
    lot = lot_near(desk, 820, 420)
    tap_lot(desk, lot)
    assert desk.visible("#iLot")
    name = desk.text("#iLotName")
    assert "TEST RD" in name and name.split()[0].isdigit(), name   # number moved to the front
    assert "Owner on record: TEST OWNER" in name
    facts = desk.text("#iLotFacts")
    assert "2.5 acres" in facts and "100% in your range" in facts and "Testing County, TN" in facts
    z = urllib.parse.urlparse(desk.page.get_attribute("#iLotZillow", "href"))
    assert z.hostname == "www.zillow.com"
    b = json.loads(urllib.parse.parse_qs(z.query)["searchQueryState"][0])["mapBounds"]
    w, s, e, n = lot["bbox"]
    assert b["west"] < w and b["east"] > e and b["south"] < s and b["north"] > n
    assert desk.page.get_attribute("#iLotZillow", "target") == "_blank"
    assert desk.page.get_attribute("#iLotZillow", "rel") == "noopener"
    sel = next(x for x in lots(desk)["list"] if x["key"] == lot["key"])
    assert sel["style"]["color"].lower() in ("#ffffff", "#0b1220")


def test_P08_tax_record_link_only_for_the_assessor_site(desk):
    go(desk)
    # One lot of each kind (assessor link or not), both clear of the side panels.
    picks = {}
    for lot in lots(desk)["list"]:
        w, s, e, n = lot["bbox"]
        x, y = screen(desk, (s + n) / 2, (w + e) / 2)
        if 520 < x < 1120 and 160 < y < 660:
            i, j = (int(v) for v in lot["key"].split(":G")[1].split("_"))
            picks.setdefault((i + j) % 2 == 0, lot)
    assert set(picks) == {True, False}
    seen = set()
    for good, lot in picks.items():
        tap_lot(desk, lot)
        seen.add(good)
        if good:
            assert desk.visible("#iLotRecord")
            assert desk.page.get_attribute("#iLotRecord", "href").startswith("https://assessment.cot.tn.gov/")
        else:
            assert not desk.visible("#iLotRecord")
            assert desk.page.get_attribute("#iLotRecord", "href") is None
    assert seen == {True, False}


def test_P09_closing_the_card_clears_the_selected_lot(desk):
    go(desk)
    tap_lot(desk, lot_near(desk, 820, 420))
    desk.page.click("#iClose")
    desk.page.wait_for_timeout(300)
    assert lots(desk)["sel"] == ""
    assert not desk.visible("#iLot")


def test_P10_the_for_sale_panel_counts_lots_in_range(desk):
    go(desk)
    set_range(desk, 0, 20000)
    p = wait_lots(desk)
    txt = desk.text("#propLots")
    assert "on this map are mostly in your range" in txt
    assert int(txt.split()[0]) > 20
    assert str(int(txt.split()[0])) in p["status"]


# ---------- zoom, coverage, toggles, failures ----------

def test_P11_zoomed_out_shows_a_hint_and_no_lines(desk):
    desk.view(LAT, LNG, 13)
    desk.page.wait_for_timeout(500)
    p = lots(desk)
    assert not p["shown"]
    assert "Zoom in closer" in p["status"]
    assert desk.text("#hint") == "Zoom in to see property lines."


def test_P12_outside_coverage_says_where_lines_exist_and_asks_nothing(desk):
    asked = []
    desk.page.on("request", lambda r: asked.append(r.url) if "/parcels/" in r.url else None)
    desk.view(42.95, -91.6, 15)     # Iowa
    desk.page.wait_for_timeout(800)
    assert "Property lines cover" in lots(desk)["status"]
    assert asked == []


def test_P13_turning_lines_off_hides_them_and_is_remembered(open_app):
    a = open_app(phone=False)
    go(a)
    a.press("#btnLayers")
    a.page.click("#optParcels")
    a.page.wait_for_timeout(400)
    assert not lots(a)["shown"]
    assert a.S("parcels") is False
    a.page.wait_for_timeout(400)
    a.page.reload()
    a.page.wait_for_function("() => !!window.__ae")
    assert a.S("parcels") is False
    assert not a.page.is_checked("#optParcels")


def test_P14_dense_cells_are_split_until_every_lot_arrives(open_app):
    a = open_app(phone=False, parcels=parcel_source(max=40))
    asked = []
    a.page.on("request", lambda r: asked.append(r.url) if "/parcels/" in r.url else None)
    p = go(a, z=16)
    keys = {lot["key"] for lot in p["list"]}
    # Every grid lot around the view centre is present, though one answer holds at most 40.
    for di in range(-3, 4):
        for dj in range(-3, 4):
            i, j = int(LNG // 0.002) + di, int(LAT // 0.002) + dj
            assert f"test:G{i}_{j}" in keys, (i, j)
    assert len(asked) > 4


def test_P15_a_dead_parcel_service_says_so_without_breaking_the_map(open_app):
    a = open_app(phone=False, parcels=parcel_source(path="/dead/parcels"))
    a.view(LAT, LNG, 15)
    a.page.wait_for_function("() => window.__ae.parcels().loading === 0 && window.__ae.parcels().status.includes('aren')", timeout=30000)
    assert lots(a)["list"] == []
    assert a.stats()["tiles"] > 0
    assert [e for e in a.errors if "pageerror" in e] == []


def test_P18_a_county_with_no_public_lines_is_named_not_called_broken(open_app):
    # Knoxville sits in a county the statewide layer skips; its empty answer is a known gap, not a fault.
    a = open_app(phone=False, parcels=parcel_source(path="/parcels/empty"))
    a.view(35.96, -83.92, 15)
    a.page.wait_for_function("() => window.__ae.parcels().loading === 0 && window.__ae.parcels().status.includes('County')",
                             timeout=30000)
    st = lots(a)["status"]
    assert st == "Knox County’s property lines aren’t available here yet.", st
    assert lots(a)["list"] == []
    # Where lots do come back, the gap note never shows: the test grid fills the same view.
    b = open_app(phone=False)
    b.view(35.96, -83.92, 15)
    p = wait_lots(b)
    assert "County" not in p["status"] and "in view" in p["status"], p["status"]


def test_P16_light_theme_redraws_outlines_dark(desk):
    go(desk)
    desk.open_sheet()
    desk.press(".switch")
    desk.page.wait_for_timeout(300)
    before = wait_lots(desk)["list"][0]["style"]["color"].lower()
    desk.page.click("[data-pt-toggle]")
    desk.page.wait_for_timeout(400)
    after = lots(desk)["list"][0]["style"]["color"].lower()
    assert before != after
    assert {before, after} == {"#e6edf5", "#3b4656"}


# ---------- phones ----------

@pytest.mark.parametrize("device", ["Pixel 7", "iPhone 14"])
def test_P17_on_a_phone_a_tapped_lot_card_fits_the_screen(open_app, device):
    a = open_app(device=device)
    go(a, z=16)
    vp = a.page.viewport_size
    lot = lot_near(a, vp["width"] / 2, vp["height"] * 0.45)
    tap_lot(a, lot)
    assert a.visible("#iLot")
    for sel in ("#iLotZillow", "#iLotName"):
        b = a.page.locator(sel).bounding_box()
        assert b and b["x"] >= 0 and b["x"] + b["width"] <= vp["width"] + 1 and b["y"] + b["height"] <= vp["height"] + 1, (sel, b)
    assert a.page.locator("#iLotZillow").bounding_box()["height"] >= 40
    assert a.csp() == [] and [e for e in a.errors if "pageerror" in e] == []
