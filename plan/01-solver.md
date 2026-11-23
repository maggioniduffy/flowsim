# Phase 1 — Solver

State: **pendiente**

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
   velocities set to zero below threshold; no negative depths (positivity
   guaranteed by the hydrostatic reconstruction under CFL).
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
