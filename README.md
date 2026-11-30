# Altitude Estate

Find land by elevation. A free, phone-first map that highlights the ground between two elevations, hides slopes that are too steep, and tells you the elevation, slope and facing direction of any spot you tap.

**Live:** https://portertech.llc/vibecoded/AltitudeEstate/

Built for families scouting rural property, where elevation shapes the climate and slope decides what you can build.

## Features

- **Range:** highlight one elevation band, such as 1,800–3,000 ft. Everything else dims.
- **Zones:** colour the map in 250, 500 or 1,000 ft bands, and switch bands on or off.
- **Max slope:** keep only ground gentler than 30, 20, 15, 10 or 5 percent.
- **Tap a spot:** elevation in feet and metres, slope, which way the ground faces, a shareable link, and a hand-off to Google Maps.
- **Get around:** search places or paste coordinates, show your location, and switch between dark relief, USGS topo and satellite base maps.

## Privacy

No accounts, analytics, cookies or ads. Settings stay in your browser's local storage. Your browser loads map tiles straight from the providers below, and place searches go to OpenStreetMap Nominatim.

## Data sources

| Layer | Source |
|---|---|
| Elevation | [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/): USGS 3DEP in the US, SRTM and others elsewhere ([attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)) |
| Base maps | [USGS The National Map](https://www.usgs.gov/programs/national-geospatial-program/national-map); © OpenStreetMap contributors, © CARTO |
| Place search | [OpenStreetMap Nominatim](https://nominatim.org/) |

Elevation and slope are estimates from public terrain data, not a survey.

## How it works

The whole app is one self-contained `index.html`: [Leaflet](https://leafletjs.com/) plus vanilla JavaScript, with no framework and no server. The browser decodes Terrarium-encoded elevation tiles, derives slope and hillshade with Horn's method, and paints the overlay into one canvas per view, so dragging a slider recolours the map in a single pass. Point readouts always use the most detailed tiles, whatever the zoom.

## Build and test

```sh
npm ci                 # Leaflet 1.9.4
python3 build.py       # writes dist/index.html
```

The tests run headless Chrome at phone size against synthetic terrain with known values, checking the elevation, slope and aspect math and the controls:

```sh
pip install playwright numpy pillow
python3 test/tileserver.py dist 8765 &
CHROME=/path/to/chrome python3 test/test_mobile.py
```

## Deployment

Each push to `main` runs [`.github/workflows/site.yml`](.github/workflows/site.yml), which builds the page and force-pushes `index.html` and `LICENSE` to the `site` branch. WordPress.com deploys the `site` branch to `/vibecoded/AltitudeEstate/` on portertech.llc.

The dark relief base map and its place names come from CARTO, which needs a free key ([request one](https://carto.com/basemaps/apikey) and restrict it to your domain). Store it as the repository secret `CARTO_KEY` and the build injects it. Without a key, the relief view shows shaded terrain only; the USGS topo and satellite views need no key.

## Roadmap

- Parcel boundaries, starting with North Carolina's free statewide layer.

## License

Copyright © 2026 Porter Tech LLC. Licensed under the [GNU Affero General Public License v3.0 or later](LICENSE).

If you run a modified copy as a public website, the AGPL requires you to offer its users your source code. The simplest way is to keep the "Source code" link under *Data and credits* pointed at your fork.

The built page bundles Leaflet (BSD 2-Clause; © 2010–2023 Volodymyr Agafonkin, © 2010–2011 CloudMade).
