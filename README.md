# Altitude Estate

Find land by elevation. A free, phone-first map that highlights the ground between two elevations, hides slopes that are too steep, and tells you the elevation, slope and facing direction of any spot you tap.

**Live:** https://portertech.llc/vibecoded/AltitudeEstate/

Built for families scouting rural property, where elevation shapes the climate and slope decides what you can build.

## Features

- **Range:** highlight one elevation band, such as 1,800–3,000 ft. Everything else dims.
- **Zones:** colour the map in 250, 500 or 1,000 ft bands, and switch bands on or off.
- **Max slope:** keep only ground gentler than 30, 20, 15, 10 or 5 percent.
- **Tap a spot:** elevation in feet and metres, slope, which way the ground faces, a shareable link (it carries your elevation range too), tap-to-copy coordinates, and a hand-off to Google Maps.
- **Get around:** search places or paste coordinates in any common form (`35.6, -83.3`, `35.6N 83.3W`, `35°36'N 83°18'W`), show your location, and switch between relief, USGS topo and satellite base maps. A sun/moon button switches the Porter Tech light and dark theme.
- **Type it your way:** elevation boxes take `1,800`, `2.5k` or `900m`.
- **For sale on this map:** pick houses or land, price, beds, baths and lot size, then open Zillow (searching exactly the area on your map, with every filter) or Realtor.com (the ZIP or town at the map centre) in a new tab. Altitude Estate has no listings of its own.
- **Property lines in your band:** from lot zoom (14) up, lots in Tennessee (all 95 counties) and Limestone County, Alabama are outlined from the public parcel maps. A lot at least half inside your range is filled in the highlight colour, a lot partly inside is dashed, and the rest fade; "Only lots mostly in range" hides the rest. Tap a lot for its address, owner on record, acres, the height span it covers and how much of it is in your range, with a Zillow search framed on that lot and, in Tennessee, a link to its state tax record.
- **Map features:** in the layers menu, switch on state lines, county lines, lakes, rivers and streams, fault lines, national forests, parks and public land (up to zoom 11, past which its data gets too coarse), and FEMA flood zones (from street zoom, 14, up). Each is tinted to read on the dark or light theme.
- **Phone-friendly:** the bottom sheet opens with a tap on Adjust or a swipe, and the range slider moves by drag or by tapping the track.

## Privacy

No accounts, analytics, cookies or ads. Settings stay in your browser's local storage. Your browser loads map tiles straight from the providers below, and place searches go to OpenStreetMap Nominatim, as does the map centre (to find its ZIP for Realtor.com) while the for-sale filters are on screen. With property lines on, the map area is sent to the public parcel services below to fetch the lots in view, and each map feature you switch on loads its images for the area in view from the public service below. The Zillow and Realtor.com buttons only open those sites in a new tab when you tap them.

## Data sources

