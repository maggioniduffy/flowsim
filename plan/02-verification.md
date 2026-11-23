# Phase 2 — Verification gate

State: **pendiente**

**Gate:** no terrain work (phase 3) and no clima-ideas integration
(phase 5) start until every case below passes on the CPU solver and the GPU
solver.

## Cases

Tolerances are proposals and are fixed (with justification) before the
first run; any change after a run is recorded with its reason.

| Case | What it checks | Metric | Proposed tolerance |
|------|----------------|--------|--------------------|
| Lake at rest (non-flat bed, incl. emerged bump) | Well-balancing | `max |η - η0|`, `max |q|` after 10⁴ steps | ≤ 1e-12 (CPU Float64), ≤ 1e-6 (GPU Float32) |
| Ritter dam break (wet/dry, flat frictionless) | Wet/dry front, rarefaction | L1 error of `h` vs analytic at t = T | first order: ≤ 2 % at chosen resolution; convergence rate reported |
| Stoker dam break (wet/wet) | Shock capturing | L1 error of `h`, shock position | ≤ 2 % L1; front position within 2 cells |
| Thacker planar oscillation in a parabolic bowl | Moving shoreline, 2D, source term | L1 error of `h` and `u` over one period | ≤ 5 % (first order); reported per period |
| Mass conservation (closed domain, rain on) | Conservation | `|M(t) - M0 - ∫R| / M0` | ≤ 1e-10 (CPU), ≤ 1e-5 (GPU) |

References (to cite in the report; exact formulas re-checked against the
originals when implementing):

- Ritter (1892) dam-break solution; Stoker (1957) *Water Waves*.
- Thacker (1981), J. Fluid Mech. 107, "Some exact solutions to the
  nonlinear shallow-water wave equations".
- Delestre et al. (2013), SWASHES, Int. J. Numer. Meth. Fluids — catalogue
  of analytic solutions (formulas cross-checked there).

## UK Environment Agency 2D benchmark tests

Include **only if** the test data are openly downloadable and their licence
permits redistribution or at least use in published comparisons. Status:
**sin verificar** — to be checked by a Haiku research subagent at the start
of this phase (source URL, licence text, date checked). If not open, list
them as "no incluido — datos/licencia no verificados".

## Optional cross-check

ANUGA (Apache-2.0 per brief; confirm licence text) run on the same analytic
cases, as an independent reference. Not required for the gate.

## Deliverables

- `verification/` runner producing a JSON report (case, resolution, metric,
  tolerance, pass/fail, commit SHA, date, solver backend).
- Verification report page in the app: plots of numeric vs analytic, table
  of metrics; each case labelled "caso sintético" with the analytic source.
- CI runs the CPU verification suite (fast resolutions); full resolutions
  run on demand (Haiku subagent for long runs).
