# Feature: event basin hydrology (phase 7)

Objective: general-purpose event rainfall-runoff tool in `src/hydro/` with a `/hydrology` page. Delivery: `stacked-to-main` (user, 2026-12-20), one branch per slice, `feat/event-hydrology-NN-*`; forecast ≈ 2,450 authored lines. Runner: vitest (focused files), Playwright one spec at a time; full suite in GitHub Actions.
Scope, decisions and frozen exit criteria: `plan/07-event-hydrology.md` (read "Decisions", "Scope" and "Exit criteria" together with the specs below).

## Specs

- S0 (all) General public tool: no course names, presets, fixtures or wording in the app. No names, file formats, icons or UI layout of commercial or agency tools. Every formula, constant and table is cited to a primary source actually checked; anything else is marked "sin verificar". `ScenarioV0`, `ScenarioV1` and the channel case are unchanged. No new dependencies. The design details in S1 are orchestrator decisions, not user wording.
- S1 (T0) `HydroCaseV0` types, strict parser and canonical serializer in `src/hydro/case.ts`:
  - Top level: `kind: "event-hydrology"`, `version: 0`, `name`, `provenance` (nonempty), `control`, `hyetographs`, `elements`, `scenarios`.
  - `control`: `start` and `end` (ISO 8601 date-times with an explicit offset or `Z`, end after start) and `timeStepMinutes` > 0; the simulated duration is a whole number of time steps.
  - `hyetographs`: `{ id, name, data }`, where `data` is the existing `Hyetograph` validated by `parseHyetograph` from `src/core/hyetograph.ts` (reuse; do not reimplement). Its time zero is `control.start`. May be longer or shorter than the simulation.
  - `elements`: discriminated by `kind`, all with unique nonempty `id` and `name`:
    - `subbasin`: `areaKm2` > 0, `downstream`, `hyetograph` (id), `loss`, `transform`, `baseflow`.
    - `reach`: `downstream`, `routing`.
    - `junction`: `downstream`.
    - `outlet`: no `downstream`; exactly one.
  - `loss`: `{ method: "scs-cn", curveNumber (0 < CN ≤ 100), initialAbstractionRatio (≥ 0, default 0.2) }` or `{ method: "initial-constant", initialLossMm ≥ 0, constantRateMmH ≥ 0 }`.
  - `transform`: `{ method: "scs-uh", timeOfConcentrationMinutes > 0, lagRatio > 0 (default 0.6) }` or `{ method: "clark", timeOfConcentrationMinutes > 0, storageCoefficientMinutes > 0 }`.
  - `baseflow`: `{ method: "none" }` or `{ method: "constant", dischargeM3s ≥ 0 }`.
  - `routing`: `{ method: "lag", lagMinutes ≥ 0 }` or `{ method: "muskingum", k: { value > 0, unit: "minutes" | "hours" }, x (0 ≤ x ≤ 0.5), subreaches (integer ≥ 1) }`. The K unit is required, never assumed. Stability violations are run-time warnings (S4), not parse errors.
  - Network: `downstream` names an existing non-subbasin element other than itself; every element reaches the outlet; cycles, unknown references and orphans (a reach or junction that receives no inflow) are rejected. At least one subbasin.
  - `scenarios` (may be empty): `{ id, name, overrides: [{ element, loss?, transform?, baseflow?, routing?, hyetograph? }] }`. An override replaces the whole block, must fit the element kind, and names each element at most once per scenario with at least one block.
  - Errors: a `RangeError` subclass with a stable `code` and a JSON `path`, following `src/channel/case.ts`, so the UI can translate and place them. Unknown keys are rejected. Defaults are written out by the serializer. Parse → serialize → parse is lossless. The result is an independent copy of the input.
