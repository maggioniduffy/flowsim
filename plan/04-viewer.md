# Phase 4 — Viewer

State: **completa** (2026-11-25; CI run 45682144408 green)

## Tasks

1. Animated depth and velocity on a map (basemap choice and its tile
   licence checked at the start of the phase). Depth rendered directly from
   the GPU buffer where possible.
2. Maximum-depth (and maximum velocity, max `h·|u|`) envelope.
3. Time series at user-placed points (depth, velocity, discharge).
4. Cross-sections along a user-drawn line (bed, water surface at time t and
   envelope).
5. Fixed, non-dismissable notice:
   **"Modelo verificado con casos de referencia; sin verificar para sitios
   reales"** (English: "Model verified against reference cases; unverified
   for real sites") — stays until an observed event with mapped flood
   extent exists.
6. Every panel shows data source and period (DEM, storm, Manning).
7. UI Spanish first, English available.

## Exit criteria

- Playwright e2e covering playback, point series, cross-section, notice
  present, language toggle.

## Decisions (2026-11-25)

- Map stack: deck.gl 9 (`@deck.gl/core`, `layers`, `geo-layers`, same
  major as the host). Fields are read back from the solver and drawn as a
  `BitmapLayer` placed by its four projected corners. Task 1's "depth
  rendered directly from the GPU buffer" is not done: deck.gl draws with
  WebGL2 and cannot bind a WebGPU buffer; grids are small, so readback is
  cheap.
- Basemap: hillshade computed from the scenario DEM by default. CARTO
  raster only when `VITE_CARTO_KEY` is set (host rule, attribution
  "© OpenStreetMap contributors © CARTO" always visible); CARTO terms beyond
  the host's T4 summary stay **sin verificar**.
- Scenario: a bundled synthetic demo (default, used by e2e; "caso
  sintético") plus a file picker for a scenario JSON and its rasters.
  Fetching GLO-30 in the browser is not part of phase 4.

## Specs

- S1–S7: tasks 1–7 above, verbatim.
- S8: exit criterion above, verbatim.

## Slices

| # | Slice | Specs | Route | Status | Commit |
|---|-------|-------|-------|--------|--------|
| 1 | Results core: simulate, envelope, point/section sampling, geo | S1–S4 | Codex | done | see log L3 |
| 2 | GPU envelope kernel (`enableEnvelope`/`readEnvelope`) | S2 | Codex + verifier | done | see log L4 |
| 3 | Synthetic demo scenario and file loaders | S6 | Codex | done | see log L5 |
| 4 | Viewer page: map, hillshade, notice, provenance, i18n | S1, S5–S7 | Codex + verifier (deps) | done (review fixes in 5) | see log L6 |
| 5 | Playback timeline and envelope views | S1, S2, S8 | Codex | done | see log L7 |
| 6 | Point series and cross-section tools | S3, S4, S8 | Codex | done | see log L9 |
| 7 | Design review, polish, docs, exit criteria | S5–S8 | Opus + Codex | done | see log L10–L11 |

## Log

- L1 (2026-11-25, user): "start phase 4". Opus orchestrates; Codex Terra
  implements; DeepSeek (opencode) explores.
- L2 (2026-11-25, user decisions): deck.gl like the host; DEM hillshade +
  optional CARTO; synthetic demo + file picker.
- L3 (2026-11-25): slice 1 done. `src/results/{geo,simulate,sample}.ts`:
  grid corners and cell lookup through `fromUtm`/`toUtm`; `simulate` runs
  the CPU or GPU solver on a copy of the built state, saves Float32 frames
  at a fixed interval plus the end time, and updates the envelope (max h,
  max speed, max h·|u|, time of max h) after every step in Float64; a frame
  memory budget (default 256 MiB) grows the interval to the smallest
  multiple that fits. `pointSeries` and `crossSection` (nearest-cell
  sampling every min(dx, dy)/2) read frames and envelope; inactive cells
  return null / NaN. Evidence (caso sintético): `tests/results-*.test.ts`,
  RED (modules missing) then GREEN; envelope equals a brute-force per-step
  max; unit suite 177 tests, lint and typecheck green. GPU path untested
  until slice 2.
- L4 (2026-11-25): slice 2 done. Instead of exposing the raw state
  buffer, `GpuSolver` gains `enableEnvelope()` / `readEnvelope()`:
  `src/gpu/envelope.wgsl` runs in the same submission as each step (order
  1 and 2, `step` and `advance`), with the CPU envelope rule; time is f32
  (~1e-7 relative). `simulate` on GPU reads state only at frame times and
  the envelope once at the end. Evidence: e2e "GPU envelope agrees with the
  CPU solver" (8 × 6 rain case, identical steps; asserts max h and max
  h·|u| within 1e-4; speed only checked finite); results from CI. Unit
  suite 177, lint, typecheck green. Risk item 3 (shared solver class,
  additive API): independent read-only review by DeepSeek.
  CI run 45676912362 (SwiftShader): max |Δ| max h 1.4e-8 m, max h·|u|
  4.7e-11 m²/s, max speed 4.6e-9 m/s, time of max 0.
