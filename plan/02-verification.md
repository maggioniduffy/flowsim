# Phase 2 — Verification gate

State: **completa** (gate passed 2026-11-24)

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

## Protocol fixed before running the benchmarks

Use the same synthetic inputs for both orders and backends. Use SI units,
gravity 9.81, CFL 0.4, zero Manning friction, wall boundaries and the
default dry threshold. Coordinates below refer to cell centres. Full runs
decide the gate. Fast runs exercise the same cases in CI and report their
own results. Keep the proposed limits above for both orders. They measure
precision at rest, integrated wave error, shock displacement at grid scale,
and closed-domain conservation, respectively.

- **Lake**: 16 × 8 unit cells, bed z = max(0, 1.5 - 0.2 r) where r is
  the distance from the domain centre, stage 1. At 10,000 steps of 0.025 s
  (100 steps for CI) compare depth to max(0,1-z) everywhere, the stage
  residual on wet cells and depth residual on emerged cells. Measure
  maximum discharge magnitude separately.
- **Ritter and Stoker**: x in [-10,10], four unit-width rows, dam at zero,
  initial depths 1 and 0 (Ritter) or 1 and 0.25 (Stoker). At 1 s compare
  cell-centre depths using sum of absolute errors divided by sum of exact
  depths. Use 256, 512 and 1024 columns (64,128,256 for CI), gate at the
  finest mesh and report successive log2 error ratios. Locate the Stoker
  shock by linear interpolation at the downstream crossing of the mean
  of star and right depths. A missing crossing fails.
- **Thacker**: domain [-1.5,1.5]², bed z=x²+y². With ω=sqrt(2g), the
  wet disk has centre C=0.25(cos ωt,sin ωt), h=max(0,1-|x-C|²) and
  velocity C′. Run one period at 256² (32² for CI). Sample 16 equal
  time intervals, excluding the initial state. Compute relative depth L1
  over space and time. For velocity sum h_exact |u_num-C′| divided by
  sum h_exact |C′| over all samples, using zero numerical velocity when
  dry. This preserves the contribution of missed shoreline cells.
- **Rain**: 16 × 8 unit cells, initially uniform depth 1. Apply 0.01 m/s
  for 1 s then 0.02 m/s for 1 s with factors 0.5 or 1.5 alternating by
  column. Compare final volume with initial volume plus the independent
  piecewise integral, normalized by initial volume. Sum volumes in Float64.

The mesh choices are synthetic experiment parameters. Keep fast-grid
accuracy results identifiable separately from full-resolution acceptance.
Ritter and Stoker use the flat-bed Riemann solutions, and Thacker uses
the rotating planar surface in a paraboloid. Sources:
[SWASHES](https://doi.org/10.1002/fld.3741),
[Thacker](https://doi.org/10.1017/S0022112081001882),
[Stoker](https://doi.org/10.1002/9781118033159.ch10).

## Gate result (2026-11-24)

Full protocol, both orders, CPU (Float64) and WebGPU (Float32), run with the
manually dispatched `verify-full.yml` workflow on GitHub Actions
([run 45530977179](https://github.com/maggioniduffy/flowsim/actions/runs/45530977179)),
solver commit `dcb5288`. All 20 acceptance results pass; the merged report is
`public/verification-report.json`.

| Case | CPU o1 | CPU o2 | GPU o1 | GPU o2 |
|------|-------:|-------:|-------:|-------:|
| Lake, max discharge (m²/s) | 1.8e-16 | 1.2e-15 | 2.8e-7 | 5.4e-7 |
| Ritter 1024, depth L1 | 0.0041 | 0.00091 | 0.0041 | 0.00091 |
| Stoker 1024, depth L1 / shock (cells) | 0.0028 / 0.14 | 0.00077 / 0.078 | 0.0028 / 0.14 | 0.00077 / 0.078 |
| Thacker 256², depth L1 / velocity L1 | 0.018 / 0.047 | 0.0011 / 0.0022 | 0.018 / 0.047 | 0.0011 / 0.0022 |
| Rain, mass error | 4.2e-16 | 2.8e-17 | 1.4e-7 | 9.8e-8 |

Notes:

- GPU results come from Chromium's SwiftShader (software WebGPU) on the CI
  runner, not from hardware GPUs. A hardware-GPU run is still to be recorded.
- The first full run (commit `986bf98`) failed only GPU order-2 lake
  discharge (1.24e-6 against 1e-6). Cause: the order-2 surface slope and
  hydrostatic face depths were formed from separately rounded Float32 depth
  and bed. Fixed in `dcb5288` (Float32 surface base plus offset; see
  plan/01-solver.md). No tolerance was changed.
- Order-1 Thacker velocity L1 (0.047) is close to its 5 % limit on both
  backends.
- Elevations in real terrain are much larger than in these cases; Float32
  bed precision must be rechecked in phase 3.
