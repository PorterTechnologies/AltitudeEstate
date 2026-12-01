# SPDX-License-Identifier: AGPL-3.0-or-later
"""End-to-end tests of the built page in headless Chromium. Numbered E01... to match TESTS.md."""
import re

import pytest

from conftest import analytic

MAGENTA_JS = """() => {
  const cv = document.querySelector('.leaflet-terrain-pane canvas');
  const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
  let hit = 0, painted = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (d[i + 3] === 0) continue;
    painted++;
    if (d[i] > d[i + 1] + 60 && d[i + 2] > d[i + 1] + 20) hit++;
  }
  return painted ? hit / painted : 0;
}"""


# ---------- loading, security, layout ----------

def test_E01_loads_cleanly_and_draws_terrain(app):
    assert app.page.title() == "Altitude Estate"
    assert app.text("#summary") == "1,800–3,000 ft"
    assert app.stats()["tiles"] > 0
    assert app.stats()["fail"] == 0
    assert app.csp() == []
    assert app.errors == []


def test_E02_csp_blocks_injected_inline_script(app):
    app.page.evaluate("() => { const s = document.createElement('script'); s.textContent = 'window.__evil = 1'; document.head.appendChild(s); }")
    app.page.wait_for_timeout(200)
    assert app.page.evaluate("window.__evil") is None
    assert any(v.startswith("script-src") for v in app.csp()), app.csp()


def test_E03_works_under_the_vibecoded_subpath(open_app):
    a = open_app("/vibecoded/AltitudeEstate/")
    assert a.stats()["tiles"] > 0
    a.tap_latlng(35.6, -83.3)
    a.press("#iShare")
    a.wait_toast("Link copied")
    url = a.copied()[-1]
    assert url.startswith(a.base + "/vibecoded/AltitudeEstate/#"), url
    assert a.errors == [] and a.csp() == []


def test_E04_desktop_opens_the_panel_and_shows_zoom_buttons(open_app):
    a = open_app(phone=False)
    assert a.page.get_attribute("#sheetToggle", "aria-expanded") == "true"
    assert a.visible("#minIn")
    assert a.page.locator(".leaflet-control-zoom").count() == 1
    assert a.errors == []


def test_E05_first_visit_tip_shows_once(open_app):
    a = open_app()
    a.wait_toast("Tap anywhere")
    a.page.wait_for_timeout(400)          # let settings save
    a.page.reload()
    a.wait_idle()
    a.page.wait_for_timeout(1500)
    assert "Tap anywhere" not in a.toast()


# ---------- tap a spot: readout against the known terrain ----------

@pytest.mark.parametrize("lat,lng", [(35.60, -83.30), (36.00, -85.60), (35.80, -84.25)],
                         ids=["massif-flank", "plateau", "ridge-and-valley"])
def test_E06_readout_matches_true_terrain(app, lat, lng):
    last = app.tap_latlng(lat, lng)
    e, s, a = analytic(last["lat"], last["lng"])
    assert abs(last["m"] - e) < 1.0, f"elevation {last['m']:.2f} m vs {e:.2f} m"
    assert abs(last["slope"] - s) < 1.5, f"slope {last['slope']:.2f}% vs {s:.2f}%"
    if s >= 2:
        da = abs((last["aspect"] - a + 180) % 360 - 180)
        assert da < 5, f"aspect {last['aspect']:.1f} vs {a:.1f}"
    big = app.text("#iElev")
    assert re.match(r"^[\d,]+ ft", big), big
    assert f"{last['lat']:.5f}" in app.text("#iCoords")


def test_E07_info_card_shows_range_status_and_google_link(app):
    last = app.tap_latlng(35.6, -83.3)
    facts = app.text("#iFacts")
    assert re.search(r"(below|above) your range|In your range|steeper than your limit", facts), facts
    href = app.page.get_attribute("#iGmaps", "href")
    assert href.startswith("https://www.google.com/maps/search/?api=1&query=")
    assert f"{last['lat']:.6f}" in href
    assert app.page.get_attribute("#iGmaps", "rel") == "noopener"