- L5 (2026-11-25): slice 3 done. `src/demo/demo-scenario.ts` generates a
  60 × 60 EPSG:4326 GeoTIFF in code (synthetic V valley draining south,
  placed at real coordinates near Neuquén; every label says "caso
  sintético"), the frozen demo scenario (30 mm/h for 600 s, Manning 0.035
  "sin verificar", outputs every 60 s to 1,800 s) and `buildDemo()`.
  `src/results/load.ts`: `fileLoader` (uri basename → chosen file; missing
  and ambiguous errors) and `loadScenarioFiles` (exactly one JSON).
  Finding: `buildScenario` leaves the catchment and Manning `period` empty;
  the demo fills "caso sintético", and the viewer must show "período sin
  indicar" for empty periods. Evidence: `tests/demo-scenario.test.ts`,
  `tests/results-load.test.ts`, RED then GREEN; the demo drains after the
  storm on CPU. Unit suite 182 tests.
- L6 (2026-11-25): slice 4 done. Dependencies `@deck.gl/core`, `layers`,
  `geo-layers` pinned to 9.4.1 (host's resolved version; MIT; all
  transitive licences permissive). `npm audit`: new high advisory in
  `image-size` (ICNS parser DoS, GHSA-w3rx-r6r6-pgpr) via geo-layers; only
  reached when CARTO tiles are decoded; no fix without a deck.gl downgrade;
  accepted and noted. The pre-existing critical `tinypool` advisory is a
  vitest dev dependency. Route `/viewer` (lazy chunk 1,077 kB, 305 kB
  gzip), persistent `Deck` (vanilla), CARTO only with `VITE_CARTO_KEY`,
  hillshade (Horn 1981, azimuth 315°, altitude 45°), depth of the last
  frame with the host `--rain-*` ramp, catchment outline, outlet marker,
  legend with sources, periods and time, fixed notice, provenance panel,
  demo button and file picker, GPU or CPU backend with progress and
  cancel. Host tokens added (`--casing`, `--well`, glass, ramps).
  Evidence: `tests/viewer-{hillshade,colormap}.test.ts` RED then GREEN;
  `e2e/viewer.spec.ts` (notice, demo run, provenance, language, CPU
  fallback, 390 px dark). Unit suite 186. Review findings carried into
  slice 5: hillshade mapped onto the relief ramp inverted (lit slopes
  dark); catchment and outlet drawn in the reserved accent; dry threshold
  not taken from `normalizeOptions`; `viewer.ts` too dense to extend.
- L7 (2026-11-25): slice 5 done. Slice 4 review fixes: hillshade maps lit
  slopes to the lightest relief stop (stops ordered by relative
  luminance, both themes); catchment outline in `--text`, outlet in
  `--water` with `--casing`; dry threshold from `normalizeOptions`;
  viewer split into `map`, `timeline`, `quantities`, `theme-colours`
  modules with a cached hillshade. Playback: quantity control (depth,
  velocity, max depth, max velocity, max h·|u|; scale = envelope max over
  active cells), host-style timeline (back, play/pause, next, range,
  mm:ss timestamp), `data-quantity` / `data-frame-time` hooks, legend shows
  the envelope span for max views. Evidence: `tests/viewer-playback.test.ts`
  RED then GREEN; e2e extended (step back, range to 0, play advances,
  envelope view, keyboard ArrowLeft). Unit suite 193. CI slice 4 run
  45678547142 green (viewer e2e on SwiftShader).
