# SPDX-License-Identifier: AGPL-3.0-or-later
"""Phone tests: every control reachable and usable by touch, on an Android profile (Chromium) and an
iPhone profile (WebKit, Safari's engine). Numbered M01... to match TESTS.md."""
import json
import urllib.parse

import pytest

DEVICES = ["Pixel 7", "iPhone 14"]

REVERSE_IA = {"address": {"country_code": "us", "ISO3166-2-lvl4": "US-IA", "town": "Elgin", "postcode": "52141"}}


def nominatim_reverse(body, status=200):
    def handler(url):
        return (status, body) if "/reverse" in url else (200, [])
    return handler


@pytest.fixture(params=DEVICES)
def phone(request, open_app):
    """open the app on one phone profile; extra keyword arguments go to open_app."""
    def _open(**kw):
        return open_app(device=request.param, **kw)
    _open.device = request.param
    return _open


def box(app, sel):
    return app.page.locator(sel).first.bounding_box()


def in_view(app, sel):
    b, vp = box(app, sel), app.page.viewport_size
    return b is not None and b["y"] >= 0 and b["y"] + b["height"] <= vp["height"] + 1 and b["x"] >= 0 and b["x"] + b["width"] <= vp["width"] + 1


def thumb_x(app, el_id):
    """Screen x of a range thumb: the track runs 14 px in from each side of the .dual box."""
    return app.page.evaluate("""(id) => {
      const r = document.getElementById(id), d = r.parentElement.getBoundingClientRect();
      return d.left + 14 + (d.width - 28) * (+r.value / +r.max);
    }""", el_id)


def dual_y(app):
    b = box(app, ".dual")
    return b["y"] + b["height"] / 2


def zillow_state(app):
    href = app.page.get_attribute("#goZillow", "href")
    q = urllib.parse.urlparse(href).query
    return href, json.loads(urllib.parse.parse_qs(q)["searchQueryState"][0])


# ---------- reaching the controls ----------

def test_M01_closed_sheet_shows_an_adjust_cue(phone):
    a = phone()
    assert a.page.get_attribute("#sheetToggle", "aria-expanded") == "false"
    assert a.visible(".sheet-cue") and a.text("#cueText") == "Adjust"
    assert in_view(a, ".sheet-cue")
    a.press(".sheet-cue")
    a.page.wait_for_timeout(450)
    assert a.page.get_attribute("#sheetToggle", "aria-expanded") == "true"
    assert a.text("#cueText") == "Done"
    assert in_view(a, "#minIn") and in_view(a, "#maxIn") and in_view(a, ".dual")


def test_M02_swipe_on_the_sheet_head_opens_and_closes(phone):
    a = phone()
    swipe = """([dy]) => {
      const t = document.getElementById('sheetToggle'), r = t.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const ev = (type, yy) => t.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: yy, isPrimary: true }));
      ev('pointerdown', y); ev('pointermove', y + dy / 2); ev('pointerup', y + dy);
      t.click();   // the click a real swipe can leave behind must not undo it
    }"""
    a.page.evaluate(swipe, [-80])
    a.page.wait_for_timeout(450)
    assert a.page.get_attribute("#sheetToggle", "aria-expanded") == "true"
    a.page.wait_for_timeout(450)
    a.page.evaluate(swipe, [80])
    a.page.wait_for_timeout(450)
    assert a.page.get_attribute("#sheetToggle", "aria-expanded") == "false"


def test_M03_the_whole_sheet_scrolls_into_reach_on_a_small_phone(open_app):
    a = open_app(device="iPhone SE")
    a.open_sheet()
    a.page.evaluate("() => { const b = document.getElementById('sheetBody'); b.scrollTop = b.scrollHeight; }")
    a.page.wait_for_timeout(300)
    assert in_view(a, "#goZillow") and in_view(a, "#goRealtor")
    assert a.page.evaluate("document.scrollingElement.scrollWidth") <= a.page.viewport_size["width"]
    assert a.errors == [] and a.csp() == []


def test_M04_nothing_runs_off_the_side_of_the_screen(phone):
    a = phone()
    a.open_sheet()
    vw = a.page.viewport_size["width"]
    assert a.page.evaluate("document.scrollingElement.scrollWidth") <= vw
    wide = a.page.evaluate("""(vw) => [...document.querySelectorAll('#sheet *')]
      .filter((e) => e.offsetParent && e.getBoundingClientRect().right > vw + 1).map((e) => e.id || e.className)""", vw)
    assert wide == []


# ---------- changing the altitude by touch ----------

def test_M05_dragging_the_low_thumb_raises_the_low_end(phone):
    a = phone()
    a.open_sheet()
    lo0, hi0 = a.S("lo"), a.S("hi")
    x, y = thumb_x(a, "rMin"), dual_y(a)
    a.page.mouse.move(x, y)
    a.page.mouse.down()
    a.page.mouse.move(x - 40, y, steps=4)
    a.page.mouse.up()
    a.page.wait_for_timeout(200)
    assert a.S("lo") < lo0 and a.S("hi") == hi0
    assert a.page.input_value("#minIn") == f"{a.S('lo'):,}"
    assert "1,800" not in a.text("#summary")


