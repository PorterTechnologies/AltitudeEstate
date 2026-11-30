#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Inline Leaflet + app CSS/JS into one self-contained dist/index.html."""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent
LEAF = ROOT / "node_modules/leaflet/dist"


def read(p):
    return pathlib.Path(p).read_text(encoding="utf-8")


def main():
    tpl = read(ROOT / "src/index.template.html")
    leaflet_js = re.sub(r"//# sourceMappingURL=.*$", "", read(LEAF / "leaflet.js"), flags=re.M)
    parts = {
        "/*LEAFLET_CSS*/": read(LEAF / "leaflet.css"),
        "/*APP_CSS*/": read(ROOT / "src/app.css"),
        "/*LEAFLET_JS*/": leaflet_js,
        "/*APP_JS*/": read(ROOT / "src/app.js"),
    }
    for key, body in parts.items():
        assert key in tpl, f"placeholder {key} missing"
        assert "</script" not in body.lower() and "</style" not in body.lower(), f"{key} would break out of its tag"
        tpl = tpl.replace(key, body)
    out = ROOT / "dist/index.html"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(tpl, encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size / 1024:.0f} KB)")


if __name__ == "__main__":
    main()