- L8 (2026-11-25): independent review of slice 2 (DeepSeek, read-only):
  no defects in behaviour without the envelope, buffer index (order 1 and
  2), WebGPU validation, resource lifetime or serialization; order 2 also
  checked against the CPU (max h |Δ| 1.8e-8, time of max exact over 20
  steps). Notes: `enableEnvelope()` tracks maxima from the time it is
  called (documented in slice 6); time of max is the first f32 exceedance,
  so on near-flat peaks the GPU may report an earlier time than the CPU
  (demo cell with h ≈ 1.25e-4 m: 15 s vs 60 s). Time of max is therefore
  not shown in the viewer.
- L9 (2026-11-25): CI run 45679385670 (slice 5) failed in the viewer e2e:
  the deck.gl canvas covered the timeline (`.viewer-map` was not
  positioned, so the absolute canvas filled the whole card) and at 390 px
  the quantity control (`.segmented`, `width: max-content`) widened the
  panel's implicit grid column to 750 px. Fixed with `position: relative`
  on `.viewer-map` and `grid-template-columns: minmax(0, 1fr)` on the
  panel (the control scrolls inside itself, as on the verification page);
  a local probe measured `scrollWidth` 390 after the fix.
  Slice 6 done: `src/ui/chart.ts` (`lineChart`, shared `svgNode`; NaN
  splits lines; playback cursor in accent with casing), tool control
  (pan, point, section); up to 3 points with depth, velocity and h·|u|
  series, envelope maxima (no time of max, see L8), sources and period;
  cross-section A→B with bed, surface at t and max surface, nearest cell
  sampling, following the scrubber; SVG timeline icons; `enableEnvelope`
  doc comment. Evidence: `tests/chart.test.ts`,
  `tests/viewer-tools.test.ts` RED then GREEN; e2e extended (point series
  chart, outside message, section chart with three series, caption follows
  the range, range keeps focus). Unit suite 197.
- L10 (2026-11-25): visual review (Opus, browser pane, 1024 px and 390 px,
  both themes). Defect found and fixed: every bitmap was mirrored across
  the diagonal because deck.gl `BitmapLayer` expects four corners as
  [[left, bottom], [left, top], [right, top], [right, bottom]] and the
  viewer passed [SW, SE, NE, NW]; the north–south demo channel was drawn
  east–west. `src/ui/viewer/bounds.ts` (`bitmapCorners`) with a unit test.
  CI run 45680389406 failed because the e2e clicked the clipped rounded
  corner of the map card; the "outside" click now uses (20, mid-height)
  and the long viewer tests have explicit timeouts. Polish (Codex):
  full-width range on narrow screens; refit on resize until the user pans
  or zooms; wrapping quantity/tool controls; panel order (scenario, run,
  view, charts, sources); provenance as a definition list with status
  chips; compact legend (sources replaced by a pointer to the panel at
  ≤ 800 px); one time format "mm:ss (N s)"; wet data uses ramp stops 1–4
  so shallow water stays visible; hillshade display stretch to
  [0.25, 0.85] (planar synthetic slopes otherwise render black and white).
- L11 (2026-11-25): CI run 45681565747 failed only at the section step:
  the e2e's two section clicks 40 px apart were read by deck.gl as a
  double tap (zoom), so no click reached the tool. Double-click zoom is
  now off on the viewer map (wheel, pinch, keyboard and drag still zoom),
  and the e2e pauses between the endpoints. Local run of
  `e2e/viewer.spec.ts`: 3 passed. README gains a Viewer section.

## Exit criteria check (2026-11-25)

- "Playwright e2e covering playback, point series, cross-section, notice
  present, language toggle": met by `e2e/viewer.spec.ts` (demo run; step
  back, range to 0, play and pause, keyboard ArrowLeft; envelope view;
  point series chart and outside message; cross-section chart with three
  series following the range; notice present with no control; language
  toggle with `<html lang>`; CPU fallback; 390 px dark without horizontal
  scroll and a usable range).
