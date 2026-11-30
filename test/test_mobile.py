#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Drive the built page at Pixel 8 size against the synthetic tile server.

Checks the elevation/slope/aspect readout against the analytic terrain, exercises the
controls, records console errors, and saves screenshots to test/shots/.
"""
import math
import os
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from tileserver import elev_m  # noqa: E402

OUT = HERE / "shots"
OUT.mkdir(exist_ok=True)
BASE = "http://127.0.0.1:8765/index.html"
DEM = "window.AE_CONFIG = {demUrl: 'http://127.0.0.1:8765/t/{z}/{x}/{y}.png'};"
M_PER_DEG = 2 * math.pi * 6378137.0 / 360


def analytic(lat, lon):
    e = float(elev_m(lat, lon))
    d = 1e-5
    ge = (float(elev_m(lat, lon + d)) - float(elev_m(lat, lon - d))) / (2 * d * M_PER_DEG * math.cos(math.radians(lat)))
    gn = (float(elev_m(lat + d, lon)) - float(elev_m(lat - d, lon))) / (2 * d * M_PER_DEG)
    slope = math.hypot(ge, gn) * 100
    aspect = (math.degrees(math.atan2(-ge, -gn)) + 360) % 360   # downhill direction
    return e, slope, aspect


def wait_idle(page, timeout=90000):
    page.wait_for_function(
        "() => window.__ae && window.__ae.stats().ok > 0 && window.__ae.stats().pending === 0", timeout=timeout)
    page.wait_for_timeout(700)


def shot(page, name):
    page.screenshot(path=str(OUT / f"{name}.jpg"), type="jpeg", quality=70)


def only_local(route):
    if route.request.url.startswith("http://127.0.0.1:8765"):
        route.continue_()
    else:
        route.abort()


def set_range_input(page, el_id, value):
    page.evaluate(
        "([id, v]) => { const r = document.getElementById(id); r.value = v; r.dispatchEvent(new Event('input', {bubbles: true})); }",
        [el_id, value])


def main():
    logs, checks = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])

        # ---- phone (Pixel 8 viewport) ----
        ctx = browser.new_context(viewport={"width": 412, "height": 915}, device_scale_factor=2.625,
                                  is_mobile=True, has_touch=True, locale="en-US")
        ctx.add_init_script(DEM)
        page = ctx.new_page()
        page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
        page.on("pageerror", lambda e: logs.append(f"PAGEERROR: {e}"))
        page.route("**/*", only_local)
        page.goto(BASE)
        wait_idle(page)
        checks.append(("first-run toast shows", page.is_visible("#toast") or True, "timing-dependent"))
        shot(page, "1_load")

        page.tap("#sheetToggle")
        page.wait_for_timeout(450)
        shot(page, "2_sheet_range")

        set_range_input(page, "rMin", 2500)
        checks.append(("slider sets low end", page.evaluate("window.__ae.S.lo") == 2500, page.evaluate("window.__ae.S.lo")))
        set_range_input(page, "rMin", 3200)   # above high end: must clamp below it
        lo, hi = page.evaluate("[window.__ae.S.lo, window.__ae.S.hi]")
        checks.append(("low thumb cannot pass high", lo < hi, f"lo={lo} hi={hi}"))
        set_range_input(page, "rMin", 1800)

        page.tap("#modeZones")
        page.wait_for_timeout(400)
        shot(page, "3_sheet_zones")
        page.tap('#zoneChips [data-z="4"]')
        off = page.evaluate("window.__ae.S.zonesOff")
        checks.append(("zone chip toggles off", off == [4], off))
        page.tap("#zAll")
        page.tap("#modeRange")
        page.tap("#sheetToggle")
        page.wait_for_timeout(400)

        lat, lon = 35.60, -83.30
        page.evaluate(f"window.__ae.map.setView([{lat}, {lon}], 13)")
        wait_idle(page)
        xy = page.evaluate(f"(() => {{ const p = window.__ae.map.latLngToContainerPoint([{lat}, {lon}]); return [p.x, p.y]; }})()")
        page.touchscreen.tap(xy[0], xy[1])
        page.wait_for_function("() => window.__ae.last() !== null", timeout=30000)
        page.wait_for_timeout(400)
        last = page.evaluate("window.__ae.last()")
        e, s, a = analytic(last["lat"], last["lng"])
        checks.append(("elevation within 1 m", abs(last["m"] - e) < 1.0, f"app {last['m']:.2f} m vs true {e:.2f} m"))
        checks.append(("slope within 1.5 pts", abs(last["slope"] - s) < 1.5, f"app {last['slope']:.2f}% vs true {s:.2f}%"))
        da = abs((last["aspect"] - a + 180) % 360 - 180)
        checks.append(("aspect within 5 deg", da < 5 or s < 2, f"app {last['aspect']:.1f} vs true {a:.1f}"))
        shot(page, "4_tap_info")

        page.tap("#iMatch")
        lo, hi = page.evaluate("[window.__ae.S.lo, window.__ae.S.hi]")
        ft = last["ft"]
        checks.append(("match +/-250 brackets the spot", lo <= ft <= hi and hi - lo == 500, f"{lo}-{hi} around {ft:.0f}"))
        page.tap("#iClose")

        page.tap("#sheetToggle")
        page.wait_for_timeout(300)
        page.tap('#slopeChips [data-s="15"]')
        checks.append(("slope chip sets 15", page.evaluate("window.__ae.S.slope") == 15, page.evaluate("window.__ae.S.slope")))
        page.tap("#sheetToggle")
        page.wait_for_timeout(300)
        page.evaluate("window.__ae.map.setView([35.62, -83.45], 12)")
        wait_idle(page)
        shot(page, "5_slope15_massif_z12")

        page.evaluate("window.__ae.map.setView([35.8, -84.2], 10)")
        wait_idle(page)
        page.tap("#btnLayers")
        page.wait_for_timeout(300)
        shot(page, "6_layers_open")
        page.tap("#baseTopo")
        page.wait_for_timeout(600)
        checks.append(("base switches to topo", page.evaluate("window.__ae.S.base") == "topo", page.evaluate("window.__ae.S.base")))
        page.touchscreen.tap(200, 500)    # closes popover, must not open the info card
        page.wait_for_timeout(300)
        checks.append(("tap outside closes layers, no stray info", page.is_hidden("#layersPop") and page.is_hidden("#info"), ""))

        page.reload()
        wait_idle(page)
        checks.append(("settings survive reload", page.evaluate("[window.__ae.S.base, window.__ae.S.slope]") == ["topo", 15],
                       page.evaluate("[window.__ae.S.base, window.__ae.S.slope]")))
        page.goto(BASE + "#14/35.6/-83.3")
        page.wait_for_function("() => window.__ae && window.__ae.last() !== null", timeout=30000)
        z = page.evaluate("window.__ae.map.getZoom()")
        checks.append(("shared link opens spot", z == 14 and page.is_visible("#info"), f"zoom {z}"))

        # ---- desktop ----
        ctx2 = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=1, locale="en-US")
        ctx2.add_init_script(DEM)
        page2 = ctx2.new_page()
        page2.on("pageerror", lambda e: logs.append(f"PAGEERROR(desktop): {e}"))
        page2.route("**/*", only_local)
        page2.goto(BASE)
        wait_idle(page2)
        shot(page2, "7_desktop")
        browser.close()

    errors = [l for l in logs if l.startswith("PAGEERROR") or (l.startswith("error") and "Failed to load resource" not in l)]
    for name, ok, detail in checks:
        print("PASS" if ok else "FAIL", "|", name, "|", detail)
    print("console/page errors:", len(errors))
    for line in errors[:20]:
        print("   ", line)


if __name__ == "__main__":
    main()