- Shared conventions (S2–S4): N = duration / Δt steps. Interval quantities (rain, losses, excess; mm per interval) have length N. Flows (m³/s) are instantaneous at t = 0, Δt, …, NΔt and have length N + 1. Volumes are m³, integrated with the trapezoidal rule. Volume remaining at the end (transforms) and storage change (routing) use that same sampled convention: the volume the sampled outflow would still release if the run went on. It tends to the physical volume as Δt is refined; it is not R·O or an exact integral inside a step. Functions are pure, take explicit units in their names, and return new arrays.
- S2 (T1) `src/hydro/losses.ts`:
  - Resample a `Hyetograph` to N intervals by exact integration over each interval; depth inside the simulated window is conserved and rain after the window is not counted.
  - SCS-CN applied to cumulative rain: S = 25400/CN − 254 mm, Ia = λS, Pe = (P − Ia)²/(P − Ia + S) for P > Ia, else 0; interval excess is the increment of Pe. CN = 100 gives Pe = P.
  - Initial + constant: rain is uniform inside an interval; the initial loss is filled first, and the constant rate applies only to the part of the interval after it is filled. The result does not depend on Δt when block edges coincide with interval edges.
  - Returns excess and losses per interval; excess + losses = rain, both ≥ 0.
- S3 (T2) `src/hydro/transform.ts`:
  - SCS dimensionless unit hydrograph: ordinates from the NEH-630 ch. 16 table (t/Tp, q/qp), linear between table points; lag = lagRatio·Tc; Tp = Δt/2 + lag. The unit hydrograph for excess blocks of duration Δt is normalized so its discrete volume is exactly 1 unit; the normalization factor is returned.
  - Clark: synthetic time–area curve A/Ac = √2·(t/Tc)^1.5 for t ≤ Tc/2 and 1 − √2·(1 − t/Tc)^1.5 up to Tc. The volume reaching the reservoir in each interval is the exact convolution of a uniform excess block with that curve (use the closed-form integral, so Tc < Δt also works). Linear reservoir solved exactly for constant inflow in each interval: O(k+1) = O(k)·e^(−Δt/R) + I·(1 − e^(−Δt/R)).
  - Each transform returns the direct-runoff flow and the volume still in transit at the end, so excess volume = outflow volume + remaining volume.
  - A warning with a stable code is returned when Δt is too coarse for the SCS unit hydrograph: Δt > 0.25·Tp (NEH-630 ch. 16, appendix 16A; equality does not warn).
  - Base flow: none, or constant added at every time.
- S4 (T3) `src/hydro/routing.ts` and `src/hydro/network.ts`:
  - Lag: outflow(t) = inflow(t − lag), linear between samples; before t = 0 the inflow is its first value.
  - Muskingum with n subreaches, each with K/n and X, starting from steady state O(0) = I(0). Warning with a stable code and the values of 2KX, Δt and 2K(1 − X) per subreach when 2KX ≤ Δt ≤ 2K(1 − X) does not hold, with a relative tolerance of 1e-9 for rounding in unit conversion. The computation still runs; negative flows are not clipped silently.
  - Each routing returns the outflow and the change in stored volume; inflow volume = outflow volume + storage change.
  - Network: takes a parsed `HydroCaseV0` and one outflow series per subbasin id; visits elements in topological order; returns inflow and outflow per element (outlet included), storage change per reach and warnings that name the element. It does not compute losses or transforms and does not apply scenarios (T6).
- S5 (T4) `src/hydro/concentration.ts` and `src/hydro/design-storm.ts`:
  - Time of concentration in minutes by Kirpich, California Culverts Practice, Témez, Giandotti and the NRCS lag equation (Tc = lag/0.6), from metric inputs named with their units: main channel length and slope (Kirpich, Témez), longest watercourse length and basin relief to the outlet (California), longest flow path from divide to outlet (NRCS lag); one length is never replaced by another; basin area, mean elevation above the outlet, mean basin slope, curve number. One function returns every method side by side; a method whose inputs are missing says which ones, and never falls back to a guess. Coefficients come from a source actually read, in the source's units, with the unit conversion visible in code. The range the source states for each method is returned as text data with its citation when it was read; it does not block the result.
  - IDF table: durations (minutes, ascending) × return periods (years) of intensities (mm/h), with `source` and `period`. Interpolation in duration is linear in log(intensity) against log(duration), exact at table points. No extrapolation in duration and no interpolation between return periods: both are errors with a stable code.
  - Alternating block storm: block duration Δt and total duration D (a whole number of blocks). Depths h(kΔt) come from the IDF; increments are sorted in descending order; the largest goes at 0-based position floor((n − 1)/2), the next to its right, then left, and so on. Δt below the shortest table duration is an error (no extrapolation). A table whose h(D) decreases is rejected. Returns a `Hyetograph` (validated by `parseHyetograph`) that carries the IDF source, period and return period, plus the block depths.
  - Rational method: Q = C·i·A/3.6 with i in mm/h, A in km², 0 < C ≤ 1, Q in m³/s.