- Tasks 1–7: 1 met, with "depth rendered directly from the GPU buffer" not
  done by decision (deck.gl draws with WebGL2; see Decisions); 2–7 met.
  Task 6 for the demo: every input shows source and period ("caso
  sintético"). For loaded scenarios, catchment and Manning periods come
  out empty from `buildScenario` and are shown as "período sin indicar".

Open items carried forward: CPU/GPU drift in long real-terrain runs (phase
3); time of max is not shown (f32, see L8); catchment and Manning periods
are missing from the scenario format (phase 5 contract); GLO-30 in-browser
fetch not done by decision; `image-size` advisory via deck.gl geo-layers
(L6); viewer chunk 1.08 MB (305 kB gzip), loaded only on `/viewer`.

## Pendientes (2026-11-25)

State: **completa** (2026-11-27, see L31). The user asked to close every open item above,
including the two left out by decision.

### Specs

- P1: GLO-30 fetched in the browser (tiles for the scenario bbox, only the
  needed window, attribution and period shown).
- P2: depth drawn directly from the GPU buffer (no readback) when the
  backend is GPU.
- P3: time of maximum depth shown in the viewer, with CPU and GPU agreeing
  within a tolerance stated before the CI run.
- P4: viewer chunk reduced; `@deck.gl/geo-layers` (and its `image-size`
  advisory) loaded only when `VITE_CARTO_KEY` is set.
- P5: catchment and Manning periods in the scenario JSON (optional,
  additive); "período sin indicar" only when absent.
- P6: CPU/GPU drift in long real-terrain runs diagnosed and either fixed or
  bounded by a documented tolerance with evidence.

### Slices

| # | Slice | Specs | Route | Status | Commit |
|---|-------|-------|-------|--------|--------|
| 8 | Catchment and Manning periods | P5 | Codex | done | see L13 |
| 9 | Viewer chunk and advisory | P4 | Codex | done | see L15 |
| 10 | Time of max | P3 | Codex | done | see L17, L19 |
| 11 | GLO-30 in the browser | P1 | DeepSeek research, Codex | done; independent review fixed (L31) | see L18–L20, L31 |
| 12 | Depth from the GPU buffer | P2 | DeepSeek spike, Codex, Opus | done; drawing unverified on hardware | see L22, L25–L27, L31 |
| 13 | CPU/GPU drift | P6 | DeepSeek (diagnosis), Codex (CI diagnostic), Opus decides | done: no defect, long-run tolerance documented | see L21, L28–L30 |

### Log

- L12 (2026-11-25, user): "Finaliza los pendientes de la fase 4"; asked to
  include "GLO-30 en el navegador y dibujar desde el buffer GPU, Tiempo del
  máximo, Chunk y advisory deck.gl, Períodos cuenca/Manning, Deriva CPU/GPU
  larga". Agents: Opus orchestrates; Codex Terra implements; DeepSeek
  (opencode) explores. Branch synced with `main` (b54f424); baseline lint,
  typecheck and 203 unit tests green.
- L13 (2026-11-26): slice 8 done. Optional `terrain.catchmentPeriod` and
  `manning.period` (both kinds) in the scenario JSON; absent → "" and the
  viewer keeps "período sin indicar". `buildScenario` passes them to the
  catchment and Manning provenance entries and to the land-cover raster
  source; the demo sets both to "caso sintético" and drops its post-build
  period workaround. Evidence: `tests/scenario-json.test.ts`, 5 tests RED
  then GREEN; `scenarios/neuquen-glo30-test.json` still parses. Unit suite
  207, lint, typecheck green (Codex's sandbox cannot spawn the CLI tests'
  subprocesses; the suite was run outside it).
- L14 (2026-11-26): research (DeepSeek, checked by Opus with curl). The
  bucket `copernicus-dem-30m.s3.amazonaws.com` answers Range requests (206)
  but has no CORS: the preflight returns 403 "CORS is not enabled for this
  bucket" and GET responses carry no `Access-Control-*` headers, so a page
  cannot read the tiles. Tiles are 1° × 1°, named by the lower-left corner
  (`Copernicus_DSM_COG_10_<N|S>yy_00_<E|W>xxx_00_DEM`, bucket readme and
  Product Handbook v6.1 §1.2.8); ocean tiles answer 404. The per-tile EULA
  (Art. 4–6) allows reproduction and distribution with attribution and the
  modified-data notice. `readDem` decodes one whole file with an optional
  pixel window; no mosaicking. User decisions: P1 through a minimal
  Cloudflare Worker proxy kept in the repo (GET/HEAD/Range to that bucket
  only, adds CORS), used when `VITE_DEM_PROXY_URL` is set; deployment is
  the user's. P2 as design A: depth copied GPU→GPU at every saved frame
  (4 B per cell per frame), drawn by a WebGPU overlay canvas above the
  deck canvas; CPU frames stay for charts and the CPU backend.
- L15 (2026-11-26): slice 9 done. `src/ui/viewer/basemap.ts` loads
  `@deck.gl/geo-layers` with a dynamic import only when `VITE_CARTO_KEY`
  is non-empty; the map renders at once and redraws when `TileLayer`
  arrives; a failed import logs once and keeps the hillshade. Build: viewer
  chunk 1,086.92 kB → 990.50 kB (308.74 → 282.46 kB gzip); geo-layers is a
  separate 985 kB chunk fetched only with a CARTO key (most of the viewer
  weight is deck.gl core and luma.gl). `npm audit --omit=dev` (2026-11-26):
  11 advisories (3 moderate, 8 high), all reached only through
  `@deck.gl/geo-layers` — `image-size` 0.7.4 (GHSA-w3rx-r6r6-pgpr) via
  `texture-compressor`, and new since L6 `fflate` 0.7.4
  (GHSA-px8p-9vwx-vf98) via `@loaders.gl/compression`; npm's only fix is a
  geo-layers downgrade to 9.0.6 (semver-major for the host match), not
  taken. None is in the default viewer chunk now. Evidence:
  `tests/viewer-basemap.test.ts` RED then GREEN (3 tests); unit suite 210,
  lint, typecheck green. The CARTO path was not exercised in a browser
  with a key.
- L16 (2026-11-26, before the slice 10 CI run): rule for P3. Time of max
  depth is shown only for cells with max h ≥ 0.01 m (display choice, not a
  physical constant; below it the f32/f64 first-exceedance time on flat
  peaks is not meaningful, L8). Acceptance: on the demo (CPU vs GPU, same
  steps), every active cell with max h ≥ 0.01 m on both backends has
  |Δ time of max| ≤ 60 s (the demo output interval). If CI fails it, the
  fallback is a tolerance-based exceedance rule in both envelopes.
- L17 (2026-11-26): slice 10 done locally. Quantity "Tiempo del calado
  máximo" (minutes; scale = latest time among shown cells), masked to
  active cells with max h ≥ 0.01 m (`TIME_OF_MAX_MIN_DEPTH`, compared in
  f32); time 0 is kept. Point panel adds the time of max (or "—") and the
  1 cm note; legend label in minutes. The envelope rule and
  `envelope.wgsl` are unchanged. New e2e "demo time of maximum depth
  agrees between CPU and GPU" (replayed CPU steps, demo at 60 s outputs,
  asserts count > 0 and max |Δ| ≤ 60 s per L16) and a viewer e2e step;
  both run on CI only (laptop heat). Evidence: vitest RED (time 0 masked)
  then GREEN; unit suite 217, lint, typecheck green.
