# SPDX-License-Identifier: AGPL-3.0-or-later
"""The Porter Tech light/dark theme (E43-E47 in TESTS.md). The panels follow the system setting until the
visitor presses the theme button; the choice is saved under the key every Porter Tech app shares.

    SHOTS_DIR=shots python3 -m pytest test/e2e/test_theme.py    # also save light and dark screenshots
"""
import os
import pathlib

import pytest

DARK_BG, LIGHT_BG = "rgb(11, 13, 11)", "rgb(245, 243, 236)"     # --pt-bg in each theme
DARK_SHEET, LIGHT_SHEET = "rgb(19, 24, 20)", "rgb(255, 255, 255)"  # --pt-surface
TOGGLE = "[data-pt-toggle]"


def colours(app):
    return app.page.evaluate("""() => [getComputedStyle(document.body).backgroundColor,
                                      getComputedStyle(document.getElementById('sheet')).backgroundColor]""")


def settle(app):
    app.page.wait_for_timeout(350)   # the theme's colour transition is 0.2 s


def shot(app, name):
    d = os.environ.get("SHOTS_DIR")
    if d:
        pathlib.Path(d).mkdir(parents=True, exist_ok=True)
        app.page.screenshot(path=str(pathlib.Path(d) / f"altitudeestate-{name}.png"))


def test_E43_follows_the_system_setting(open_app):
    dark = open_app(color_scheme="dark")
    assert colours(dark) == [DARK_BG, DARK_SHEET]
    assert dark.page.get_attribute(TOGGLE, "aria-label") == "Switch to light theme"
    light = open_app(color_scheme="light")
    assert colours(light) == [LIGHT_BG, LIGHT_SHEET]
    assert light.page.get_attribute(TOGGLE, "aria-label") == "Switch to dark theme"
    assert light.errors == [] and light.csp() == []


@pytest.mark.parametrize("phone", [True, False], ids=["phone", "desktop"])
def test_E44_theme_button_switches_saves_and_survives_reload(open_app, phone):
    a = open_app(phone=phone, color_scheme="dark")
    size = "phone" if phone else "desktop"
    a.open_sheet()
    shot(a, f"dark-{size}")
    if phone:
        a.close_sheet()      # the open sheet can cover the map buttons on a phone
    a.press(TOGGLE)
    settle(a)
    a.open_sheet()
    assert a.page.evaluate("document.documentElement.dataset.theme") == "light"
    assert colours(a) == [LIGHT_BG, LIGHT_SHEET]
    assert a.page.evaluate("localStorage.getItem('pt-theme')") == "light"
    assert a.page.get_attribute(TOGGLE, "aria-label") == "Switch to dark theme"
    shot(a, f"light-{size}")
    a.page.reload()
    a.page.wait_for_function("() => !!window.__ae")
    assert colours(a) == [LIGHT_BG, LIGHT_SHEET], "the saved choice must survive a reload"
    assert a.S("base") == "relief", "the app's own settings are untouched"
    assert a.errors == [] and a.csp() == []


def test_E45_saved_choice_beats_the_system_and_keyboard_works(open_app):
    a = open_app(color_scheme="light")
    a.page.evaluate("localStorage.setItem('pt-theme', 'dark')")
    a.page.reload()
    a.page.wait_for_function("() => !!window.__ae")
    assert colours(a)[0] == DARK_BG
    a.page.focus(TOGGLE)
    a.page.keyboard.press("Enter")
    settle(a)
    assert colours(a)[0] == LIGHT_BG


def test_E46_carto_base_map_follows_the_theme(open_app):
    a = open_app(color_scheme="dark")
    # A stand-in key turns the CARTO layers on; their tile requests are blocked like every outside request.
    a.page.context.add_init_script("window.AE_CONFIG.cartoKey = 'test-key';")
    a.page.reload()
    a.page.wait_for_function("() => !!window.__ae")
    tiles = "() => [...document.querySelectorAll('.leaflet-tile-pane img')].map((i) => i.src).filter((s) => s.includes('cartocdn'))"
    has = "(part) => [...document.querySelectorAll('.leaflet-tile-pane img')].some((i) => i.src.includes(part))"
    a.page.wait_for_function(has, arg="cartocdn")
    srcs = a.page.evaluate(tiles)
    assert any("/dark_nolabels/" in s for s in srcs) and not any("/light_" in s for s in srcs), srcs
    a.press(TOGGLE)
    a.page.wait_for_function(has, arg="/light_nolabels/")
    a.page.wait_for_function(has, arg="/light_only_labels/")


def test_E47_porter_tech_mark_links_to_the_app_directory(app):
    assert app.page.get_attribute(".sheet .pt-home", "href") == "https://portertech.llc/vibecoded/"
    assert app.visible(".sheet .pt-mark")
    box = app.page.locator(".sheet .pt-home").bounding_box()
    assert box["height"] >= 43.5
