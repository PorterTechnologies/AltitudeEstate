#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""How many for-sale listings RentCast has around a few Tennessee and Alabama county seats.

Run by .github/workflows/rentcast-coverage.yml with the RENTCAST_API_KEY repository secret. The key is
read from the environment and never printed. Two calls per area (land, then every type), 12 in all,
well under the free plan's 50 a month. Without the key it skips and exits cleanly.

  python3 tools/rentcast_coverage.py            # live run (needs RENTCAST_API_KEY)
  python3 tools/rentcast_coverage.py --dry-run  # print the planned calls, no network
"""
import json
import os
import statistics
import sys
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.rentcast.io/v1/listings/sale"
RADIUS_MI = 12
MAX_CALLS = 12
# County seat, county, state, lat, lon
AREAS = [
    ("Sevierville", "Sevier", "TN", 35.8681, -83.5618),
    ("Maryville", "Blount", "TN", 35.7565, -83.9705),
    ("Crossville", "Cumberland", "TN", 35.9489, -85.0269),
    ("Fort Payne", "DeKalb", "AL", 34.4443, -85.7197),
    ("Scottsboro", "Jackson", "AL", 34.6723, -86.0341),
    ("Athens", "Limestone", "AL", 34.8023, -86.9717),
]


class Stop(Exception):
    """An answer that means further calls would fail too (bad key, no plan, rate limit)."""


def query(lat, lon, land):
    q = {"latitude": lat, "longitude": lon, "radius": RADIUS_MI, "status": "Active", "limit": 500, "includeTotalCount": "true"}
    if land:
        q["propertyType"] = "Land"
    return API + "?" + urllib.parse.urlencode(q)


def fetch(url, key):
    req = urllib.request.Request(url, headers={"X-Api-Key": key, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            total = r.headers.get("X-Total-Count")
            rows = json.load(r)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 429):
            raise Stop(f"RentCast answered HTTP {e.code}; stopping so no more calls are spent") from None
        return None, None, f"HTTP {e.code}"
    rows = rows if isinstance(rows, list) else []
    return (int(total) if total and total.isdigit() else len(rows)), rows, ""


def describe(rows):
    """Field fill rates and a median price from one page of listings (up to 500)."""
    if not rows:
        return {}
    n = len(rows)
    has = lambda k: sum(1 for r in rows if r.get(k) not in (None, "", 0)) / n
    prices = [r["price"] for r in rows if isinstance(r.get("price"), (int, float)) and r["price"] > 0]
    return {
        "sample": n,
        "with_coords": round(has("latitude") * 100),
        "with_lot_size": round(has("lotSize") * 100),
        "with_agent_or_office": round(sum(1 for r in rows if r.get("listingAgent") or r.get("listingOffice")) / n * 100),
        "median_price": int(statistics.median(prices)) if prices else None,
        "median_days_on_market": int(statistics.median([r["daysOnMarket"] for r in rows if isinstance(r.get("daysOnMarket"), int)]))
        if any(isinstance(r.get("daysOnMarket"), int) for r in rows) else None,
    }


def main():
    dry = "--dry-run" in sys.argv
    key = os.environ.get("RENTCAST_API_KEY", "").strip()
    if not dry and not key:
        print("RENTCAST_API_KEY is not set, so nothing was asked of RentCast. Add the repository secret, then re-run this job.")
        return 0
    calls, out, stopped = 0, [], ""
    for town, county, st, lat, lon in AREAS:
        row = {"area": f"{county} County, {st} (within {RADIUS_MI} mi of {town})"}
        for land in (True, False):
            url = query(lat, lon, land)
            if dry:
                print(url)
                continue
            if stopped or calls >= MAX_CALLS:
                break
            calls += 1
            try:
                total, rows, err = fetch(url, key)
            except Stop as e:
                stopped = str(e)
                break
            k = "land" if land else "all"
            row[k] = total if not err else err
            row[k + "_fields"] = describe(rows or [])
        out.append(row)
    if dry:
        return 0
    lines = ["## RentCast for-sale coverage", "", f"{calls} calls. Active listings within {RADIUS_MI} miles of each county seat.", "",
             "| Area | Land | All types | Land with lot size | Land median price |", "|---|---|---|---|---|"]
    for r in out:
        lf = r.get("land_fields", {})
        price = lf.get("median_price")
        lines.append(f"| {r['area']} | {r.get('land', '-')} | {r.get('all', '-')} | "
                     f"{str(lf.get('with_lot_size', '-')) + '%' if lf else '-'} | {'$' + format(price, ',') if price else '-'} |")
    if stopped:
        lines += ["", "Stopped early: " + stopped]
    text = "\n".join(lines)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write(text + "\n")
    with open("rentcast-coverage.json", "w", encoding="utf-8") as f:
        json.dump({"radius_mi": RADIUS_MI, "calls": calls, "stopped": stopped, "areas": out}, f, indent=2)
    return 1 if stopped else 0


if __name__ == "__main__":
    sys.exit(main())