- L18 (2026-11-26): slice 11 part A done. `worker/dem-proxy/` (separate
  Worker "flowsim-dem-proxy", manual deploy): GET/HEAD only for the exact
  GLO-30 tile path pattern, fixed upstream host, Range passed through,
  CORS from `ALLOWED_ORIGINS`, `Access-Control-Expose-Headers` for
  Content-Range/Length/Accept-Ranges/ETag, OPTIONS 204, other methods 405,
  other paths 404. `src/terrain/glo30.ts`: `glo30Tiles(bbox)` and
  `readGlo30(bbox, baseUrl)` — HEAD per tile, geotiff `fromUrl` windows
  (bbox plus one pixel), mosaic into one `Dem`; 404 tiles filled with 0 m
  (AWS registry) and listed in `Dem.missingTiles`; tiles with different
  widths (high latitudes) rejected; abort and progress. `readDemImage` is
  shared with `readDem`. `buildScenario` takes `options.demProvider` for
  `terrain.dem.uri` starting with "glo30:" (bbox from the catchment
  lon/lat vertices). Evidence: `tests/glo30.test.ts`,
  `tests/dem-proxy.test.ts`, `tests/scenario-glo30-provider.test.ts` RED
  then GREEN (no network); unit suite 217. Not checked against a real tile
  or a deployed proxy. Risk item 2 (proxy is a network boundary):
  independent review pending.
