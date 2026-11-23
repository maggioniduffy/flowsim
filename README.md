# flowsim

Simulador 2D de crecidas (aguas someras) que corre en el navegador con
WebGPU, con un solver de referencia en CPU para verificación.

*An original 2D shallow-water flood solver that runs in the browser on
WebGPU, with a CPU TypeScript reference solver for checking.*

> **Estado / Status:** fase 0 (bases). El solver hidráulico todavía no está
> implementado. Ver [plan.md](plan.md).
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
npm run e2e        # browser tests (Playwright, Chromium)
npm run build      # static build in dist/
```

If the browser has no WebGPU adapter, the app says so and uses the CPU
reference solver (slower).

## Deploy (proposal)

Static assets on Cloudflare Workers, as in clima-ideas:
`wrangler.jsonc` serves `dist/` with no Worker script. Deploy is manual
(`npx wrangler deploy`) until an account and project name are agreed.

## Licence

[Apache-2.0](LICENSE).