def test_E08_highlight_plus_minus_250_brackets_the_spot(app):
    last = app.tap_latlng(35.6, -83.3)
    app.press("#iMatch")
    s = app.S()
    assert s["lo"] <= last["ft"] <= s["hi"]
    assert s["hi"] - s["lo"] == 500
    assert "Highlighting" in app.toast()


def test_E09_close_button_and_escape_close_the_card(app):
    app.tap_latlng(35.6, -83.3)
    app.press("#iClose")
    assert not app.visible("#info")
    app.tap_latlng(35.61, -83.31)
    app.page.keyboard.press("Escape")
    assert not app.visible("#info")


def test_E10_share_link_carries_the_spot_and_range(app):
    app.tap_latlng(35.6, -83.3)
    app.press("#iShare")
    app.wait_toast("Link copied")
    url = app.copied()[-1]
    assert re.search(r"#14/35\.\d{5}/-83\.\d{5}/1800-3000$", url), url


def test_E11_tapping_coordinates_copies_them(app):
    app.tap_latlng(35.6, -83.3)
    app.press("#iCoords")
    app.wait_toast("Coordinates copied")
    assert re.fullmatch(r"35\.\d{5}, -83\.\d{5}", app.copied()[-1])


# ---------- range controls ----------

def test_E12_sheet_opens_and_closes(app):
    assert app.page.get_attribute("#sheetToggle", "aria-expanded") == "false"
    app.open_sheet()
    assert app.page.get_attribute("#sheetToggle", "aria-expanded") == "true"
    assert app.visible("#rMin")
    app.close_sheet()
    assert app.page.get_attribute("#sheetToggle", "aria-expanded") == "false"


def test_E13_low_slider_cannot_pass_high(app):
    app.open_sheet()
    app.set_range_input("rMin", 2500)
    assert app.S("lo") == 2500
    app.set_range_input("rMin", 3200)
    s = app.S()
    assert s["lo"] < s["hi"] and s["hi"] - s["lo"] >= 50
    assert app.page.input_value("#minIn") == f"{s['lo']:,}"


def test_E14_typed_values_accept_k_and_reject_junk(app):
    app.open_sheet()
    app.type_into("#minIn", "2.5k")
    assert app.S("lo") == 2500
    assert app.page.input_value("#minIn") == "2,500"
    app.type_into("#minIn", "abc")
    assert app.S("lo") == 2500
    assert app.page.input_value("#minIn") == "2,500", "junk puts the old value back"


def test_E15_typed_decimal_is_not_multiplied(app):
    app.open_sheet()
    app.type_into("#maxIn", "3200.5")
    assert app.S("hi") == 3201


def test_E16_typed_high_below_low_pulls_low_down(app):
    app.open_sheet()
    app.type_into("#minIn", "3000")
    app.type_into("#maxIn", "1000")
    s = app.S()
    assert (s["lo"], s["hi"]) == (950, 1000)


def test_E17_preset_4k_plus_has_no_ceiling(app):
    app.open_sheet()
    app.press('#presets [data-p="4"]')
    s = app.S()
    assert s["lo"] == 4000 and s["hi"] == 29050
    assert app.text("#summary") == "4,000+ ft"
    assert app.page.get_attribute('#presets [data-p="4"]', "aria-pressed") == "true"
    assert app.page.get_attribute('#presets [data-p="0"]', "aria-pressed") == "false"


def test_E18_colour_swatch_changes_the_highlight(app):
    app.open_sheet()
    app.press('#swatches [data-c="cyan"]')
    assert app.S("color") == "cyan"
    hl = app.page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--hl').trim()")
    assert hl == "#22d3ee"
    assert app.page.get_attribute('#swatches [data-c="cyan"]', "aria-pressed") == "true"


def test_E19_strength_slider_is_saved(app):
    app.open_sheet()
    app.set_range_input("strength", 80)
    assert app.S("strength") == 80