- L19 (2026-11-26): CI run 45899213549 (SwiftShader): "demo time of
  maximum depth agrees between CPU and GPU" passed — 126 cells with max
  h ≥ 0.01 m, max |Δ time of max| 11.9 s (tolerance 60 s, L16); the GPU
  envelope comparison kept max h |Δ| 1.4e-8 m. The only failure was the
  viewer e2e: `getByRole('button', { name: 'Calado máximo' })` also matched
  "Tiempo del calado máximo"; fixed with `exact: true`.
- L20 (2026-11-26): slice 11 part B done. A lone scenario JSON with
  `terrain.dem.uri` "glo30:…" loads through `readGlo30` when
  `VITE_DEM_PROXY_URL` is set (progress "Descargando GLO-30: n/m teselas",
  existing cancel); without it the viewer shows "Para cargar GLO-30
  configurá VITE_DEM_PROXY_URL.". Terrain provenance adds the modified-data
  notice and, when present, the tiles treated as sea (0 m).
  `scenarios/neuquen-glo30-browser.json` ("glo30:auto") for manual use;
  README explains the proxy and the variable. e2e "loads a GLO-30 scenario
  through the proxy" stubs `http://dem-proxy.test` with the synthetic demo
  raster (Range → 206) and other tiles → 404. Evidence:
  `tests/results-load.test.ts` RED then GREEN; unit suite 218, lint,
  typecheck green; e2e on CI.
- L21 (2026-11-26): slice 13 diagnosis (DeepSeek; it ran the GLO-30
  scenario locally against the instructions and was stopped at 98 °C; its
  outputs are kept as evidence, not repeated). Replayed steps, worst cells
  per output time: at 1,200 s and 1,800 s all worst cells are wet on both
  backends (no wet/dry flips), max |Δh| 2.7e-5 / 4.4e-5 m; at 3,600 s the
  worst cell (25, 37; z 350.25 m, h 0.086 m, a shallow pond on a near-flat
  bed) has |Δh| 2.2e-3 m, and the others are also shallow (h 0.004–0.02 m).
  Volume CPU − GPU: 0.005 m³ (1,200 s), 0.025 m³ (1,800 s), 2.1 m³
  (3,600 s). Hypothesis "f32 eta = h + z loses precision at 300–1,000 m"
  rejected: the GPU already uploads z − min(z) (`src/gpu/solver.ts`), and
  shifting the datum changes h by 1.2e-12 m on CPU and 0 on GPU. CPU
  sensitivity: perturbing every wet cell's h at 1,800 s by 1e-7 m changes
  h at 3,600 s by up to 8.2e-5 m; by 1e-5 m, up to 1.07e-3 m. Reading:
  the drainage of near-flat ponds amplifies perturbations by 10²–10³, so
  f32 round-off (z − min(z) spans tens of metres; f32 spacing ~4e-6 m)
  can explain the 3,600 s difference without a kernel defect. Not yet
  shown: per-backend mass balance over the full run (the 2.1 m³ volume gap
  could also be a systematic loss). Next: a reproducible CI diagnostic
  (CPU perturbation ensemble + per-backend mass balance), then decide.
- L22 (2026-11-26): slice 12 done locally (design A). `GpuSolver.copyDepthTo`
  (`src/gpu/depth-copy.wgsl`) copies h of the current state into a
  caller-owned f32 buffer; `simulate({ keepGpuDepth: true })` on GPU keeps
  one such buffer per saved frame (`RunResult.gpuDepth`), counted in the
  frame budget (16 B/cell with the CPU frames) and destroyed on error or
  cancel. `src/ui/viewer/gpu-depth-overlay.ts` + `src/gpu/depth-overlay.wgsl`:
  a WebGPU canvas over the deck canvas (pointer-events none, premultiplied
  alpha, device-pixel ratio), quad from the same four corners as
  `bitmapCorners` projected with deck's viewport, row flip, active mask,
  dry threshold, envelope scale and the four `--rain-*` stops as in
  `colour()`. Used for "depth" when the run kept GPU depth; maxima, CPU runs
  and device loss keep the `BitmapLayer`; `data-depth-renderer` marks the
  path. Charts and sections still read the CPU frames (their readback
  remains). Evidence: `tests/viewer-gpu-overlay.test.ts` RED then GREEN;
  unit suite 220, lint, typecheck green. e2e (GPU frame = CPU frame of the
  same run within 1e-6 m; overlay has visible pixels; no WebGPU validation
  error) runs on CI. Risk items 3 and 6: independent review pending.
