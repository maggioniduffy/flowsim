# CLAUDE.md — flowsim

flowsim is an original 2D shallow-water flood solver that runs in the browser
(WebGPU compute shaders) with a CPU TypeScript reference solver for checking.
It is developed as a separate repository and will later be embedded in the
debris-catchments panel of `maggioniduffy/clima-ideas`.

It is **not** a clone of any existing hydraulic package: do not use the
names, file formats, UI layout or terminology branding of commercial or
agency tools (for example HEC-RAS). Equations and published benchmark
problems are fine to use and cite.

## Working style

- **Plan mode first.** Start every task in plan mode unless the user says
  otherwise. Show the plan, get approval, then implement.
- **Roles.**
  - Opus: plans, orchestrates, reviews every diff before commit.
  - Sonnet subagents: implement code, unit tests (vitest) and end-to-end
    tests (Playwright).
  - Haiku subagents: research, downloads, licence checks, long-running
    benchmark runs.
- **Language.** Code, identifiers, file names, commit messages and
  developer docs in English. UI text Spanish first, English available
  (i18n from day one; no hard-coded UI strings).
- **Nothing invented.** Any number, dataset, licence, formula constant or
  claim that has not been checked against a primary source is marked
  **"sin verificar"** in docs and UI. Do not fill gaps with plausible
  values.
- **Every result shows source and period.** Any number displayed to a user
  (depth, velocity, rainfall, terrain) carries its data source and time
  period (or "caso sintético" for analytic verification cases).
- **Verification before terrain.** No real-terrain or site work starts
  until the phase 2 verification gate passes. Site results stay
  "sin verificar para sitios reales" until an observed event exists.
- **Plan files are the source of truth.** `plan.md` is the phase index
  with state; `plan/NN-*.md` holds each phase. Update the state when a
  phase starts, passes or is blocked.

## Commands

```bash
npm ci
npm run dev          # Vite dev server
npm run lint         # ESLint
npm run typecheck    # tsc --noEmit
npm test             # vitest (unit)
npm run e2e          # Playwright (pass -- --trace off unless debugging)
npm run build        # production build to dist/
```

## Layout

```
src/
  core/        solver-agnostic types (grid, state, scenario)
  cpu/         CPU reference solver (TypeScript, Float64)
  gpu/         WebGPU device setup, WGSL kernels, GPU solver
  ui/          viewer, i18n (es first, en)
tests/         vitest unit tests
e2e/           Playwright tests
plan/          per-phase plans
```

## Conventions

- TypeScript strict. No `any` without a comment explaining why.
- The CPU solver is the reference: GPU results are compared against it to a
  tolerance stated in the phase plan (Float32 GPU vs Float64 CPU).
- Commits small and focused; CI (lint, typecheck, vitest, Playwright) must
  be green before merging.