- S6 (T5) `src/hydro/geometry/` (import) and `src/hydro/morphometry.ts`:
  - Import from bytes plus file name: `.kml`, `.kmz`, `.geojson`/`.json`, `.zip` with a shapefile. Output: features with name, attributes (shown as given, never used as computed values) and polygon or line geometry in WGS84 longitude/latitude, compatible with `CatchmentPolygon` for polygons.
  - ZIP reader without dependencies: central directory, stored and deflate members through the platform `DecompressionStream`. Encrypted, ZIP64 and other compression methods are rejected; the declared and the actual uncompressed size are both limited, so a small file cannot expand without bound.
  - KML: Placemarks with Polygon (holes), LineString and MultiGeometry; elevation values in coordinates are ignored. Shapefile: Polygon and PolyLine (and their Z/M variants, reading x and y only) with `.dbf` attributes; `.prj` required. Accepted CRS: WGS84 geographic and WGS84 UTM zones (converted with `src/terrain/utm.ts`); any other CRS, a missing `.prj` or a non-WGS84 GeoJSON `crs` is rejected with a clear message that names what was found. Errors have a stable `code`.
  - Morphometry: area and perimeter of a polygon (holes subtracted from area) and length of a line, on a transverse Mercator projection centred on the geometry without the UTM scale factor, so the 0.1 % criterion holds anywhere in the zone.
  - With a `Dem` (existing terrain module): minimum, maximum and mean elevation and mean basin slope over the cells inside the polygon, mean elevation above the outlet, and for the main channel the end elevations, drop and mean slope. Results carry the DEM source and period. Missing data inside the polygon is reported, not filled. Values given in Tc units feed S5 directly.
  - No network access in these modules: the caller supplies the DEM.
- S7 (T6) Case run, scenarios, JSON save/load, CSV export.
- S8 (T7) `/hydrology` UI, i18n es/en, Arena design, one Playwright spec.
  Design notes from the UI review of 2026-12-20 (orchestrator proposals, to confirm with the user before T7 starts):
  - Same shell as `/channel`: form on the left, results on the right. The schematic drawn from the tree is the selector: choosing an element opens its form and its hydrograph. Each element is a real button, and the tree is also available as a list.
  - The outlet result comes first: peak flow, time to peak and runoff volume as text figures with units, then the hydrograph, then the summary table.
  - Rain and flow are two stacked charts that share the time axis, never one chart with two y axes. Rain as bars split into losses and excess.
  - Scenario comparison: the base case in `--water`, the others in ink with different dashes, each line labelled at its end; no more than four at once. Colour is never the only cue.
  - Charts have a pointer and keyboard readout of the values at a time, and a table with the same data.
  - Warnings (coarse time step, Muskingum stability) appear next to the field that causes them and say what to change.
  - The time-of-concentration lengths (main channel, longest watercourse, longest flow path) each have a one-line definition visible beside the field, and each result shows its method and citation.
  - The number of time steps is shown before running, with an upper limit.
  - Spanish uses voseo, as `/channel` does. Focus must reach 3:1 contrast in both themes.
- S9 (T8) README section and user guide with a worked example on user-entered data.

S7–S9 follow `plan/07-event-hydrology.md` and are detailed here before each task starts.

## Tasks

