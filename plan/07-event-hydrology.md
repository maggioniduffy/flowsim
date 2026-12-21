# Phase 7 — Event basin hydrology

State: **completa** (planned 2026-11-28; started 2026-12-20; finished 2026-12-21). Feature doc: odd/tasks/event-hydrology.md.

Original, general-purpose event rainfall-runoff tool for public use
(motivated by, but not specific to, the UNC "Hidrología y Procesos
Hidráulicos" course practical). Textbook and agency-published methods only
(NRCS NEH-630, Chow, Maidment & Mays 1988; Témez; Giandotti; Kirpich),
each cited in code and docs. No names, file formats, icons or UI layout of
commercial or agency tools. Separate typed case in `src/hydro/`;
`ScenarioV0` and the channel case are unchanged.

## Decisions (user, 2026-11-28)

1. Event simulation only. Continuous simulation (evapotranspiration,
   snowmelt, soil moisture accounting) is out of scope for this phase.
2. General tool: users enter their own data; no course presets, fixtures
   or course wording in the app.
3. Morphometry from basin and stream geometry is in this phase (after the
   computational core).
4. No external model results are available for comparison. Verification
   relies on closed forms, conservation checks and textbook worked examples.
   The only course material provided is `unc/Shapes.rar` (not in the repo).

## Scope

- **Losses:** SCS curve number (Ia = λ·S, λ default 0.2, editable);
  initial + constant rate.
- **Transform:** SCS dimensionless unit hydrograph (lag = 0.6·Tc by default,
  editable); Clark (Tc, R).
- **Base flow:** none; constant.
- **Routing:** lag; Muskingum with N subreaches and a stability check
  (2·K·X ≤ Δt ≤ 2·K·(1−X) per subreach) reported as a warning.
- **Network:** subbasins, reaches, junctions and one outlet as a directed
  tree, computed in topological order; cycles and orphans rejected.
- **Meteorology:** user hyetograph (depth or intensity per block,
  resampled to Δt by uniform distribution inside a block); IDF table with
  log-log interpolation in duration; alternating block design storm.
- **Design tools:** time of concentration (Kirpich, California Culverts
  Practice, Témez, Giandotti, NRCS lag), shown side by side; rational
  method Q = C·i·A / 3.6.
- **Morphometry:** import KML/KMZ, GeoJSON and zipped shapefile
  (WGS84 or UTM `.prj`; other CRS rejected with a clear message); area,
  perimeter, main channel length, max/min elevation and mean slope from the
  existing GLO-30 terrain module. Shapefile attributes are shown but never
  trusted as computed values.
- **Case:** `HydroCaseV0` JSON (controls: start, end, Δt; elements;
  hyetographs; named scenarios that override parameters such as CN);
  save/load JSON; CSV export of hydrographs and summary.
- **UI:** route `/hydrology`; element forms plus an automatic schematic
  drawn from the tree (no drag-and-drop canvas); hydrograph per element;
  summary table (peak flow, time to peak, runoff volume, losses); scenario
  comparison overlay. Spanish first, English; Arena design; every number
  carries its source and period or "caso sintético".

## Tasks

| ID | Task | Depends on | Est. lines |
|----|------|------------|-----------:|
| T0 | Feature doc `odd/tasks/event-hydrology.md`, `HydroCaseV0` schema and validation | — | 250 |
| T1 | Losses: SCS-CN, initial + constant | T0 | 200 |
| T2 | Transform: SCS UH, Clark; base flow | T0 | 300 |
| T3 | Routing (lag, Muskingum + subreaches), network and junctions | T0 | 300 |
| T4 | Design tools: Tc formulas, IDF interpolation, alternating block, rational method | T0 | 300 |
| T5 | Morphometry: KML/KMZ/GeoJSON/zipped shapefile import + DEM statistics | T0 | 350 |
| T6 | Case JSON save/load, CSV export, scenarios | T1–T3 | 250 |
| T7 | `/hydrology` UI, i18n, Playwright spec | T4–T6 | 500 |
| T8 | README section and user guide with a worked example on user-entered data | T7 | docs |

T1–T3 have disjoint edit surfaces and can run as parallel writers; T4 and
T5 are independent of them. Forecast ≈ 2,450 authored lines: delivery
strategy `ask-on-risk` (chain strategy asked once before the first commit
past 400 lines).

## Exit criteria (frozen before running)

- SCS-CN runoff vs closed form for several (P, CN, λ): relative error ≤ 1e-10;
  zero runoff while P ≤ Ia.
- SCS UH ordinates vs the NEH-630 ch. 16 dimensionless table: ≤ 1e-3 of
  peak; UH volume equals 1 unit of excess over the area within 0.1 %.
- Clark: linear-reservoir closed form for a constant input: ≤ 1e-6 relative.
- Muskingum: mass balance ≤ 0.1 %; matches a textbook hand-worked example
  (source and table cited; **sin verificar** until checked against the
  printed source); a case violating the stability bounds is flagged.
- Alternating block: block depths sum to h(D) from the IDF; peak block at
  the centre (documented convention for even block counts).
- Rational method and each Tc formula vs hand calculation from the cited
  source: ≤ 1e-9 relative.
- Network: rain − losses = outflow + storage at end within 0.5 %.
- Morphometry on synthetic geometry (known square, known polyline, planar
  synthetic DEM): area ≤ 0.1 %, length ≤ 0.1 %, slope ≤ 1 %.
- *Dropped by the user on 2026-12-21, not run.* Local only, not committed: the course KMZ (`unc/Shapes.rar`) imports and
  computed areas are within 1 % of its `Areakm2` attributes
  (C1 3.7519, C2 1.89245, C3 3.78964 km²; attribute provenance **sin
  verificar**).
- lint, typecheck, vitest and one Playwright spec green in CI.

## Open inputs and notes

1. Muskingum K unit: course data give K = 0.64 without unit. The app
   requires an explicit unit; with hours, 10 subreaches and Δt = 5 min the
   stability bounds hold (2.3 ≤ 5 ≤ 5.4 min).
2. Course material licence is unknown: no course data (KMZ, shapefile,
   IDF table, hyetographs) is committed as a fixture.
3. `unc/Shapes.rar` is RAR5 with compressed shapefile members that the
   local 7z cannot extract; the KMZ members are stored and readable. The
   KMZ coordinates carry no elevation (z = 0), so elevations come from the
   DEM; the attributes cite `DEM_IGN5m`, a finer DEM than GLO-30, so
   elevation-based values may differ (**sin verificar**).
4. Instructor acceptance of a tool other than the one named in the course
   (user decision, as in phase 6).

## Log

- 2026-11-28: phase planned from the UNC course practical; user decisions
  1–4 recorded above. User: "just the plan, don't start".
- 2026-12-20: implementation approved, delivery `stacked-to-main`.
- 2026-12-21: T0 to T8 implemented and reviewed. User: "No importa el
  curso de mi facultad", so the course-area criterion is dropped, not run.
- 2026-12-21: Vercel now serves GLO-30 through `/dem` (#48). On the public
  site, a 3.85 km² polygon near Neuquén returned 307.6 to 352.5 m.
  Results for real sites remain **sin verificar**.