def test_E20_highlight_switch_turns_overlay_colour_off(app):
    app.open_sheet()
    app.press(".switch")
    assert app.S("hl") is False
    assert app.text("#summary") == "Highlight off"


def test_E21_overlay_paints_only_the_chosen_range(app):
    app.view(35.6, -83.4, 10)
    app.open_sheet()
    app.type_into("#minIn", "0")
    app.type_into("#maxIn", "29050")
    app.page.wait_for_timeout(400)
    everything = app.page.evaluate(MAGENTA_JS)
    app.type_into("#minIn", "20000")
    app.page.wait_for_timeout(400)
    nothing = app.page.evaluate(MAGENTA_JS)
    assert everything > 0.8, everything
    assert nothing < 0.02, nothing


# ---------- zones and slope ----------

def test_E22_zones_toggle_and_all_on_off(app):
    app.open_sheet()
    app.press("#modeZones")
    assert app.visible("#paneZones") and not app.visible("#paneRange")
    assert app.page.get_attribute("#modeZones", "aria-selected") == "true"
    app.press('#zoneChips [data-z="4"]')
    assert app.S("zonesOff") == [4]
    assert "14 of 15 on" in app.text("#summary")
    app.press("#zNone")
    assert "0 of 15 on" in app.text("#summary")
    app.press("#zAll")
    assert app.S("zonesOff") == []


def test_E23_zone_width_rebuilds_the_zone_list(app):
    app.open_sheet()
    app.press("#modeZones")
    app.press('#zoneChips [data-z="2"]')
    app.press('#zoneW [data-w="250"]')
    assert app.page.locator("#zoneChips .chip").count() == 29
    assert app.S("zonesOff") == []
    assert app.page.inner_text('#zoneChips [data-z="28"]').strip() == "7,000+"


def test_E24_slope_limit_shows_key_and_low_zoom_hint(app):
    app.open_sheet()
    assert not app.visible("#steepKey")
    app.press('#slopeChips [data-s="15"]')
    assert app.S("slope") == 15
    assert app.visible("#steepKey")
    app.close_sheet()
    app.view(35.6, -83.4, 10)
    assert "Slope filter is rough" in app.text("#hint")
    app.view(35.6, -83.4, 13)
    assert "Slope filter" not in (app.text("#hint") if app.visible("#hint") else "")


# ---------- layers, persistence, shared links ----------

def test_E25_layers_switch_base_and_outside_tap_closes(app):
    app.press("#btnLayers")
    assert app.visible("#layersPop")
    assert app.page.get_attribute("#btnLayers", "aria-expanded") == "true"
    assert not app.visible("#optLabelsRow"), "no CARTO key, so no place-name option"
    app.press("#baseTopo")
    app.page.wait_for_timeout(300)
    assert app.S("base") == "topo"
    box = app.page.locator("#layersPop").bounding_box()
    app.press_at(box["x"] / 2, box["y"] + box["height"] / 2)   # on the map, left of the menu
    app.page.wait_for_timeout(300)
    assert not app.visible("#layersPop")
    assert not app.visible("#info"), "the closing tap must not open a spot"


def test_E26_settings_survive_reload(app):
    app.open_sheet()
    app.press('#slopeChips [data-s="10"]')
    app.press('#swatches [data-c="gold"]')
    app.type_into("#minIn", "1200")
    app.page.wait_for_timeout(500)
    app.page.reload()
    app.wait_idle()
    s = app.S()
    assert (s["slope"], s["color"], s["lo"]) == (10, "gold", 1200)


@pytest.mark.parametrize("stored", ["{{{ not json", '{"color":"constructor","lo":"x","zonesOff":"bad","view":{"c":[999,1]}}', "[1,2,3]"],
                         ids=["not-json", "bad-values", "array"])
def test_E27_corrupt_saved_settings_fall_back_to_defaults(open_app, stored):
    a = open_app(storage=stored)
    s = a.S()
    assert s["color"] == "magenta" and s["lo"] == 1800 and s["zonesOff"] == []
    assert a.errors == []