| ID | Specs | PR | Route | Status | Commit |
|----|-------|----|-------|--------|--------|
| T0 | S0, S1 | 1 | delegated: Codex Sol (role override) | completa (RED unresolved import → GREEN 71/71 focused; typecheck, eslint) | 222bc2a |
| T1 | S2 | 2 | delegated: Codex Sol (one worker with T2), parallel with T3; review Codex Terra | completa (GREEN 4/4 focused; CN error 5.6e-16) | see git log |
| T2 | S3 | 2 | delegated: Codex Sol (with T1); review Codex Terra | completa (GREEN 6/6 focused; ordinates 2.2e-16 of peak, volume 1.1e-16) | see git log |
| T3 | S4 | 3 | delegated: Codex Sol, parallel with T1+T2, disjoint files; review Codex Terra | completa (published example within 0.005 m³/s; end-to-end balance ≤ 0.5 %, fails at 7.02 % with lag storage zeroed) | see git log |
| T4 | S5 | 4 | delegated: Codex Sol, parallel with T5, disjoint files | completa (GREEN 17/17 focused; formulas within 1e-9 relative) | see git log |
| T5 | S6 | 5 | delegated: Codex Sol, parallel with T4, disjoint files | completa (GREEN; area within 3.4e-6 of the geodesic reference; course file check not possible, L17) | see git log |
| T6 | S7 | 6 | delegated: Codex Sol | pendiente | |
| T7 | S8 | 7 | delegated: Codex Sol | pendiente | |
| T8 | S9 | 7 | delegated: Codex Sol | pendiente | |

## Log