- L23 (2026-11-26): slice 13 diagnostic tool. `npm run scenario --
  --backend both --sensitivity` (scenarios/run.ts, cli.mjs) adds: CPU
  ensemble restarted at the end of the storm with h + ε on wet cells
  (ε = 1e-7, 1e-6, 1e-5 m), max |Δh| and relative L1 per output time next
  to the GPU–CPU comparison; total volume of CPU, GPU and every member with
  Δvolume against CPU (absolute and over cumulative rain) and the volume
  the perturbation itself adds; the 5 worst GPU–CPU cells at the last
  time. Outflow is not accounted (doing so needs a hook in
  `src/cpu/second-order.ts`; not taken, to keep the solver untouched), so
  volume differences mix storage and outflow. `scenario-glo30.yml` runs it
  and now also triggers on `fm/fase-4-**`. Evidence:
  `tests/scenario-sensitivity.test.ts` RED then GREEN; scenario tests,
  lint, typecheck green. No real-data run locally (heat).
- L24 (2026-11-27): CI runs 45899608247, 45900196271 and 45900717990
  timed out (5 min × 3) in the viewer e2e: the quantity button is named
  "Calado máximo (m)", so the L19 fix (`exact: true` on "Calado máximo")
  never matched. Selector now uses the full name.
- L25 (2026-11-27): GPU overlay e2e on CI. With lifecycle logging
  (a5bd291, 757eb56) the run shows backend GPU, no construction error, then
  "WebGL: CONTEXT_LOST_WEBGL" and the overlay's device lost with reason
  "destroyed", after which the viewer falls back to the bitmap. No code in
  the repo destroys the device; reading: presenting a WebGPU canvas next to
  deck.gl's WebGL canvas resets the GPU process in headless Chrome with
  SwiftShader. The parity e2e (GPU depth frame = CPU frame of the same run)
  passes. The user's Chrome on Linux exposes no WebGPU adapter by default;
  the user is enabling the flags so the overlay can be checked on hardware.
