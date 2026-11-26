# Phase 3 — Terrain and scenario

State: **completa** (started 2026-11-24, exit criteria met 2026-11-25).

## Tasks

1. **DEM input**: GeoTIFF reader in the browser (library choice and its
   licence checked at the start of the phase). Copernicus DEM GLO-30 tiles
   as the default global source. Reader and licence/attribution check done
   in slice 2 (below); real tiles are not used yet.
2. **Catchment clip**: user polygon (GeoJSON) or outlet point + derived
   catchment; reprojection to a metric CRS (UTM zone of the area) and
   resampling to the solver grid. Cells outside the catchment are walls or
   inactive. Polygon clip, UTM and resampling done in slice 3; the
   outlet-derived catchment is not done yet.
3. **Manning map**: constant, or raster/land-cover lookup table. Every
   default `n` value carries its literature source; otherwise "sin
   verificar".
4. **Design storm input**: hyetograph JSON (`[{t_s, intensity_mm_h}]`,
   plus metadata: source, return period, duration). clima-ideas IDF curves
   and TR-55 distributions are later inputs, not this phase.
5. **Scenario JSON** v0 (draft, finalized in phase 5): grid, DEM source,
   Manning, storm, BCs, output times.

## Exit criteria

- A scenario built from a GLO-30 tile runs end to end on CPU and GPU.
- Every input displayed with source and period; site results carry the
  "sin verificar para sitios reales" notice.

## Slice 1 — Float32 bed precision at real elevations

Real DEM elevations are hundreds to thousands of metres. The GPU solver packed
the absolute bed (`aux.x`) and the order-2 initial surface (`aux.w`) into
Float32; at 1,000 m one Float32 ulp is about 6e-5 m, far above the 1e-6 lake
tolerance. This slice adds lake-at-rest and CPU/GPU agreement checks on
synthetic beds raised to realistic elevations ("caso sintético"; the offsets
are test values, not site claims) and packs the GPU bed relative to a Float64
vertical datum. Phase 2 tolerances are unchanged.

Evidence: synthetic cases (sin verificar para sitios reales); GPU measurements
use Chromium SwiftShader, not hardware. Values below are maxima after 100 steps,
shown as discharge (m²/s), depth error (m), and bed readback error (m):

| Case | Order | RED | GREEN |
| --- | --- | --- | --- |
| +1,000 m lake | 1 | 9.9774e-6, 2.6024e-5, 2.6342e-5 | 2.8436e-7, 2.5729e-8, 0 |
| +1,000 m lake | 2 | 5.6402e-7, 2.5729e-8, 2.6342e-5 | 3.1386e-7, 2.5729e-8, 0 |
| +3,500 m lake | 1 | 5.9626e-5, 1.2235e-4, 1.1904e-4 | 2.8436e-7, 2.5729e-8, 0 |
| +3,500 m lake | 2 | 5.6135e-7, 2.5729e-8, 1.1904e-4 | 3.1386e-7, 2.5729e-8, 0 |
| 200 m relief valley | 1 | 0, 3.8925e-8, 4.7333e-5 | 0, 3.8925e-8, 0 |
| 200 m relief valley | 2 | 6.1035e-6, 3.8925e-8, 4.7333e-5 | 0, 3.8925e-8, 0 |

For the shifted moving-water CPU/GPU comparison, RED maximum errors in
(h, hu, hv) were (2.1061e-5, 2.0904e-5, 1.8086e-5) for order 1 and
(1.5403e-6, 1.1233e-6, 7.4680e-7) for order 2; depth relative L1 errors
were 5.5416e-6 and 2.4818e-7. GREEN maxima were (2.4984e-7, 1.4762e-7,
1.1892e-7) and (3.4482e-7, 2.1173e-7, 2.2564e-7), with depth relative L1
errors 7.2067e-8 and 9.9248e-8, respectively. These satisfy the existing
comparison tolerances before and after the change. The CPU datum test passed
before the change with maximum (h, hu, hv) differences of (6.7057e-14,
5.1292e-14, 0) and (2.3426e-13, 3.8947e-13, 0) for orders 1 and 2.