- L1 (2026-12-20) User: "Dale, seguí con la fase 7". Plan presented (7 stacked PRs, Codex Sol implements, Codex Terra reviews the numerics of PRs 2–5).
- L2 (2026-12-20) User: "Dale, aprobado, con stacked-to-main". Push and PR creation are asked for separately.
- L3 Plan change: elements use one `downstream` reference each, so the network is a tree by construction once cycles are excluded.
- L4 T0 reviewed by Opus; full suite 667 pass with one load timeout in tests/verification.test.ts (passes alone in 1.7 s, same as phase 6). Limitation: a time step such as 1/3 minute has no exact decimal and is rejected.
- L5 S2–S4 detailed. Design choices by Opus: exact Clark convolution and reservoir, within-interval initial loss, steady initial state for routing.
- L6 Worker question on S3, answered by Opus: keep √2 (the source prints the rounded 1.414; √2 is continuous at Tc/2) and warn only for Δt > 0.25·Tp (appendix 16A states both "no greater than" and "0.25 Tp or more").
- L7 T3 reviewed by Opus: S4 covered; PennDOT Publication 584 Table 7.21 matches within table precision (0.005 m³/s). Two review fixes, RED 2 → GREEN 79/79: dates accepted by the parser broke Date.parse in the network (now `hydroStepCount`), and rounding of K in hours raised false stability warnings (1e-9 relative tolerance). Commit waits for T1+T2 and the independent numerical review. For T6: the number of time steps has no upper limit yet.
- L8 T1+T2 reviewed by Opus: S2 and S3 covered (RED unresolved imports → GREEN 10/10); sources read by the worker: NEH-630 ch. 10, 15, 16 and the published Clark reference. Exports added. Seam check: typecheck OK, eslint OK, npm test 685/686; the failure is in tests/verification.test.ts (same test as L4). Independent numerical review of T1–T3 started (Codex Terra, ctx_22309abdb7cc).
- L9 Independent review (Codex Terra, ctx_22309abdb7cc): S2 pass; S3 pass with a note; S4 fail on an independent storage check (lag storage came from the balance itself, and a one-sample pulse of 10 m³/s with a half-step lag differs 12.5 % from the physical volume). All 33 rows of NEH-630 Table 16-1 match. The reviewer did not open the Clark and TP-95 sources (read only by the T1+T2 worker) and did not run a rain-to-outlet case.
- L10 Opus measured 135 rain-to-outlet runs (3 transforms, 5 routings, Δt 1/5/10 min, 3 durations): reported storage equals the outflow of the same run continued until drained within 5e-15 of the excess volume, and lag storage differs from the exact physical integral by at most 0.17 % (criterion 0.5 %). Decision: keep the code, state the sampled convention in the specs and in the field comments, and add an independent end-to-end test. The frozen criterion is unchanged.
- L11 PR 2 and PR 3 slices committed on their branches (90/90 hydro tests, typecheck, eslint). S5 and S6 detailed. Design choices by Opus: missing inputs reported per Tc method, peak block at floor((n − 1)/2), local projection without the UTM scale factor, own ZIP/KML/shapefile readers with size limits.
- L12 Worker question on S5, answered by Opus: Kirpich uses 0.0078 (FHWA HDS-2 2024, eq. 3.12); NEH-630 ch. 15 eq. 15A-1 prints 0.007, and the returned citation says so. NRCS lag gets its own flow-path length. The worker reports that Chow et al. Table 14.4.1 agrees with the block order in S5. For T5/T7: the longest flow path needs its own line or typed value.
- L13 Second worker question on S5, answered by Opus: the California formula uses the printed 11.9 (mi, ft, h; Cafferata et al. 2017 and Chow Table 15.1.2 as read by the worker), not the rounded metric 0.951 of a secondary study; Témez keeps one channel pair and carries the 5.2-IC note on comparing routes. Each method uses the length its source defines. T7 must label these inputs clearly.
- L14 (2026-12-20) User: "usa todas las skills de diseno (elegi cuales) para revisar la UI actual y la que estas haciendo". Read-only review of the current pages; the notes for the planned page are under S8. User: "cap ram y cpu heat": heavy local runs go through a systemd scope with CPU and memory limits and a temperature pause; workers told to use one vitest process.
- L15 T4 reviewed by Opus: S0 and S5 covered (RED unresolved imports → GREEN 16/16, rerun by Opus). One fix requested (ctx_f9fda909f0e5): drop the link to an apparently unauthorized copy of Chow et al. and cite the book by text only. For T7: the applicability and citation notes are English data, so the page needs translations keyed by method. Original author publications of the historic Tc formulas remain sin verificar. Fix verified by Opus (host check RED → GREEN 17/17); exports added. Independent review waits for T5 so both go in one run.
- L16 T5 reported (S0, S6; RED missing modules → GREEN 22/22, terrain regressions 15/15; largest relative error 2.9e-9 %). Exports added, typecheck OK. Independent review of T4+T5 running (Codex Terra, ctx_96ba70a80615), with hostile files for the importers.
- L17 (2026-12-20) User on the course files ("Shapes.rar" and the KMZ): "NO los tengo". The local-only exit criterion (computed areas within 1 % of `Areakm2`) cannot be checked; it stays open and the areas stay sin verificar against that data. The criterion is not changed.
- L18 (2026-12-20) User on the UI review: "arreglá los cinco primeros en un PR aparte antes de /hydrology", then "los 9". Tracked in odd/tasks/ui-review-fixes.md on its own branch from main; T7 starts after it.
- L19 The independent review of T4+T5 (Codex Terra, ctx_96ba70a80615) ended incomplete: 39/39 tests, no defect found, but most of the requested references and hostile files were not run and several sources did not open. Opus, who did not write the code, completed the missing checks with a scratch script. Against a geodesic reference over 75 cases (5 latitudes, 5 longitudes including zone edges and the antimeridian, 3 sizes; multipolygons with holes): area within 3.4e-6, perimeter and length within 1e-6 relative. Planar DEM slope within 2.5e-8 relative; elevations match a brute-force cell count. 34 hostile files each ended in a stable error code in under 0.3 s, with 266 MB of process memory in total. One defect: KML files with the older earth.google.com namespaces are rejected; fix requested (ctx_ac3d131ad836).
- L20 Sources seen in this second reading: Témez (BOE-A-2016-2405, 2.2.2.5) and Giandotti (civil protection manual, p. 39) opened. NEH-630 (2025 edition: lag 1900, 0.6 and Kirpich 0.007; an older draft prints 0.0078) and California 11.9 (Cafferata et al.) only as search excerpts. HDS-2 did not open, so Kirpich 0.0078 and rational eq. 6.10 were read in HDS-2 only by the T4 worker; the rational factor 3.6 follows from the units.
- L21 KML fix verified by Opus (three RED → 24/24 in the geometry file; the namespaces were read in the WorldWind constants, not in the original Google schema). Seam check for PR 4 and PR 5: typecheck, eslint, npm test 731/731 with two processes under CPU and memory limits.