- L26 (2026-11-27): hardware check in the user's Chrome 157 (Linux,
  NVIDIA Pascal, WebGPU and Vulkan flags on). Found a real defect: the
  overlay shader declared `var<storage, read> active`, and `active` is a
  reserved WGSL keyword, so the module failed to compile ("'active' is a
  reserved keyword") and the pipeline was invalid; renamed to `activeMask`.
  After the fix the device is still lost on this machine
  ("vkAllocateMemory failed with VK_ERROR_OUT_OF_DEVICE_MEMORY"), and a
  minimal 64 × 64 WebGPU canvas that only clears to red loses the device
  the same way, so WebGPU canvas presentation is broken on this
  Chrome/Linux/NVIDIA setup independently of flowsim; GPU compute works
  (the demo ran on GPU) and the viewer falls back to the bitmap.
- L27 (2026-11-27, user decision): keep the GPU overlay as is — always
  tried on GPU runs, bitmap fallback when the device is lost ("no quiero
  descartar del todo la gpu solo porque no funcione en mi maquina"). The
  e2e now accepts either outcome: overlay pixels when it draws, or a
  logged device loss plus the `result` bitmap layer and no WebGPU/WGSL
  validation error. CI run 46032714480 green (18 e2e; SwiftShader takes
  the fallback). Overlay drawing stays **sin verificar en hardware**: no
  machine with working WebGPU canvas presentation was available (likely
  Windows or macOS, where WebGPU is on by default).
- L28 (2026-11-27, P6 step): user chose "Medir salida y decidir". Before
  instrumenting the outflow boundary, `--sensitivity` now also reruns the
  scene with all edges as walls (`boundaries: {}`) on CPU and on GPU
  (replaying the closed CPU time steps) and reports per output volume,
  cumulative rain, residual, residual / rain and GPU − CPU volume
  ("Closed basin (all walls)" table). Reading: GPU residual ≈ 0 → the
  open-run loss comes from the outflow boundary (instrument it next);
  GPU residual ≠ 0 → non-conservation inside the kernels. No solver
  change; the result comes from the `scenario-glo30.yml` run on CI.
- L29 (2026-11-27, CI run 46033642088): closed basin conserves on both
  backends — CPU |residual/rain| ≤ 3e-15, GPU ≤ 8e-8 with changing sign
  (f32 summation), so the kernel interior is not losing water. Open run:
  GPU − CPU volume is −0.025 m³ at storm end (1800 s) and −2.10 m³ at
  3,600 s, i.e. the GPU drains 2.07 m³ more of the 2,202 m³ the CPU
  drains in the recession (+0.094 %). The CPU ensemble shows outflow is
  state-sensitive (ε = 1e-7 adds 0.386 m³, 0.113 m³ remain at 3,600 s).
  Next: an outflow probe restarting both backends from the same CPU state
  at storm end, no rain, open vs closed, 1/10/100 shared steps — separates
  a boundary-flux defect from trajectory sensitivity without solver
  changes.
- L30 (2026-11-27, CI run 46034519503, decision): outflow probe
  restarting both backends from the CPU state at storm end, no rain,
  shared dts. Outflow GPU − CPU relative: −2.6e-6 after 1 step, −1.2e-6
  after 10 steps (f32 noise, and the GPU drains slightly *less*), −4.1e-4
  after 100 steps (trajectories separating). The GPU outflow boundary
  computes the same flux as the CPU for identical states, so there is no
  boundary or kernel defect; the 3,600 s drift is trajectory sensitivity
  of an f32 run, inside the CPU perturbation envelope (GPU rel. L1 h
  2.8e-4 lies between CPU ε = 1e-6 m, 7.7e-5, and ε = 1e-5 m, 6.8e-4).
  No solver change. **Long-run tolerance (real terrain, ≥ 1 h after
  storm end):** GPU agreement is judged against the CPU ε = 1e-5 m
  ensemble of the same scenario (`--sensitivity`): GPU rel. L1 h and max
  |Δh| must not exceed that ensemble's; volume |ΔV| / rain ≤ 1e-4. The
  phase 1 tolerance (1e-4) stays for the verification cases. Evidence for
  neuquen-glo30-test only; other sites **sin verificar** until run.
- L31 (2026-11-27, close): DeepSeek's independent review of the proxy
  and the overlay looped for 33 min without a verdict and was stopped; the
  user asked to redo it with Haiku ("corre con haiku si hay que rehacer").
  Haiku found: proxy forwarded all upstream headers (x-amz-*; S3 sends no
  ACAO to foreign origins, checked with curl) and answered 404 to rejected
  paths, which the reader takes as sea tiles (a wrong VITE_DEM_PROXY_URL
  would give an all-zero DEM); async WGSL/pipeline validation errors did
  not reach the bitmap fallback; the WebGPU canvas hid catchment, outlet,
  points and section. Fixed in 614b6dd (header allow-list, 400 for
  rejected paths; S3 answers 404 for absent tiles, checked with curl) and
  394315f (error scopes → fallback with data-depth-overlay-error; device
  loss leaves it unset; 2D vector canvas above the overlay). A second
  Haiku verification confirmed the fixes and found the vector features
  drawn twice on the GPU path; fixed by skipping those deck layers there,
  clearing a stale overlay error on a new result and scoping the draw
  submission. CI run 46035206547 green (231 unit, 18 e2e). Phase 4
  pendientes P1–P6 closed; open: overlay drawing **sin verificar en
  hardware** (L27), long-run tolerance evidenced only for
  neuquen-glo30-test (L30).

## Report improvements (2026-11-27)

Applied the read-only architecture/quality review (feature document
`odd/tasks/report-improvements.md`; host-app theming and the phase-5
solver-only package were left out by user decision):

- bbc60e6: the verification page validates the full report (results,
  metrics, profiles, referenced sources) and shows the unavailable state
  for a malformed or stale `verification-report.json`.
- fa5199d: scenario/run state moved from `mountViewer` to the DOM-free
  `src/results/run-controller.ts`; viewer alerts show localized messages
  per error code with the technical detail collapsed.
- de51579: e2e waits on observable state instead of fixed sleeps; with
  `FLOWSIM_REQUIRE_WEBGPU=1` (set in CI) GPU tests fail instead of
  skipping; CPU/GPU parity thresholds are named constants in
  `e2e/tolerances.ts` (values unchanged).

Still open: overlay drawing **sin verificar en hardware** (CI uses
SwiftShader), long-run tolerance evidenced only for neuquen-glo30-test.