Gate re-run after the datum change: full protocol, both orders, CPU and GPU
(SwiftShader), [run 45534222569](https://github.com/maggioniduffy/flowsim/actions/runs/45534222569),
commit `5b8cdf9`. All 20 acceptance results pass. Only four GPU metrics moved
from the phase 2 report: lake surface error, both orders, 2.98e-8 → 2.57e-8 m
(readback now returns the exact input bed); Thacker order 2 depth L1
0.0011146 → 0.0011127 and velocity L1 0.0021699 → 0.0021687 (its minimum
cell bed is not zero, so the datum is nonzero). `public/verification-report.json`
is not replaced.

## Slice 2 — GeoTIFF DEM reader

`readDem` in `src/terrain/dem.ts` reads one band of a GeoTIFF into a north-up,
row-major (row 0 = north) Float64 elevation grid. It returns nodata cells as
`NaN` with their count (Float32 rasters also match the Float32-rounded
GDAL_NODATA value), the CRS EPSG code and kind (geographic, projected or
unknown), a pixel-corner geotransform (PixelIsPoint tie points shifted by half
a pixel), and the caller's source metadata unchanged. It accepts an optional
pixel window and a `maxCells` guard (default 3600 × 3600, one GLO-30 tile; a
memory guard, not a physical constant). It rejects multi-band rasters, rotated
or sheared transforms, missing georeferencing and invalid windows. It does not
convert to the solver grid: that is slice 3.

Library: `geotiff` (geotiff.js) 3.0.5, pinned. Licence MIT, from the LICENSE
file on the repository's `master` branch
(https://github.com/geotiffjs/geotiff.js/blob/master/LICENSE): "The MIT
License (MIT)", "Copyright (c) 2015 EOX IT Services GmbH". Its runtime
dependencies, with licences as declared in npm registry metadata and the
lockfile (their LICENSE files were not read; **sin verificar** beyond that):
lerc 3.0.0 (Apache-2.0), pako 2.2.0 (MIT AND Zlib), zstddec 0.2.0 (MIT AND
BSD-3-Clause), quick-lru 6.1.2 (MIT), xml-utils 1.10.2 (CC0-1.0), web-worker
1.5.0 (Apache-2.0), parse-headers 2.0.6 (MIT), @petamoriken/float16 3.9.3
(MIT). The app does not import `src/terrain` yet, so the bundle is unchanged.

Copernicus DEM GLO-30, checked 2026-11-25:

- Required attribution, verbatim from the CDSE COP-DEM collection page
  (https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM):
  "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided
  under COPERNICUS by the European Union and ESA; all rights reserved". For
  modified data the same page gives "produced using Copernicus WorldDEM-30"
  followed by that text. Stored as `COPERNICUS_GLO30`.
- Period: same page, "acquired by the TanDEM-X mission between 2011 and
  2015"; it also notes gap-filled tiles with older sensing dates.
- Product Handbook v6.1, Table 1
  (https://dataspace.copernicus.eu/sites/default/files/media/files/2026-10/geo1988-copernicusdem-spe-002_producthandbook_i6.1.pdf):
  horizontal WGS84-G1150 (EPSG 4326), vertical EGM2008 (EPSG 3855), 32-bit
  float GeoTIFF (DGED), 1°×1° tiles, NoData −32,767 "(EEA-10 only)".
- Licence: "Licence for the use of the Copernicus WorldDEM-30" (free and
  open), https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf.
  Read by the research agent only: **sin verificar** until read in full
  before the first real tile is used. Cloud Optimized GeoTIFF delivery is
  stated only for the AWS Open Data mirror, not by the handbook.

Evidence (synthetic fixtures written in memory with geotiff's
`writeArrayBuffer`; caso sintético): `tests/dem.test.ts`, 10 tests, RED before
the module existed and RED for the Float32 nodata case (count 0 instead of 2)
before its fix; GREEN after. Full unit suite 55 tests, lint, typecheck and
build green. The writer emitted Int16 pixels as one byte each, so that test
rewrites the strip in memory. Commit `939a568`.

## Slice 3 — Clip, UTM projection and resampling

`demToGrid` in `src/terrain/clip.ts` turns an EPSG:4326 `Dem` and a GeoJSON
`Polygon`/`MultiPolygon` (lon, lat; holes supported, even-odd rule) into the
solver `Grid` and bed `z`, index `j * nx + i` with `j = 0` south, in the UTM
zone of the polygon's bounding-box centre (overridable). Polygon edges are
densified to at most half a cell before projection. The grid is the projected
bounding box plus one cell, with its origin snapped to multiples of the cell
size; `maxCells` (default 4,000,000) is a memory guard.

- **Projection:** in-repo Krüger series to sixth order, forward and inverse
  (`src/terrain/utm.ts`), after C. F. F. Karney (2011), "Transverse Mercator
  with an accuracy of a few nanometers", J. Geodesy 85:475–485. proj4js
  2.23.0 (MIT, LICENSE.md read on GitHub master) was not used: it adds two
  dependencies for one projection. Constants checked on 2026-11-25 against
  the EPSG registry API: ellipsoid 7030 (a = 6378137 m, 1/f =
  298.257223563) and conversion 16119 "UTM zone 19S" (k0 = 0.9996, false
  easting 500,000 m, false northing 10,000,000 m, central meridian −69°).
  Norway/Svalbard special zones and antimeridian crossings are rejected or
  unsupported.
- **Accuracy evidence:** 16 points from Karney's test set `TMcoords.dat`
  (DOI 10.5281/zenodo.32470, downloaded from the GeographicLib SourceForge
  page, not committed; WGS84, central meridian 0, k0 = 0.9996), |Δλ| ≤ 3.5°,
  latitudes 3.6°–77.4°, plus their sign symmetries (the set covers the first
  quadrant only). Maximum error: forward 3.73e-9 m, inverse 1.42e-14°. The
  test set's licence could not be read (Zenodo returned 403): **sin
  verificar**; only 16 numeric lines are embedded in the test, with citation.
- **Resampling:** cell average of k × k bilinear samples, nodes at DEM pixel
  centres, k = ceil(cellSize / DEM spacing) (spacing approximated with
  111,320 m per degree, used only to choose k). The finite-volume bed is a
  cell average; nearest neighbour makes terraces and spurious bed slopes, and
  single-point bilinear aliases when cells are coarser than the DEM.
- **Outside cells:** walls by elevation, `max(active z) + wallHeight`
  (default 100 m, a numerical choice, not physical), rain factor 0, and an
  `active` mask. The solver is unchanged. Nodata or off-DEM samples in active
  cells throw with their count; inactive cells never sample.
- **Open:** a closed wall ring has no outlet. The outlet (an outflow edge
  segment or a mask-aware boundary) is decided in slice 6.

Evidence (caso sintético, in-memory DEMs): `tests/utm.test.ts` and
`tests/clip.test.ts`, 9 tests, RED (modules missing) before implementation,
GREEN after. A plane DEM is reproduced to 1e-9 m at k = 1 (50 m cells) and
k > 1 (300 m); active cells match an independent point-in-polygon of the
projected polygon; holes and MultiPolygons; a CPU solver run with uniform
rain keeps inactive cells exactly dry and conserves volume to 1e-9 relative.
Full unit suite 64 tests, lint, typecheck and build green. Commits `fcf57e4`
and `a43661e`.

## Slice 4 — Manning map

The solver option `manning` accepts a scalar or a per-cell `Float64Array`
(length nx·ny, finite, ≥ 0, copied on normalization). `manningAt` in
`src/core/scenario.ts` gives each cell's n; CPU friction in both orders and
the GPU aux packing use it (the WGSL already read n per cell).
`NormalizedOptions.manning` is the scalar or the field's maximum.

`src/terrain/manning.ts` builds fields for a `ClippedTerrain`:
`constantManning` and `classManning` (a categorical EPSG:4326 raster sampled
by nearest pixel at active cell centres, since categories must not be
interpolated, and a `{ class: { n, source } }` table). Inactive cells get 0.
A class missing from the table, NaN or off-raster in an active cell throws
with the count. Each value used carries its source and cell count; an empty
source is `verified: false` ("sin verificar" in the UI).

No built-in literature table: no primary source for default n values has
been read. Candidate: Arcement & Schneider (1989), USGS Water-Supply Paper
2339. Until then every n comes from the scenario with its source.

Evidence (caso sintético): `tests/manning.test.ts`, 7 tests, RED (module
missing) then GREEN. A uniform field gives CPU results identical (`toEqual`)
to the scalar after 10 steps, orders 1 and 2; higher n on one half lowers
the discharge there; field validation and copying; class sampling checked
in both axes against an independent lon/lat lookup. New Playwright case
"GPU agrees with CPU for variable Manning fields" (16 × 8 checkerboard of
n = 0.01 / 0.1, orders 1 and 2, SwiftShader, not hardware) within the phase 1
tolerances (1e-4 m max, 1e-4 relative L1); `e2e/solver.spec.ts` 5 passed.
Unit suite 71 tests, lint, typecheck and build green. The phase 2 gate was
not re-run for this change; it runs on CI with the phase-end PR. Commit
`72f926b`.

## Slice 5 — Hyetograph JSON

`src/core/hyetograph.ts`: `parseHyetograph` validates format v0 (draft,
finalized in phase 5) and returns a frozen copy; `hyetographToRain` converts
to the solver's piecewise-constant `Rain` (m/s = mm/h ÷ 3,600,000) and
appends a zero point at `durationS`; `totalDepthMm` gives the depth for
display.

```json
{ "version": 0, "source": "caso sintético", "period": "example",
  "returnPeriodYears": null, "durationS": 3600, "verified": false,
  "series": [{ "t_s": 0, "intensity_mm_h": 20 },
             { "t_s": 600, "intensity_mm_h": 60 }] }
```

`source` is required; `verified` defaults to false, so the UI shows "sin
verificar" unless the author asserts a checked source. `t_s` starts at 0,
increases strictly and stays below `durationS`; intensities are finite and
≥ 0; unknown keys are rejected. Errors are `RangeError`s that start with the
JSON path.

Evidence (caso sintético): `tests/hyetograph.test.ts`, 25 tests, RED (module
missing) then GREEN: exact unit conversion, the appended zero, `valueAt` at
block edges, total depth, one test per validation rule, and a CPU run on a
clipped flat square whose volume equals depth × active area to 1e-9 relative
at `durationS` and stays constant afterwards. Unit suite 96 tests, lint,
typecheck and build green. Commit `b21eadb`.

## Slice 6 — Scenario JSON v0, builder and outlet

`src/scenario/schema.ts`: `parseScenario` validates the draft scenario
format v0 (finalized in phase 5): name; terrain (DEM uri, optional pixel
window, DEM source with name, attribution, period, url, vertical datum and
verified flag; GeoJSON catchment, its source and optional `terrain.catchmentPeriod`
string; cell size; optional UTM
zone, wall height and outlet point); Manning (constant, or a class raster
uri with a `{ class: { n, source } }` table; optional `manning.period`
string for either kind); omitted periods default to empty strings; storm (hyetograph v0); solver
(order, CFL, dry threshold); output times. Unknown keys are rejected at
every level; errors start with the JSON path; the result is deep-frozen.

`src/scenario/build.ts`: `buildScenario(json, load)` loads inputs through
an injected loader (no I/O in `src/`), runs `readDem` → `demToGrid` →
`openOutlet` → Manning map → `hyetographToRain`, sets outflow on the
outlet's edge and walls elsewhere, validates with `normalizeOptions`, and
returns provenance for terrain, catchment, every Manning value and the
storm, plus the fixed notice "sin verificar para sitios reales".

Outlet (`src/terrain/outlet.ts`, decision deferred from slice 3): the
solver is unchanged. `openOutlet` takes the cell containing the given
outlet point (it must be an active cell on the catchment boundary), or,
when none is given, the lowest active cell on the boundary (lowest index on
ties). A breadth-first search through wall (inactive) cells only finds the
shortest route to a grid edge, so the channel never crosses other parts of
the catchment (PR #13 review). The route's wall cells become a level
channel at the outlet cell's bed (a numerical choice, not a surveyed
channel); channel cells keep rain factor 0 and take the outlet cell's
Manning n. The edge becomes outflow; the other cells on that edge are
dry walls, so only the channel drains.

Review fixes (commit `f503351`): the outlet route above; the CPU runner
clips steps at rain changes; the grid-size guard runs before edge
densification; blank `--until` operands are rejected.

Evidence (caso sintético): `tests/outlet.test.ts` and
`tests/scenario-json.test.ts`, RED (modules missing) then GREEN: explicit
and automatic outlets, channel cells computed independently, outlet outside
the catchment rejected, a CPU run on a south-sloping square that drains
through the outlet while every non-channel wall cell stays exactly dry;
one test per required and invalid optional field; builds from in-memory
GeoTIFFs (constant and class Manning) with the expected boundaries, Manning
on the channel, provenance and notice; mass conserved with the outlet
closed. Unit suite 164 tests, lint and typecheck green. Commits `3d3b89a`
and `ae72214`.

## Slice 7 — GLO-30 end to end on CPU and GPU

`npm run scenario` (`scenarios/cli.mjs`, `scenarios/run.ts`) builds a
scenario JSON, runs the CPU reference with adaptive steps, replays the same
steps on the GPU, and writes a report JSON and a Markdown summary. They
contain every input's source, period and verified flag, the site notice,
the grid, the outlet, snapshots per backend, CPU/GPU comparisons and checks.
For a Copernicus DEM, the summary also carries the licence notices. They are
quoted verbatim from Article 6(b) and 6(c) of the "Licence for the use of the
Copernicus WorldDEM-30", which was read in full on 2026-11-25. The licence is
free and open: reproduction, distribution, communication to the public and
adaptation are allowed, with those notices and no implied endorsement.
`COPERNICUS_GLO30` and the two notices live in `src/terrain/dem.ts`; the
licence is no longer **sin verificar**.

Example `scenarios/neuquen-glo30-test.json`: tile
`Copernicus_DSM_COG_10_S39_00_W069_00_DEM.tif` from the AWS Open Data mirror
(Copernicus DEM 2021 release per the AWS registry entry; sha256
`3e0b173a…62a6`). The catchment is a test rectangle, lon −68.14 to −68.12,
lat −38.92 to −38.90 ("polígono de prueba, no es una cuenca delineada").
Cells are 30 m. Manning n = 0.035 has no source (sin verificar). The storm
is 30 mm/h for 30 min ("caso sintético"), order 2, run to 3,600 s. The tile
is downloaded only on the runner (`.github/workflows/scenario-glo30.yml`) and
is never committed.

Evidence: [run 45663130970](https://github.com/maggioniduffy/flowsim/actions/runs/45663130970),
commit `6504c08`; GPU through SwiftShader, not hardware. Grid 62 × 77 in
EPSG:32719 with 4,290 active cells. The automatic outlet is on the bottom
edge with a 2-cell channel. CPU took 729 steps (10.4 s); the GPU replayed
them (16.7 s). All states are finite and nonnegative. Volume never exceeds
the rain input: 55,559 of 57,915 m³ at 1,800 s and 53,357 m³ at 3,600 s, so
4,558 m³ left through the outlet. Maximum depth is 1.19 m. These are site
results, **sin verificar para sitios reales**.

CPU/GPU agreement with replayed steps (max |Δh| m, relative L1 of h):
600 s 1.5e-5, 8.3e-5; 1,200 s 2.7e-5, 5.5e-5; 1,800 s 4.4e-5, 4.3e-5;
3,600 s 2.2e-3, 2.8e-4. During the storm the differences stay within the
phase 1 tolerances (1e-4 m, 1e-4). After 30 minutes of drainage they reach
2.2e-3 m and 2.8e-4, so `gpuAgreement` is false. The phase 1 tolerance was
set for short runs of the phase 2 cases, not for long real-terrain runs. The
growth is an open finding for phases 4–5 (likely Float32 differences at
wet/dry fronts during recession; **sin verificar**, not diagnosed). The CLI
reports it as a warning and does not fail on it.

`tests/scenario-cli.test.ts` (3 tests, RED then GREEN) runs the CLI on a tiny
synthetic GeoTIFF on CPU. A local synthetic GPU run (SwiftShader) agreed to
5.9e-12 m. Unit suite 167 tests, lint, typecheck and build green; the CI run
on the same push passed.

"Displayed with source and period" is met by the run report and the Actions
job summary. In-app display belongs to the phase 4 viewer.

## Exit criteria check (2026-11-25)

- A scenario built from a GLO-30 tile runs end to end on CPU and GPU: met
  (slice 7 run above; GPU is SwiftShader).
- Every input displayed with source and period; site results carry "sin
  verificar para sitios reales": met in the scenario report and summary.

Open items carried forward: CPU/GPU drift in long real-terrain runs; the
outlet-derived catchment (only polygons today); default Manning values from
a primary source (Arcement & Schneider 1989 is the candidate); and the
in-app provenance display (phase 4).