| Layer | Source |
|---|---|
| Elevation | [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/): USGS 3DEP in the US, SRTM and others elsewhere ([attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)) |
| Base maps | [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map); © OpenStreetMap contributors, © CARTO |
| Place search | [OpenStreetMap Nominatim](https://nominatim.org/) |
| State and county lines | [U.S. Census Bureau TIGERweb](https://tigerweb.geo.census.gov/) |
| Lakes, rivers and streams | [USGS National Hydrography Dataset](https://www.usgs.gov/national-hydrography), via The National Map |
| Fault lines | [USGS Quaternary Fault and Fold Database](https://www.usgs.gov/programs/earthquake-hazards/faults) |
| National forests | [USDA Forest Service](https://data.fs.usda.gov/geodata/edw/datasets.php) administrative boundaries |
| Parks and public land | [USGS PAD-US 3.0](https://www.usgs.gov/programs/gap-analysis-project/science/pad-us-data-overview), by manager type |
| Flood zones | [FEMA National Flood Hazard Layer](https://www.fema.gov/flood-maps/national-flood-hazard-layer) |
| Property lines, Tennessee | [Tennessee Comptroller of the Treasury](https://comptroller.tn.gov/office-functions/pa/gisredistricting/redistricting-and-land-use-maps/parcel-data.html) public parcel maps: the statewide public-use layer. It leaves out nine counties with their own assessment systems. The state marks this data "not intended for commercial use". |
| Property lines, Davidson County | [Metro Nashville open data](https://www.nashville.gov/departments/planning/mapping-and-gis) parcels from the Planning Department and Assessor of Property, updated daily. Stacked condo floors are left out so a tower draws as one lot. Hamilton, Knox, Montgomery, Rutherford, Shelby, Williamson, Chester and Hickman have no public keyless layer yet, and the app says so there. |
| Property lines, Alabama | Limestone County, Alabama GIS parcel map |

Elevation and slope are estimates from public terrain data, not a survey. Property lines are tax maps for reference, not legal boundaries. Flood zones are FEMA's effective maps for reference, not a flood determination.

## How it works

The whole app is one self-contained `index.html`: [Leaflet](https://leafletjs.com/) plus vanilla JavaScript, with no framework and no server. The pure logic lives in `src/core.js` (unit-tested under Node) and the page wiring in `src/app.js`. A Content-Security-Policy, built with hashes of the inline code, allows only the page's own scripts and the map, elevation and search hosts. The browser decodes Terrarium-encoded elevation tiles, derives slope and hillshade with Horn's method, and paints the overlay into one canvas per view, so dragging a slider recolours the map in a single pass. Point readouts always use the most detailed tiles, whatever the zoom.

## Listing feeds (RESO)

Not on the map yet. This is the groundwork for showing for-sale listings from a licensed feed.

- **Format:** every listing is a RESO Data Dictionary 2.0 Property record (`ListingKey`, `StandardStatus`, `PropertyType`, `ListPrice`, `Latitude`, `Longitude`, `LotSizeAcres` and so on), the format every MLS shares. The logic is in [`src/reso.js`](src/reso.js).
- **RESO Web API:** an adapter for the OData feed MLSs serve to members and licensed vendors. It builds `$filter` queries for a map box, statuses and property types, reads `$metadata` to tell whether lookups are plain strings or enum types (`--enum string` forces plain literals for servers that only match those), and only asks for fields the server has. It pages by `@odata.nextLink` when the server sends one, and only on the server's own origin so the token never goes anywhere else; otherwise it pages with `$skip`.
- **RentCast:** the first adapter, mapped onto the same RESO fields. It keeps agent and office names but no phone numbers or emails.
- **IDX display rules:** a listing marked `InternetEntireListingDisplayYN = false` is dropped, and `InternetAddressDisplayYN = false` hides the street address.
- **Ingest tool:** [`tools/ingest.mjs`](tools/ingest.mjs) writes one GeoJSON file for a box. Keys come only from the environment (`RESO_TOKEN`, `RENTCAST_API_KEY`), never from the page, because a static page cannot keep a secret. The plan is for CI to run it with a repository secret and publish the file beside the page.
- **Reference test:** [`.github/workflows/reso-reference.yml`](.github/workflows/reso-reference.yml) runs the ingest against RESO's own [reference server](https://github.com/RESOStandards/reso-tools) and its seeded sample listings, in both string and enum-type modes.

Before any of this goes live, two licence points need checking: whether RentCast's terms allow its listings on a public page, and the display rules of whichever MLS grants a feed. Listings are never scraped from Zillow, Redfin or Realtor.com; their terms forbid it.

## Build and test

```sh
npm ci                 # Leaflet 1.9.4
python3 build.py       # writes dist/index.html
```

There are 281 tests, listed in [TESTS.md](TESTS.md): 163 unit tests of the logic, listing feeds and build, and 118 browser test cases of the built page against synthetic terrain and a synthetic parcel grid with known values, in headless Chromium at phone and desktop size plus Android (Chromium) and iPhone (WebKit) phone profiles.

```sh
npm run test:unit                                   # Node only
pip install -r requirements-dev.txt
python3 -m playwright install chromium webkit
npm run test:e2e                                    # builds, then runs the browser tests
```

## Deployment

Every pull request and push runs the tests in [`.github/workflows/site.yml`](.github/workflows/site.yml). A push to `main` then builds the page and force-pushes `index.html` and `LICENSE` to the `site` branch, but only if every test passed. WordPress.com deploys the `site` branch to `/vibecoded/AltitudeEstate/` on portertech.llc.

The relief base map and its place names come from CARTO (its dark or light style, matching the theme), which needs a free key ([request one](https://carto.com/basemaps/apikey) and restrict it to your domain). Store it as the repository secret `CARTO_KEY` and the build injects it. Without a key, the relief view shows shaded terrain only; the USGS topo and satellite views need no key.

## Roadmap

- More Alabama counties as their own parcel services are confirmed public. Statewide Alabama coverage, and listing data, need a paid licence or a broker's MLS feed.

## License

Copyright © 2026 Porter Tech LLC. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).

If you run a modified copy as a public website, the AGPL requires you to offer its users your source code. The simplest way is to keep the "Source code" link under *Data and credits* pointed at your fork.

The built page bundles Leaflet (BSD 2-Clause; © 2010–2023 Volodymyr Agafonkin, © 2010–2011 CloudMade).
