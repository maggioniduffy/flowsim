# Phase 1 — Solver

State: **en curso**

## Goal

Finite-volume solver for the 2D shallow-water equations on a regular
Cartesian grid, implemented twice: CPU reference (TypeScript, Float64) and
GPU (WGSL, Float32). Both must agree to a stated tolerance.

## Equations

Conserved variables `U = (h, hu, hv)`, bed elevation `z(x, y)`, gravity
`g = 9.81 m/s²`:

```
∂h/∂t  + ∂(hu)/∂x + ∂(hv)/∂y                     = R(t, x, y)
∂hu/∂t + ∂(hu² + g h²/2)/∂x + ∂(huv)/∂y          = -g h ∂z/∂x - S_fx
∂hv/∂t + ∂(huv)/∂x + ∂(hv² + g h²/2)/∂y          = -g h ∂z/∂y - S_fy
```

`R` is rainfall intensity (m/s), `S_f` the Manning friction term.

## Numerical scheme (to implement)

1. **Flux**: HLLC approximate Riemann solver (Toro), with the passive
   transverse velocity carried by the contact wave. Wave speed estimates:
   two-rarefaction / Einfeldt-type with dry-bed variants (exact choice
   documented in code with reference).
2. **Well-balancing**: hydrostatic reconstruction (Audusse et al., 2004,
   SIAM J. Sci. Comput. 25(6)). Interface bed `z* = max(zL, zR)`,
   reconstructed depths `h*_{L,R} = max(0, h_{L,R} + z_{L,R} - z*)`, plus
   the corresponding pressure correction source term.
3. **Order**: first order in space and time first (gate-able); second order
   (MUSCL with minmod limiter on free surface `η = h + z`, Heun/SSP-RK2) as
   a follow-up inside this phase once first order passes the phase 2
   cases. Both orders kept selectable.
4. **Wet/dry**: depth threshold `h_dry` (default `1e-6` m, configurable);
   velocities set to zero below threshold; nonnegative updated depths.
   Check nonnegativity and conservation together on wet/dry cases.
5. **Friction**: semi-implicit Manning,
   `q^{n+1} = q* / (1 + dt · g n² |u| / h^{4/3})`, applied after the flux
   update; Manning `n` per cell (constant in phase 1).
6. **Time step**: CFL-adaptive, `dt = C · min(dx, dy) / max(|u| + √(gh))`,
   `C ≤ 0.5` for the 2D first-order scheme (value configurable). On GPU,
   the max is a parallel reduction.
7. **Rain-on-grid**: `h += R(t) · dt` per cell (spatially uniform or
   per-cell factor), hyetograph as piecewise-constant intensity.
8. **Boundary conditions** (per edge, ghost cells):
   - wall (reflective),
   - inflow hydrograph `Q(t)` (m³/s distributed along an edge segment),
   - free outflow (zero-gradient / transmissive).

## CPU ↔ GPU agreement

- Same initial state, same fixed `dt` sequence (GPU uses the CPU-computed
  dt sequence in the comparison test to remove reduction-order effects).
- Tolerance: `max |h_gpu - h_cpu| ≤ 1e-4 m` and relative L1 error
  `≤ 1e-4` after N steps on the phase 2 cases. These numbers are a
  proposal for Float32 vs Float64; **sin verificar** until measured, and
  will be revised (with justification) once measured.
- Runs in vitest for CPU; GPU agreement test runs in Playwright (browser)
  where WebGPU is available, otherwise skipped with a logged reason.

## Exit criteria

- CPU solver implements all items above with unit tests per component
  (flux consistency `F(U,U) = F(U)`, symmetry, positivity, friction decay,
  BC behaviour).
- GPU solver passes the agreement test.
- Phase 2 can start.

## First-order implementation and results

The CPU and GPU implementations use the same face-normal HLLC flux. Wet
faces use the minimum left-going and maximum right-going characteristic
speeds of the two reconstructed states. At a dry interface the wet-side
rarefaction estimate extends to `u + 2c` or `u - 2c`, where `c = sqrt(g h)`.
The contact carries the upwind transverse velocity. Each side receives its
own hydrostatic pressure correction. The dry threshold suppresses velocity
while preserving positive water depth. Audusse's positivity result assumes
a suitable homogeneous flux and CFL restriction. The wet/dry checks below
provide empirical evidence for this particular two-dimensional update.
[Shallow-water Riemann solvers](https://journal.austms.org.au/ojs/index.php/ANZIAMJ/article/view/645) ·
[Hydrostatic reconstruction](https://doi.org/10.1137/S1064827503431090)

Each grid edge defaults to a wall. An inflow segment spans cell indices
`[start, end)` along the edge. The solver divides the prescribed discharge
by its physical segment length and imposes that inward mass flux directly
at the face. The momentum flux uses the greater of the interior, critical,
and dry-threshold depths for its advective term, the interior hydrostatic
pressure, and zero transverse influx. Rain and inflow values apply from
each timestamp through the next change. The adaptive driver stops at every
change and accounts for rain and inlet forcing on an initially dry bed.

Use `advance(duration)` for adaptive stepping or `stableDt(maxDt)` to query
the CFL limit. For prescribed-step comparisons, both backends take the same
`step(dt)` within that limit and within one forcing interval. The GPU computes
its own CFL field maximum with a parallel reduction.

The browser test compares six synthetic scenarios on a 37 × 19 grid with
unequal cell spacings. They cover a stationary shoreline, dry- and wet-bed
dam breaks along different axes, spatially varying rain, Manning drag, and
segmented inflow with outflow and walls. Each case runs eight fixed steps
selected with the CPU solver. In local Chromium on SwiftShader the worst
absolute depth error was below 4.3e-7 m and the worst relative depth L1 error
was below 1.5e-7, both within the planned 1e-4 limits. The largest absolute
momentum error was below 2.4e-7 m²/s. An additional adaptive dry-inlet test
admitted 0.0600000031 m³ against the prescribed 0.06 m³.

The momentum comparison uses a maximum absolute tolerance of 1e-4 m²/s.
An initial relative-only momentum check flagged the rain case at 1.59e-4
relative error for `hu`, where the maximum absolute difference was below
4.5e-9 m²/s. The test still logs relative momentum errors. The two depth
acceptance criteria retain their original values.

The first-order implementation is ready for the formal Phase 2 analytic
cases. The selectable MUSCL/SSP-RK2 mode remains pending that gate.
