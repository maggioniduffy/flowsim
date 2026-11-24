# flowsim

Simulador 2D de crecidas (aguas someras) que corre en el navegador con
WebGPU, con un solver de referencia en CPU para verificación.

*An original 2D shallow-water flood solver that runs in the browser on
WebGPU, with a CPU TypeScript reference solver for checking.*

> **Estado / Status:** fase 1, solver de primer y segundo orden en CPU y WebGPU.
> La verificación con soluciones analíticas corresponde a la fase 2. Ver [plan.md](plan.md).
>
> **Aviso:** Modelo verificado con casos de referencia; sin verificar para
> sitios reales. *(Verification cases are phase 2; nothing is verified
> yet.)*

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

The status page reports the WebGPU smoke check or CPU fallback. Playwright
also runs the hydraulic solver on synthetic grids and compares the GPU
readback with the CPU reference.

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

## Deploy (proposal)

Static assets on Cloudflare Workers, as in clima-ideas:
`wrangler.jsonc` serves `dist/` with no Worker script. Deploy is manual
(`npx wrangler deploy`) after building and agreeing on an account and project
name. The name in the configuration is a proposal; deployment is not automatic.

## Licence

[Apache-2.0](LICENSE).
