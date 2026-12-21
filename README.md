# flowsim

Simulador 2D de crecidas (aguas someras) que corre en el navegador con
WebGPU, con un solver de referencia en CPU para verificación.

*An original 2D shallow-water flood solver that runs in the browser on
WebGPU, with a CPU TypeScript reference solver for checking.*

> **Estado / Status:** fase 2, verificación del solver de primer y segundo
> orden en CPU y WebGPU con soluciones analíticas. Ver [plan.md](plan.md).
>
> **Aviso:** los casos de verificación son sintéticos. La validación para
> sitios reales queda pendiente. *(Verification uses synthetic cases.
> Real-site validation is pending.)*

## Scope

- Clear-water flash floods first (debris / non-Newtonian rheology later).
- Finite-volume shallow-water equations on a regular grid, HLLC flux,
  hydrostatic reconstruction, wet/dry, Manning friction, rain-on-grid.
- Verification against analytic reference cases before any real terrain.
- Will later be embedded in the debris-catchments panel of
  [clima-ideas](https://github.com/maggioniduffy/clima-ideas).

## Development

Requires Node.js 22+.

```bash
npm ci
npm run dev        # http://localhost:5173
npm run lint
npm run typecheck
npm test           # unit tests (vitest)
npx playwright install chromium  # once; on Linux CI use --with-deps chromium
npm run e2e -- --trace off  # browser tests (Playwright, Chromium)
npm run build      # static build in dist/
```

The root URL opens the 2D flood viewer. Playwright
also runs the hydraulic solver on synthetic grids and compares the GPU
readback with the CPU reference.

## Use as a library

Install the published package:

```bash
npm install @maggioniduffy/flowsim
```

To try unreleased changes, build a tarball from a checkout
(`npm ci && npm run build:lib && npm pack`) and install it with
`npm install file:../flowsim/maggioniduffy-flowsim-<version>.tgz`.

Validate scenarios with `validateScenario` to receive the first error's path
and message, or `parseScenario` to throw on invalid input. The JSON Schema
files describe structure for documentation and editor support. Package
validation also checks that times increase, point IDs are unique, and inflow
segments start before they end.

Pass a loader that returns an `ArrayBuffer` for each input URI and metadata
identifying the solver build and verification report used for the run.

```ts
import { parseScenario, buildScenario, simulate, exportResult } from "@maggioniduffy/flowsim";
import type { Loader, ResultExportMetadata } from "@maggioniduffy/flowsim";

async function runScenario(
  input: unknown, load: Loader, snapshotIntervalS: number, metadata: ResultExportMetadata,
) {
  const scenario = parseScenario(input);
  const built = await buildScenario(scenario, load);
  const result = await simulate(built, { backend: "cpu", snapshotIntervalS });
  return exportResult(built, result, metadata); // JSON metadata and binary side files
}
```

See the [scenario v0 schema](schemas/scenario.v0.schema.json),
[scenario v1 schema](schemas/scenario.v1.schema.json), and
[result v1 schema](schemas/result.v1.schema.json).

## Catchment outlets

By default, `buildScenario` selects the lowest active cell with a route to
the grid exterior. Enclosed holes are excluded. Equal elevations favour
the lowest row-major index (south to north, west to east within each row).
Only one connected component drains through the outlet. The result reports
the number of other four-connected components as `outlet.undrainedComponents`.

Scenario v1 accepts either or both of these fields inside `terrain`:

```json
{
  "outlet": { "lon": -68.1, "lat": -39.011, "snap": { "maxDistance": 500 } },
  "outletCondition": { "kind": "normalDepth", "slope": 0.001 }
}
```

An explicit point selects its active boundary cell. An outside point raises
`RangeError("Outlet must lie inside the catchment")` with code
`OUTLET_OUTSIDE_CATCHMENT`. Optional `snap.maxDistance` (finite, positive
metres) allows an outside point to move to the nearest routable active cell
centre within that inclusive UTM distance. Equal distances favour the lowest
index. A failed snap reports the limit with the same code. Snapping never
moves an active point, even if it is interior or has no isolated route.

The shortest four-neighbour drain runs through inactive cells. Only the
first drain cell may touch the active outlet, and no drain cell may touch
any other active cell. Ties favour left, right, bottom, then top. If no
isolated route exists for an explicit outlet, the wall stays intact and the
build fails. An outlet already on the grid edge needs no drain cells.
The terminal cell alone opens on that edge. Setting `boundaries` on the
same edge raises `OUTLET_EDGE_CONFLICT`, even for a disjoint segment.

- `normalDepth` (default) uses the local positive Manning n and slope S
  at the open edge. A finite positive scenario slope in m/m overrides
  the DEM estimate. The bed at cumulative drain distance L metres is
  `z_outlet - S * L`. Active bed elevations stay unchanged.
- `criticalDepth` sets a critical-depth edge and uses the DEM slope for
  the drain.
- `zeroGradient` restores a level drain and the legacy `outflow` condition
  at the opening. It records slope 0 from the scenario.

If Manning n is zero at the outlet and `terrain.outletCondition` is omitted,
both v0 and v1 use critical depth and record
`outlet.conditionFallback = "zero-manning"` in the result. The drain keeps
its terrain-derived slope or minimum. Explicitly requesting `normalDepth`
at zero roughness raises a RangeError with code `OUTLET_ZERO_MANNING`.

For the DEM estimate, walk up to `DEM_SLOPE_CELLS = 5` steps upstream,
choosing the lowest unvisited active four-neighbour at or above the current
bed, with the same direction tie order. Divide total rise by path length.
With no step or an estimate below `MIN_OUTLET_SLOPE = 0.0001`, the edge
uses critical depth and the drain uses that minimum. Both constants are
numerical choices, **sin verificar** for real sites.

Result v1 records the used cell centre, edge, drain cell count, effective
condition, slope and `slopeSource` (`scenario`, `dem` or `fallback-critical`)
in `outlet`. A successful snap adds `outlet.snap` with original and used
longitude and latitude and `distance_m`. Older results may omit `outlet`.

## Verification

The runner evaluates the five synthetic cases in the
[verification protocol](plan/02-verification.md) and writes a JSON report
with per-resolution metrics, analytic and numeric profiles, convergence
rates for dam breaks, backend, order, date, and the Git HEAD SHA.

```bash
npm run verify -- --ci                                      # Fast CPU regression check
npm run verify -- --mode full                                # Full CPU comparisons
npm run verify -- --mode full --backend both                 # Full CPU and WebGPU gate
npm run verify -- --backend gpu --order 2 --case ritter       # Fast WebGPU Ritter run
```

WebGPU runs use Playwright Chromium. Install it with
`npx playwright install chromium`, or pass `--chromium PATH` for an
existing installation. Use `--software-gpu` to run through SwiftShader.
Both solver orders run by default. Use `--out PATH` to select the report
destination. The full run with both backends, both orders, and every case
writes `public/verification-report.json` for the app. Other runs default
to `verification/report-fast.json` or `verification/report-full.json`.

To merge reports produced separately, pass `--merge PATH` once per report.
No cases run: the reports are combined (same mode and commit required), the
usual PASS/FAIL lines and gate line are printed, and the exit code is 1 when
the merged report does not pass. `--merge` cannot be combined with `--mode`,
`--backend`, `--order`, `--case`, `--ci`, `--software-gpu`, or `--chromium`.
The default destination follows the same rule as above.

The full suite is too heavy for a small laptop, so the manually dispatched
[Verify full](.github/workflows/verify-full.yml) workflow (Actions tab, input
`mode` full or fast) runs CPU and GPU, orders 1 and 2, as four parallel jobs.
A final job merges their reports into the `verification-report` artifact,
which has the `public/verification-report.json` format. GPU results in CI
come from SwiftShader (software WebGPU), not a hardware GPU. Commit the
downloaded artifact to publish it in the app.

The runner writes the report before returning a failing exit code for
scientific comparisons that miss their limits. The fast CPU regression
check uses the frozen limits for lake, rain, and the finest fast dam-break
grids. At Thacker's fast resolution, CI requires both relative errors to
beat the zero-depth and zero-velocity predictors. The JSON preserves the
scientific comparison to the fixed 5% limits. Full gate acceptance
requires all five cases to meet the frozen tolerances for both solvers and
both orders at the designated full resolutions.

Both CPU orders also run the UK Environment Agency's openly licensed
Test 3. See the setup, data attribution, and qualitative comparison in
[Environment Agency Test 3](verification/ea-test3.md).

## Solver orders

The CPU solver takes a regular grid (spacing in metres), a state, and
optional forcing and boundary conditions. Both backends default to first
order. Pass `{ order: 2 }` to select MUSCL reconstruction and SSP-RK2 time
integration. This example advances a synthetic dam break by one second
using adaptive time steps.

```ts
import { createState, totalVolume } from "./src/core/grid";
import { ReferenceSolver } from "./src/cpu/reference-solver";

const grid = { nx: 40, ny: 8, dx: 1, dy: 1 };
const state = createState(grid);
for (let i = 0; i < state.h.length; i++) {
  state.h[i] = i % grid.nx < 20 ? 1 : 0;
}
const solver = new ReferenceSolver(grid, state, { order: 2 });
solver.advance(1);
const volume = totalVolume(solver.state(), grid); // cubic metres
```

For WebGPU, pass the same initial fields to
`await GpuSolver.create(device, grid, state, options)` from
`src/gpu/solver.ts`. Await `advance(seconds)` and `readState()`, and call
`destroy()` when finished. Boundary discharge is in m³/s, rain intensity
in m/s, and forcing timestamps in seconds since the start of the run.

## Viewer

When WebGPU is available, saved depth frames stay on the GPU and a transparent WebGPU canvas draws them over the map. Other quantities and CPU runs use the bitmap renderer; the viewer also falls back to it if the GPU device is lost or the overlay shader fails validation. Catchment, outlet, points and cross-section are drawn above the GPU overlay on a 2D canvas. CPU frame copies remain available for charts and sections, and GPU depth frames count toward the frame memory budget.

`npm run dev` and open `/viewer` (Spanish by default, `?lang=en` for
English). "Ejecutar demo" builds a synthetic valley in the browser (caso
sintético: generated terrain placed near Neuquén, Manning n sin verificar)
and runs it on WebGPU, or on the CPU reference solver when WebGPU is not
available. "Cargar escenario" takes a scenario JSON (format v0 or v1, see
`schemas/` and `src/scenario/schema.ts`) together with the rasters it names; files are
matched by file name.

After a run the map shows depth, velocity and the maximum envelopes (max
depth, max velocity, max h·|u|). The timeline replays frames saved every
60 s. The point tool plots depth, velocity and unit discharge at up to
three points; the section tool draws bed, water surface and maximum water
surface along a line. To mark the map centre with the keyboard, select
Point or Section, focus the map, and press Enter or Space. Use the arrow
keys to pan and + or − to zoom. Hover or tap a viewer, channel or
verification chart to read the nearest saved sample. With the chart focused,
use Left, Right, Home and End to move the readout and Escape to clear it.
The timeline cursor continues to mark the playback time.
Every panel shows the inputs' sources and periods,
and the notice "Modelo verificado con casos de referencia; sin verificar
para sitios reales" is always visible.

Time of maximum depth is shown only for cells whose maximum depth is at least 1 cm.

The background is a hillshade of the scenario DEM. The viewer softens the
relief beneath results and draws a thin line along the wet/dry boundary in
both depth renderers. The legend moves below the map at widths of 800 CSS
pixels or less, and the map keeps at least 280 CSS pixels on narrow or
short screens. A CARTO basemap is
added only when the build variable `VITE_CARTO_KEY` holds a CARTO
basemaps key, as in the host app; its attribution is then always shown.

Programmatic use: `simulate(built, { backend, snapshotIntervalS })` in
`src/results/simulate.ts` returns the frames and the envelope, and
`pointSeries` / `crossSection` in `src/results/sample.ts` sample them.

To load GLO-30 in the browser, deploy the [DEM proxy](worker/dem-proxy/README.md), set `VITE_DEM_PROXY_URL` to its base URL when starting or building the viewer, and select `scenarios/neuquen-glo30-browser.json` in the viewer. The proxy deployment is manual.
On Vercel no separate proxy is needed; see [Deploy](#deploy-proposal).

## Steady 1D channel profiles

Compute water-surface and energy profiles for user-entered prismatic or
surveyed open channels. The solver balances energy with the standard-step
method and uses specific force to locate a stationary hydraulic jump in
mixed flow. The numerical checks use synthetic reference cases, and
results for real sites remain *sin verificar*. See the
[Spanish user guide](docs/perfiles-1d.md) and the
[phase 6 verification criteria](plan/06-channel-profiles.md#exit-criteria-frozen-before-running).

## Event hydrology

Use `/hydrology` to build rainfall–runoff events with user-entered data,
compare scenarios, and export hydrographs and summaries. The design
tools cover IDF storms, time of concentration, rational peak checks and
morphometry. Real-site results remain *unverified*. Follow the worked
synthetic example in the [Spanish guide](docs/hidrologia-evento.md) or the
[English guide](docs/event-hydrology.md), or load the
[example case](docs/examples/event-hydrology.json).

## Deploy (proposal)

Static assets on Cloudflare Workers, as in clima-ideas:
`wrangler.jsonc` serves `dist/` with no Worker script. Deploy is manual
(`npx wrangler deploy`) after building and agreeing on an account and project
name. The name in the configuration is a proposal; deployment is not automatic.

On Vercel, the Vite preset builds with `npm run build` and serves `dist/`.
`vercel.json` rewrites every path that is not a static file to `index.html`,
so `/viewer`, `/verification`, `/channel` and `/hydrology` load directly and on reload.
An earlier rule forwards `/dem/<tile>/<tile>.tif` to the public Copernicus GLO-30
bucket, for GLO-30 tile names only. The Vercel build uses `/dem` as
`VITE_DEM_PROXY_URL` unless the project sets another address, so elevation works
in `/viewer` and `/hydrology`. This traffic counts towards the Vercel plan.

## Link preview image

`public/og.jpg` is the image social networks show for a link to the site. The
relief is Copernicus GLO-30 terrain between 69.35° W and 69.19° W and between
32.75° S and 32.66° S. The water is the maximum depth from a CPU solver run of
5400 s on a 50 m grid, with Manning 0.035 and a **synthetic storm** of 80 mm/h
for one hour. It does not show an observed event and is not verified for that
place. For the drawing only, small isolated ponds were removed, the depth was
smoothed and capped at 6 m, and heights were exaggerated 1.25 times.

Terrain: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus
Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union
and ESA; all rights reserved.

## Licence

[Apache-2.0](LICENSE).
