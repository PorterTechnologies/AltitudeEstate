# Test cases

281 automated tests: 163 unit tests of the app's logic, listing feeds and build (Node's built-in runner, no dependencies) and 118 browser test cases of the built page (Playwright + pytest): 85 in headless Chromium at phone and desktop size, and 33 phone cases on an Android profile (Chromium) and iPhone profiles (WebKit, Safari's engine). CI runs all of them on every pull request and before every publish; a failing test stops the deploy.

The browser tests run against a local server that makes synthetic elevation tiles from a known formula, and a grid of square test lots from a fake parcel service, so readouts and lot scores are checked against true values, offline. Place search and geolocation are mocked; every other outside request is blocked.

```sh
npm ci && npm run test:unit                      # 163 unit tests
pip install -r requirements-dev.txt && python3 -m playwright install chromium webkit
npm run test:e2e                                  # builds, then 118 browser test cases
```

## Unit tests (`test/unit`)

### Settings, range edits, presets (`settings.test.js`)

| ID | Checks |
|---|---|
| U01 | No stored settings gives defaults and marks first run |
| U02 | Non-object storage (array, number, string) is treated as first run |
| U03 | Valid stored settings are kept as they were |
| U04 | Colour names that are not swatches fall back, including prototype keys |
| U05 | Zone width must be 250, 500 or 1000 |
| U06 | Switched-off zones are de-duplicated whole zone numbers in range |
| U07 | Unknown mode and base map fall back to defaults |
| U08 | Stored range is clamped and kept at least 50 ft wide |
| U09 | Non-numeric range values fall back to defaults instead of zero |
| U10 | Slope limit must be one of the offered chips |
| U11 | Strength is clamped to 20-90 percent |
| U12 | Highlight and labels are on unless stored as exactly false |
| U13 | Saved map view is validated and its zoom clamped |
| U14 | Num() treats null, empty and booleans as missing |
| U15 | Low slider cannot pass the high end |
| U16 | High slider cannot go below the low end |
| U17 | Typing a low value above the high end pushes the high end up |
| U18 | Typing a high value below the low end pulls the low end down, never below zero |
| U19 | "Highlight ±250 ft" brackets the reading, snapped to 50 ft |
| U20 | "Highlight ±250 ft" below sea level still gives a valid range (was hi < lo) |
| U21 | "Highlight ±250 ft" near Everest stays inside the allowed range |
| U22 | Presets are contiguous and "4k+" has no 7,000 ft ceiling (was capped at 7,000) |

### Colours, zones, overlay painting (`render.test.js`)

| ID | Checks |
|---|---|
| U23 | Colour ramp hits its stops and interpolates between them |
| U24 | Zone lists cover 0-7,000 ft and end with an open-ended zone |
| U25 | Pack and unpack round-trip RGBA |
| U26 | Range highlight on a plain base map is the swatch colour at the chosen strength |
| U27 | Highlight off on a plain base map draws nothing |
| U28 | Relief base map shades slopes: sunlit white, shadowed black, flat clear |
| U29 | Zones: switched-off zones are dimmed, and all-off shows nothing |
| U30 | Lookup table is large enough for the finest zones and reused when it fits |
| U31 | Range classes: inside, outside and too steep, with inclusive edges |
| U32 | Zone classes follow the band, clamp at both ends and add one when too steep |
| U33 | Deep water and highlight-off pixels are class 0 |
| U34 | Overlay painter agrees with classify, and blanks missing tiles and off-world rows |

### Elevation decoding, slope and aspect (`terrain.test.js`)

| ID | Checks |
|---|---|
| U35 | Terrarium encode/decode round-trips to within 1/256 m, including below sea level |
| U36 | Tile rows map to the right latitudes |
| U37 | Pixel size is about 156 km at zoom 0 and about 2.4 m at zoom 15 near the equator |
| U38 | Flat ground has zero slope and neutral hillshade |
| U39 | An east-facing plane reads the analytic slope and faces east |
| U40 | A south-facing plane faces south, a north-west plane faces NW |
| U41 | Readout interpolates elevation between pixel centres |
| U42 | Readout clamps at tile edges instead of reading outside |
| U43 | Cliffs saturate the slope byte at 255 without wrapping |
| U44 | Compass names wrap correctly around north |

### Coordinates, typed values, shared links, text, search (`parse.test.js`)

| ID | Checks |
|---|---|
| U45 | Decimal coordinates with comma, space, semicolon or plus signs |
| U46 | Hemisphere letters before or after, any case, in either order |
| U47 | Degrees-minutes-seconds with ASCII or typographic marks |
| U48 | Things that are not coordinates are left for place search |
| U49 | Typed elevations accept commas, units, decimals and "k" (decimals used to multiply by 10) |
| U50 | Typed elevations reject negatives and junk (a minus sign used to be dropped silently) |
| U51 | Shared links: zoom/lat/lon, with an optional range |
| U52 | Shared links outside the globe, or with a bad range, are ignored |
| U53 | Share links round-trip and keep the /vibecoded/AltitudeEstate/ path |
| U54 | Google Maps hand-off uses six decimals |
| U55 | Readout text: flat ground, slope with facing, and where it sits against the range |
| U56 | Readout text in zones mode, including the top zone and below sea level |
| U57 | Sheet summary for range, open-ended range, zones, highlight off and slope |
| U58 | Place-search URL is US-only, encoded, and biased to the view |
| U59 | Place-search results drop rows without a name or position and bad bounding boxes |

### Single-file build, CSP, CARTO key (`build.test.js`)

| ID | Checks |
|---|---|
| U60 | Build succeeds and leaves no placeholders behind |
| U61 | Page is self-contained: no external scripts or styles and no relative asset paths |
| U62 | CSP allows exactly the inline scripts and styles, by hash |
| U63 | Without a CARTO key the page builds with an empty key and no placeholder |
| U64 | A CARTO key is injected exactly once; a malformed key fails the build |

### Homes and land for sale (`property.test.js`)

| ID | Checks |
|---|---|
| U65 | Missing or broken stored property filters fall back to "anything" |
| U66 | Only the offered price, bed/bath and acre steps are kept |
| U67 | A max price at or below the min is dropped |
| U68 | Land searches ignore beds and baths |
| U69 | Short labels for prices and filter summaries |
| U70 | Zillow link carries the map box and zoom, with no filters when none are set |
| U71 | Zillow price, beds, baths and lot filters (lot converted to square feet), houses only |
| U72 | Zillow land search turns off every home type but land |
| U73 | Zillow box is rounded and the zoom clamped |
| U74 | Reverse lookup reads a US ZIP, town and state |
| U75 | Reverse lookup gives nothing outside the US or for junk |
| U76 | Realtor.com link uses the ZIP, else City_ST, and is safe to put in a URL path |
| U77 | Reverse lookup URL asks OpenStreetMap for an address at the map centre |

### Property lines (`parcels.test.js`)

| ID | Checks |
|---|---|
| U78 | Parcel settings default on, with the in-range-only filter off, and survive bad stored values |
| U79 | Every source is https ArcGIS REST with a sane box inside Tennessee or Alabama |
| U80 | Hosts list each source origin once |
| U81 | build.py allows every parcel host in connect-src |
| U82 | Sources are picked by the view box: Nashville gets the statewide and Davidson layers, Iowa gets none |
| U83 | Cells cover the box at zoom 14 |
| U84 | Query URL asks for GeoJSON in WGS84 for the box, with only the needed fields |
| U85 | Field names are guessed for county layers with their own schema |
| U86 | Text is cleaned of control characters, squeezed and cut to length |
| U87 | Tennessee number-last addresses are put number-first |
| U88 | Assessor links are kept only as https on the source host, with no credentials |
| U89 | Acres are computed from the outline, minus holes |
| U90 | Point-in-lot handles holes and multipolygons |
| U91 | A Tennessee feature becomes a tidy lot record |
| U92 | Bad acreage falls back to the computed area; Limestone adds the city to the address |
| U93 | Features without usable polygons are dropped |
| U94 | Answers are parsed, the transfer-limit flag is read in both places, and errors throw |
| U95 | Sample points fall inside the lot, up to the cap, and slivers still get points |
| U96 | Band share counts samples inside the range and skips no-data points |
| U97 | The slope limit takes steep ground out of the share |
| U98 | Zones mode counts only the zones still switched on |
| U99 | Tiers: half or more is in, some is part, none is out, highlight off is plain |
| U100 | Lot facts read as acres, a height span, the share and the county |
| U101 | The per-lot Zillow link frames that lot closely and keeps the filters |

### Listing feeds in RESO format (`reso.test.js`)

Fixtures are in `test/fixtures/reso`: OData pages (with a same-origin next link, a cross-origin one and an error), enum-type records, two `$metadata` documents and a RentCast page. No test touches the network.

| ID | Checks |
|---|---|
| U102 | The model uses RESO Data Dictionary field names; `$select` leaves out our own source tag |
| U103 | Enum-type lookup values come back as standard names |
| U104 | A clean record keeps its fields, with prices and coordinates read from text |
| U105 | IDX: a listing kept off the internet is dropped |
| U106 | IDX: a hidden address is blanked and never rebuilt from street parts |
| U107 | Records with no key or no usable location are dropped |
| U108 | Lot size falls back to square feet, then to LotSizeArea and its units |
| U109 | Nonsense prices, years, counts and dates are blanked |
| U110 | Text is trimmed, stripped of control characters and capped |
| U111 | A missing address is built from the street parts |
| U112 | The box filter uses ge/le on Latitude and Longitude |
| U113 | Lookups are quoted strings in string mode and qualified members in enum-type mode |
| U114 | Quotes inside a value are doubled, so a value cannot break out of the filter |
| U115 | A changed-since date becomes a ModificationTimestamp filter |
| U116 | The query selects our fields, orders by key and clamps `$top` |
| U117 | `$metadata` tells enum-type servers from string servers and gives the namespace |
| U118 | `$select` is narrowed to fields the server's Property entity has |
| U119 | An OData page gives records, the count and a same-origin next link |
| U120 | A next link to another origin is never followed |
| U121 | An OData error or a non-object answer throws with the server's message |
| U122 | Enum-type records come back with standard names |
| U123 | A RentCast sale listing maps onto RESO fields |
| U124 | RentCast listings keep agent and office names but no phone or email |
| U125 | Every RentCast type has a standard RESO type and sub type |
| U126 | A RentCast search is the circle around the box, capped at 100 miles |
| U127 | RESO types turn into RentCast types for the search |
| U128 | Ingest pages through a RESO server, trims to the box and drops repeats |
| U129 | The bearer token goes in a header on every page, never in a URL |
| U130 | Ingest stops at maxPages and flags the result as cut short |
| U131 | Ingest stops at maxRecords, even part way through a page |
| U132 | A server error stops ingest with its message |
| U133 | The RentCast adapter pages by offset while pages come back full; the key stays in a header |
| U134 | The RentCast adapter reads the fixture page and drops what falls outside the box |
| U135 | A RentCast error message stops ingest |
| U136 | GeoJSON output is lon/lat points with the format named, and reads back the same |
| U137 | Reading a GeoJSON file cleans it again, so a hidden listing cannot be slipped in |
| U138 | With no next link, a full page asks again with `$skip`; a short page ends it |
| U139 | A server's next link wins over `$skip` paging |
| U140 | Ingest says why records were dropped |

The RESO reference server workflow (`reso-reference.yml`) also runs `tools/ingest.mjs` against the seeded reference server in string and enum-type modes and checks the output with `test/reso_reference_check.mjs`. Those runs are not counted above.

### Map features: state and county lines, water, faults, forests, public land, flood zones (`overlays.test.js`)

| ID | Checks |
|---|---|
| U141 | Every feature has a unique id, a label, an https service, a credit link and a sane zoom |
| U142 | Fills stack underneath and lines on top |
| U143 | The host list names exactly the origins the features load from |
| U144 | `build.py` allows every feature host in `img-src` |
| U145 | Tile box: zoom 0 is the whole web-Mercator world |
| U146 | Tile box: zoom 1 splits the world into quarters, rows counted from the top |
| U147 | Tile box: a zoom-12 tile in Tennessee is 9.78 km square and holds its own corner |
| U148 | A drawn feature asks the MapServer export for one transparent 256-px PNG per tile |
| U149 | On high-density screens a drawn feature asks for 512 px at 192 dpi, same box |
| U150 | A cached feature fills in z/y/x and ignores screen density |
| U151 | County, forest and flood layers point at the right service layers |
| U152 | Public land is upscaled past zoom 9, where its tile cache ends |
| U153 | Flood zones only draw at street scale; the hint names them until then |
| U154 | Settings: map features default to off |
| U155 | Settings: stored map features keep known ids once each and drop anything else |
| U156 | Settings never share the default list |
| U157 | Looking up a feature by id finds each one and nothing else |
| U158 | The built page allows the feature hosts in `img-src` only, not `connect-src` |
| U159 | The zoom hint names everything that waits on zoom, such as "property lines and flood zones" |
| U160 | Flood tiles ask for twice the pixels at the same dpi, so every zoom-14 tile is inside FEMA's drawing scale |
| U161 | Public land stops past zoom 11, where its zoom-9 tiles blur, and the hint says to zoom out |
| U162 | Davidson reads Metro Nashville parcels with fixed fields and leaves stacked condo floors out |
| U163 | The eight uncovered Tennessee counties are named where the view sits, and covered places are not |

## Browser tests (`test/e2e/test_app.py`)

| ID | Checks |
|---|---|
| E01 | Page loads with no script errors or CSP violations, the summary reads 1,800–3,000 ft, and terrain tiles draw |
| E02 | The Content-Security-Policy really blocks an injected inline script |
| E03 | The page works under /vibecoded/AltitudeEstate/ and a shared link keeps that path |
| E04 | Desktop: the panel starts open and zoom buttons show |
| E05 | The first-visit tip shows once, not after a reload |
| E06 | Tapping a spot reads elevation within 1 m, slope within 1.5 points and facing within 5° of the true terrain (3 places: massif flank, plateau, ridge-and-valley) |
| E07 | The spot card says where the spot sits against the range and links to Google Maps safely |
| E08 | "Highlight ±250 ft" brackets the tapped spot |
| E09 | The close button and Escape close the spot card |
| E10 | "Share spot" copies a link with the spot and the range |
| E11 | Tapping the coordinates copies them |
| E12 | The bottom sheet opens and closes, with aria-expanded kept in step |
| E13 | The low slider cannot pass the high one |
| E14 | Typed "2.5k" sets 2,500 ft; junk puts the old value back |
| E15 | A typed decimal (3200.5) is rounded, not multiplied by ten |
| E16 | Typing a high end below the low end pulls the low end down |
| E17 | The 4k+ preset has no ceiling and reads "4,000+ ft" |
| E18 | A colour swatch changes the highlight colour |
| E19 | The strength slider is saved |
| E20 | The highlight switch turns the colouring off |
| E21 | The overlay paints the range colour everywhere for 0–29,050 ft and nowhere for 20,000+ ft |
| E22 | Zones: a chip switches one off, All off and All on work, and the summary counts them |
| E23 | Changing zone size rebuilds the list (250 ft gives 29 zones, ending 7,000+) |
| E24 | A slope limit shows the too-steep key and the low-zoom hint; the slope hint clears when zoomed in |
| E25 | Layers: switch to USGS topo; a tap outside closes the menu without opening a spot |
| E26 | Slope, colour and range survive a reload |
| E27 | Corrupt saved settings (not JSON, bad values, an array) fall back to defaults with no errors (3 cases) |
| E28 | A shared link opens the spot at its zoom |
| E29 | A shared link with a range applies the range and says so |
| E30 | A shared link off the globe is ignored |
| E31 | Changing the link while the page is open moves to the new spot |
| E32 | Coordinate search goes straight to the spot with no place lookup (decimal, N/W letters, degrees-minutes: 3 cases) |
| E33 | Place search lists results and picking one moves the map there |
| E34 | Search results work from the keyboard (arrows and Enter) |
| E35 | Search explains "No matches" and a search outage (2 cases) |
| E36 | Escape and the clear button close search results |
| E37 | An elevation outage shows a warning and "No elevation data here" |
| E38 | "My location" moves the map to the device position |
| E39 | A blocked location permission explains itself |
| E40 | Every button, input and link has an accessible name; lang, live region and status role are set |
| E41 | Visible touch targets are at least 44 px |
| E42 | The Range/Zones tabs always have exactly one selected |
| E43 | The panels follow the system light/dark setting until the theme button is pressed |
| E44 | The theme button switches light/dark, saves the choice and keeps it after a reload, at phone and desktop sizes (2 cases) |
| E45 | A saved theme choice beats the system setting, and the theme button works from the keyboard |
| E46 | With a CARTO key the base map and place names switch between CARTO's dark and light styles with the theme |
| E47 | The Porter Tech mark links to the app directory and is a 44 px tap target |

Parametrised tests count once per case: E06 ×3, E27 ×3, E32 ×3, E35 ×2, E44 ×2, so 47 test functions make 55 browser test cases.

## Phone tests (`test/e2e/test_mobile.py`)

Each runs on a Pixel 7 profile in Chromium and an iPhone 14 profile in WebKit (29 cases), except M03, which runs on an iPhone SE.

| ID | Checks |
|---|---|
| M01 | The closed sheet shows an Adjust cue in view; tapping it opens the range controls fully on screen |
| M02 | A swipe up or down on the sheet head opens or closes it, and the click a swipe leaves behind doesn't undo it |
| M03 | On a small iPhone (SE) the whole sheet scrolls into reach, down to the listing buttons, with no sideways overflow (iPhone SE only) |
| M04 | Nothing in the sheet runs off the side of the screen |
| M05 | Dragging the low thumb lowers the low end and updates the box and summary |
| M06 | Dragging the high thumb raises the high end without moving the low end |
| M07 | Tapping the slider track moves the nearer thumb to that spot |
| M08 | Typed range values work with the phone keyboard's Enter |
| M09 | Presets and the highlight switch work by tap |
| M10 | The for-sale button opens the sheet with the property filters in view |
| M11 | The Zillow link carries the map area, land type, lot size and price; beds and baths hide for land |
| M12 | The Realtor.com link uses the ZIP of the map centre (mocked lookup) |
| M13 | Outside the US the Realtor.com button stays off and explains why |
| M14 | Property filters are remembered after a reload |
| M15 | Loads and opens the property filters with no errors or policy violations |

## Property-line tests (`test/e2e/test_parcels.py`)

Run against a fake parcel service on the test server: a grid of 0.002-degree square lots over the synthetic terrain.

| ID | Checks |
|---|---|
| P01 | Lines load at lot zoom with no errors or policy violations |
| P02 | Lots mostly in the band read "in" and lots below it read "out", checked against true ground heights |
| P03 | Tiers are styled: highlight colour for in, dashed for part, faint for out |
| P04 | Moving the range rescores every lot |
| P05 | Highlight off draws plain outlines and disables the in-range-only filter |
| P06 | "Only lots mostly in range" hides every other lot |
| P07 | Tapping a lot opens its card: address number-first, owner, acres, share in range, county, a Zillow link framed on the lot |
| P08 | The tax-record link shows only for the assessor's own https site |
| P09 | Closing the card clears the selected lot |
| P10 | The for-sale panel counts the lots mostly in range |
| P11 | Zoomed out shows a hint and draws no lines |
| P12 | Outside coverage says where lines exist and sends no parcel requests |
| P13 | Turning lines off hides them and is remembered after a reload |
| P14 | Cells over the service's per-answer cap are split until every lot arrives |
| P15 | A dead parcel service says so without breaking the map |
| P16 | The light theme redraws outlines in a dark line colour |
| P17 | On a phone (Pixel 7 and iPhone 14), a tapped lot's card fits the screen with a full-size Zillow button |
| P18 | A county with no public property lines is named, not called broken, and the note never shows where lots load |

## Map-feature tests (`test/e2e/test_overlays.py`)

The services' image requests are answered with a stand-in PNG, so these check what the page asks for, where the images land and how the menu behaves, offline.

| ID | Checks |
|---|---|
| O01 | The layers menu lists seven features, all off, and nothing loads |
| O02 | State lines load as export tiles for the view, with the right box and layers |
| O03 | A phone asks for sharp 512-px tiles at 192 dpi |
| O04 | Turning a feature off removes it, and the choice is remembered after a reload |
| O05 | Water and public land use cached tiles; public land stops at its zoom-9 cache and is see-through |
| O06 | Flood zones wait for street zoom (14) and the hint names them, with property lines, until then |
| O07 | Features sit above the elevation colours and below the property lines, and taps pass through them |
| O08 | Tapping the map through state and county lines still reads the ground |
| O09 | State and county lines are retinted for the dark and the light theme (2 cases) |
| O10 | The theme button retints features that are already on |
| O11 | All seven at once load from each service, show their credits and break no policy |
| O12 | On a phone (Pixel 7 and iPhone 14) the whole menu fits or scrolls (2 cases) |
| O13 | Public land hides past zoom 11 with a zoom-out hint, and flood tiles ask for 512 px at 96 dpi |