def test_E28_shared_link_opens_the_spot(open_app):
    a = open_app("/index.html#14/35.6/-83.3", wait=False)
    a.page.wait_for_function("() => window.__ae.last() !== null", timeout=30000)
    assert a.page.evaluate("window.__ae.map.getZoom()") == 14
    assert a.visible("#info")
    assert a.text("#iCoords") == "35.60000, -83.30000"


def test_E29_shared_link_with_range_applies_it(open_app):
    a = open_app("/index.html#13/35.6/-83.3/1200-2400", wait=False)
    a.wait_toast("shared range")
    s = a.S()
    assert (s["mode"], s["lo"], s["hi"]) == ("range", 1200, 2400)
    assert a.text("#summary") == "1,200–2,400 ft"


def test_E30_bad_shared_link_is_ignored(open_app):
    a = open_app("/index.html#14/95/-83.3")
    assert not a.visible("#info")
    assert a.errors == []


def test_E31_changing_the_hash_moves_to_the_new_spot(app):
    app.page.evaluate("location.hash = '#15/35.7/-83.2'")
    app.page.wait_for_function("() => window.__ae.last() && Math.abs(window.__ae.last().lat - 35.7) < 1e-6", timeout=30000)
    assert app.page.evaluate("window.__ae.map.getZoom()") == 15


# ---------- search ----------

@pytest.mark.parametrize("query", ["35.6, -83.3", "35.6N 83.3W", "35°36'N 83°18'W"], ids=["decimal", "hemisphere", "dms"])
def test_E32_coordinate_search_goes_straight_to_the_spot(app, query):
    app.type_into("#q", query)
    app.page.wait_for_function("() => window.__ae.last() !== null", timeout=30000)
    assert app.text("#iCoords") == "35.60000, -83.30000"
    assert app.searches == [], "no place search for coordinates"


RESULTS = [
    {"display_name": "Ellijay, Gilmer County, Georgia", "lat": "34.6948", "lon": "-84.4822",
     "boundingbox": ["34.68", "34.71", "-84.50", "-84.46"]},
    {"display_name": "East Ellijay, Gilmer County, Georgia", "lat": "34.6812", "lon": "-84.4724"},
]


def test_E33_place_search_lists_and_picks_a_result(open_app):
    a = open_app(nominatim=lambda url: (200, RESULTS))
    a.type_into("#q", "Ellijay")
    a.page.wait_for_selector("#results li[data-i]")
    assert a.page.locator("#results li[data-i]").count() == 2
    assert "q=Ellijay" in a.searches[-1] and "countrycodes=us" in a.searches[-1]
    a.press('#results li[data-i="0"]')
    a.page.wait_for_function("() => window.__ae.last() !== null", timeout=30000)
    assert not a.visible("#results")
    c = a.page.evaluate("window.__ae.map.getCenter()")
    assert abs(c["lat"] - 34.695) < 0.05 and abs(c["lng"] + 84.48) < 0.05


def test_E34_search_results_work_from_the_keyboard(open_app):
    a = open_app(nominatim=lambda url: (200, RESULTS))
    a.type_into("#q", "Ellijay")
    a.page.wait_for_selector("#results li[data-i]")
    a.page.focus("#q")
    a.page.keyboard.press("ArrowDown")
    assert a.page.evaluate("document.activeElement.dataset.i") == "0"
    a.page.keyboard.press("ArrowDown")
    assert a.page.evaluate("document.activeElement.dataset.i") == "1"
    a.page.keyboard.press("ArrowUp")
    a.page.keyboard.press("ArrowUp")
    assert a.page.evaluate("document.activeElement.id") == "q"
    a.page.keyboard.press("ArrowDown")
    a.page.keyboard.press("ArrowDown")
    a.page.keyboard.press("Enter")
    a.page.wait_for_function("() => window.__ae.last() !== null", timeout=30000)
    assert abs(a.page.evaluate("window.__ae.last().lat") - 34.6812) < 1e-4


@pytest.mark.parametrize("status,body,expect", [(200, [], "No matches"), (500, {"error": "x"}, "Search is unavailable")],
                         ids=["no-matches", "server-error"])
