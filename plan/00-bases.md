# Phase 0 — Bases

State: **en curso**

## Goal

A building, tested, deployable skeleton: nothing hydraulic yet beyond the
module boundaries and a trivial CPU kernel used to prove the test harness.

## Tasks

1. **Project scaffold** — Vite + TypeScript (strict), ESLint (flat config),
   Prettier-compatible formatting, `npm` scripts: `dev`, `build`, `lint`,
   `typecheck`, `test`, `e2e`.
2. **WebGPU device setup** (`src/gpu/device.ts`)
   - Feature detection: `navigator.gpu` present → `requestAdapter()` →
     `requestDevice()`; each failure mapped to a typed reason
     (`no-api`, `no-adapter`, `device-lost`, `error`).
   - Clear user message (Spanish first, English available) when WebGPU is
     unavailable, saying the CPU reference solver will be used instead and
     that it is slower.
   - Report adapter info and the limits that matter for the solver
     (`maxStorageBufferBindingSize`, `maxComputeWorkgroupSizeX`,
     `maxComputeInvocationsPerWorkgroup`).
3. **CPU reference solver module** (`src/cpu/`)
   - Grid and state types (`src/core/`): `nx`, `ny`, `dx`, `dy`, bed `z`,
     conserved `h`, `hu`, `hv` as `Float64Array`.
   - Phase 0 only provides the interface (`Solver.step(dt)`,
     `Solver.state()`), the grid allocation and a mass integral helper,
     with unit tests. The finite-volume scheme itself is phase 1.
4. **GPU smoke kernel** — one WGSL compute shader (e.g. elementwise
   `a*x+y`) run on the device and compared with the CPU result, to prove
   the buffer/readback path and the e2e harness.
5. **i18n** — minimal dictionary `es` (default) / `en`, language toggle.
6. **CI** (GitHub Actions): `npm ci`, lint, typecheck, vitest, build,
   Playwright on Chromium.
   - Playwright runs Chromium with WebGPU flags
     (`--enable-unsafe-webgpu`, `--enable-features=Vulkan`,
     `--use-angle=swiftshader` / SwiftShader where available). If the
     adapter is still unavailable on the CI runner, the e2e test asserts the
     CPU-fallback message instead of failing. Which path ran is printed in
     the test output. Whether GitHub-hosted runners expose a software
     WebGPU adapter: **sin verificar** (checked in this phase).
7. **Deploy target proposal** — Cloudflare Workers with static assets (same
   as clima-ideas): `wrangler.jsonc` with `assets.directory = ./dist`, no
   Worker script needed for phase 0. Deploy is **not** run automatically
   until the user approves an account/project name.

## Exit criteria

- `npm run lint && npm run typecheck && npm test && npm run build` green
  locally and in CI.
- Playwright e2e green: page loads, shows either "WebGPU disponible" with
  the smoke-kernel check passing, or the CPU-fallback message.
- README documents commands and the deploy proposal.
- PR to `main` opened.

## Results

(filled in when the phase completes)