def test_M06_dragging_the_high_thumb_changes_the_high_end(phone):
    a = phone()
    a.open_sheet()
    lo0, hi0 = a.S("lo"), a.S("hi")
    x, y = thumb_x(a, "rMax"), dual_y(a)
    a.page.mouse.move(x, y)
    a.page.mouse.down()
    a.page.mouse.move(x + 50, y, steps=4)
    a.page.mouse.up()
    a.page.wait_for_timeout(200)
    assert a.S("hi") > hi0 and a.S("lo") == lo0


def test_M07_tapping_the_track_moves_the_nearer_thumb(phone):
    a = phone()
    a.open_sheet()
    b = box(a, ".dual")
    a.page.touchscreen.tap(b["x"] + 20, dual_y(a))        # far left: the low thumb comes down to ~0 ft
    a.page.wait_for_timeout(200)
    assert a.S("lo") <= 300 and a.S("hi") == 3000
    a.page.touchscreen.tap(b["x"] + b["width"] - 20, dual_y(a))   # far right: the high thumb goes up
    a.page.wait_for_timeout(200)
    assert a.S("hi") >= 6700


def test_M08_typed_range_works_with_the_phone_keyboard(phone):
    a = phone()
    a.open_sheet()
    a.press("#minIn")
    a.type_into("#minIn", "2.2k")
    a.type_into("#maxIn", "4000")
    assert (a.S("lo"), a.S("hi")) == (2200, 4000)
    assert a.text("#summary") == "2,200–4,000 ft"


def test_M09_presets_and_highlight_switch_work_by_tap(phone):
    a = phone()
    a.open_sheet()
    a.press("#presets .chip >> nth=3")
    a.page.wait_for_timeout(150)
    assert (a.S("lo"), a.S("hi")) == (3000, 4000)
    a.press(".switch")
    a.page.wait_for_timeout(150)
    assert a.S("hl") is False


# ---------- homes and land for sale ----------

def test_M10_for_sale_button_opens_the_filters_in_view(phone):
    a = phone()
    a.press("#btnSale")
    a.page.wait_for_timeout(900)
    assert a.page.get_attribute("#sheetToggle", "aria-expanded") == "true"
    assert in_view(a, "#propType")
    assert a.page.locator("#propType button").count() == 3


def test_M11_zillow_link_carries_the_map_area_and_filters(phone):
    a = phone()
    a.view(42.95, -91.63, 11)
    a.press("#btnSale")
    a.page.wait_for_timeout(700)
    a.press('#propType button[data-t="land"]')
    a.page.select_option("#pAcres", "10")
    a.page.select_option("#pMax", "300000")
    assert a.page.is_hidden("#pBedsRow") and a.page.is_hidden("#pBathsRow")
    href, st = zillow_state(a)
    assert href.startswith("https://www.zillow.com/homes/for_sale/?searchQueryState=")
    mb = st["mapBounds"]
    assert mb["west"] < -91.63 < mb["east"] and mb["south"] < 42.95 < mb["north"]
    fs = st["filterState"]
    assert fs["lot"] == {"min": 435600} and fs["price"] == {"max": 300000}
    assert fs["sf"] == {"value": False} and "land" not in fs
    assert a.page.get_attribute("#goZillow", "target") == "_blank"


def test_M12_realtor_link_uses_the_zip_of_the_map_centre(phone):
    a = phone(nominatim=nominatim_reverse(REVERSE_IA))
    a.view(42.95, -91.63, 12)
    a.press("#btnSale")
    a.page.wait_for_function("() => (document.getElementById('goRealtor').getAttribute('href') || '').includes('52141')", timeout=15000)
    assert a.page.get_attribute("#goRealtor", "href") == "https://www.realtor.com/realestateandhomes-search/52141"
    assert "Elgin, IA 52141" in a.text("#propWhere")
    assert any("/reverse" in u for u in a.searches)


def test_M13_realtor_waits_politely_outside_the_us(phone):
    a = phone(nominatim=nominatim_reverse({"address": {"country_code": "ca", "city": "Toronto"}}))
    a.press("#btnSale")
    a.page.wait_for_function("() => document.getElementById('goRealtor').dataset.state === 'none'", timeout=15000)
    assert a.page.get_attribute("#goRealtor", "aria-disabled") == "true"
    assert a.page.get_attribute("#goRealtor", "href") is None
    a.press("#goRealtor")
    a.wait_toast("US places only")
    assert a.errors == []


def test_M14_property_filters_are_remembered(phone):
    a = phone()
    a.press("#btnSale")
    a.page.wait_for_timeout(600)
    a.press('#propType button[data-t="house"]')
    a.page.select_option("#pBeds", "3")
    a.page.select_option("#pMin", "150000")
    a.page.reload()
    a.page.wait_for_function("() => !!window.__ae")
    assert a.page.get_attribute('#propType button[data-t="house"]', "aria-pressed") == "true"
    assert a.page.input_value("#pBeds") == "3" and a.page.input_value("#pMin") == "150000"
    _, st = zillow_state(a)
    assert st["filterState"]["beds"] == {"min": 3} and st["filterState"]["land"] == {"value": False}


def test_M15_loads_cleanly_with_no_policy_violations(phone):
    a = phone()
    assert a.stats()["tiles"] > 0 and a.stats()["fail"] == 0
    a.open_sheet()
    a.press("#btnSale")
    a.page.wait_for_timeout(500)
    assert a.csp() == [] and a.errors == []