def test_E35_search_failures_explain_themselves(open_app, status, body, expect):
    a = open_app(nominatim=lambda url: (status, body))
    a.type_into("#q", "Zzyzx Nowhere")
    a.page.wait_for_function("(t) => document.getElementById('results').textContent.includes(t)", arg=expect, timeout=15000)
    assert a.page.locator("#results li[data-i]").count() == 0


def test_E36_escape_and_clear_close_search_results(open_app):
    a = open_app(nominatim=lambda url: (200, []))
    a.type_into("#q", "Nowhere")
    a.page.wait_for_selector("#results:not([hidden])")
    a.page.keyboard.press("Escape")
    assert not a.visible("#results")
    a.type_into("#q", "Nowhere")
    a.page.wait_for_selector("#results:not([hidden])")
    a.press("#clearQ")
    assert not a.visible("#results")
    assert a.page.input_value("#q") == ""


# ---------- failures and location ----------

def test_E37_elevation_outage_is_reported(open_app):
    a = open_app(dem="/dead/", wait=False)
    a.wait_toast("Elevation data isn’t loading", timeout=30000)
    a.page.wait_for_timeout(3000)
    a.close_sheet()
    a.press_at(206, 450)
    a.page.wait_for_function("() => document.getElementById('iElev').textContent.includes('No elevation data here')", timeout=30000)
    assert a.stats()["ok"] == 0


def test_E38_my_location_moves_the_map(open_app):
    a = open_app(geolocation={"latitude": 35.5, "longitude": -83.2, "accuracy": 30}, permissions=["geolocation"])
    a.press("#btnLocate")
    a.page.wait_for_function("() => { const c = window.__ae.map.getCenter(); return Math.abs(c.lat - 35.5) < 0.01 && Math.abs(c.lng + 83.2) < 0.01; }", timeout=20000)
    assert a.page.evaluate("window.__ae.map.getZoom()") == 15


def test_E39_blocked_location_explains_itself(open_app):
    a = open_app(permissions=[])
    a.page.evaluate("""() => {
      navigator.geolocation.getCurrentPosition = (ok, err) => err({ code: 1, message: 'denied' });
      navigator.geolocation.watchPosition = (ok, err) => { err({ code: 1, message: 'denied' }); return 1; };
    }""")
    a.press("#btnLocate")
    a.wait_toast("Location is blocked")


# ---------- accessibility basics ----------

def test_E40_every_control_has_an_accessible_name(app):
    app.open_sheet()
    missing = app.page.evaluate("""() => [...document.querySelectorAll('button, input, a[href], [role=tab]')].filter((el) => {
      const name = el.getAttribute('aria-label') || el.getAttribute('title') || (el.labels && el.labels.length && el.labels[0].textContent.trim()) || el.textContent.trim();
      return !name;
    }).map((el) => el.outerHTML.slice(0, 80))""")
    assert missing == []
    assert app.page.get_attribute("html", "lang") == "en"
    assert app.page.get_attribute("#info", "aria-live") == "polite"
    assert app.page.get_attribute("#toast", "role") == "status"


def test_E41_touch_targets_are_at_least_44px(app):
    app.open_sheet()
    small = app.page.evaluate("""() => [...document.querySelectorAll('.fab, .chip, .swatch, .icon-btn:not([hidden]), .btn')]
      .filter((el) => el.offsetParent !== null)
      .map((el) => [el.id || el.className, el.getBoundingClientRect().width, el.getBoundingClientRect().height])
      .filter(([, w, h]) => w < 43.5 || h < 43.5)""")
    assert small == []


def test_E42_mode_tabs_keep_one_selected(app):
    app.open_sheet()
    for tab in ["#modeZones", "#modeRange", "#modeZones"]:
        app.press(tab)
        sel = [app.page.get_attribute(t, "aria-selected") for t in ["#modeRange", "#modeZones"]]
        assert sorted(sel) == ["false", "true"]
        assert sel[1 if tab == "#modeZones" else 0] == "true"
