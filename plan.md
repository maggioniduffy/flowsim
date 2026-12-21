# flowsim — plan

Phase index. States: `pendiente` (not started), `en curso` (in progress),
`completa` (done and green), `bloqueada` (blocked; reason in phase file).
A `completa` phase may list open verification gates in parentheses: the
implementation and CI are green, but those checks still need evidence.

| # | Phase | State | File |
|---|-------|-------|------|
| 0 | Bases: Vite + TS, WebGPU setup, CPU reference module, CI, deploy proposal | completa | [plan/00-bases.md](plan/00-bases.md) |
| 1 | Solver: FV 2D shallow water, HLLC, hydrostatic reconstruction, wet/dry, Manning, CFL, rain, BCs (CPU + GPU) | completa | [plan/01-solver.md](plan/01-solver.md) |
| 2 | Verification gate: analytic cases + mass conservation, report and page | completa | [plan/02-verification.md](plan/02-verification.md) |
| 3 | Terrain and scenario: GeoTIFF / GLO-30, catchment clip, Manning map, hyetograph | completa | [plan/03-terrain-scenario.md](plan/03-terrain-scenario.md) |
| 4 | Viewer: animated depth/velocity, max envelope, time series, cross-sections | completa (implementación; abiertas: overlay GPU **sin verificar en hardware**, tolerancia de corrida larga sólo con neuquen-glo30-test — ver log del plan 04) | [plan/04-viewer.md](plan/04-viewer.md) |
| 5 | Integration contract: npm core package + JSON scenario/result for clima-ideas | completa (abierta: prueba de concepto en clima-ideas; publicada en npm 0.1.0) | [plan/05-integration.md](plan/05-integration.md) |
| 6 | Steady 1D channel profiles (general tool) + Córdoba Manning catalogue | completa | [plan/06-channel-profiles.md](plan/06-channel-profiles.md) |
| 7 | Event basin hydrology (general tool): losses, unit hydrograph, routing, design storms, Tc, rational method, morphometry | completa (abiertas: control contra las áreas del curso, sin archivos disponibles; cotas GLO-30 en el sitio público) | [plan/07-event-hydrology.md](plan/07-event-hydrology.md) |

## Decisions (2026-11-23)

- Clear-water flash flood first. Debris flow / non-Newtonian rheology later
  (not scheduled).
- Compute in the browser with WebGPU compute shaders; a CPU TypeScript
  reference solver is kept for checking and as a fallback.
- Separate repository now; integration into clima-ideas later, and only
  after phase 2 passes.
- Licence: Apache-2.0 (user decision, 2026-11-23).

## Context

- clima-ideas phase F4.4a found **no Neuquén event with a mapped flood
  extent**. The April 2014 storm in the city of Neuquén is documented only
  in press reports. Therefore site results stay **"sin verificar"**, and the
  viewer shows the fixed notice
  *"Modelo verificado con casos de referencia; sin verificar para sitios
  reales"* until an observed event with mapped extent exists.
- ANUGA (Apache-2.0, per user brief; licence text to be confirmed when
  used) is a possible independent cross-check reference for phase 2.
- Not a clone of HEC-RAS: no HEC-RAS name, file formats or UI.
