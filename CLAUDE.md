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

## Host application design

Flowsim will live in the debris-catchments panel of Clima NQN. Use the host's
**Arena** design for every user-facing change, including the standalone
verification page, the viewer, and the embedded panel. Keep solver and data
modules independent of presentation. Ask the user before changing the visual
direction or introducing a new interaction pattern where the host already
provides one. Use [Taste Skill](https://www.tasteskill.dev/docs) to review
readability, alignment, and rendering across viewport sizes. The host
design and the scientific reporting requirements take precedence.

- Use the host's light and dark theme tokens. The embedded panel inherits the
  active theme, language, fonts, and surrounding map shell. In the standalone
  viewer, use the same semantic CSS variables and typography.
- Set UI text in Outfit (15 px body, 1.4 line height). Use IBM Plex Mono with
  tabular figures for numeric cells, chart values, and timeline timestamps.
- Use the host's cream and charcoal surfaces and its 4/8/12/16/24/32 px
  spacing scale. Cards use a 28 px radius. Segmented controls use a pill
  track, with the active option in `--ctrl` and its label in `--on-ctrl`.
  Reserve yellow `--accent` (#F5CF4B) for selection, focus, and playback.
- Place simulation controls and results in the existing panel, with the
  spatial output on the map. Use the host's timeline for playback and its
  legend treatment for quantity and units. Keep sources, periods, and
  verification notices visible alongside results.
- Follow the host's 800 px breakpoint and keyboard focus treatment (2 px
  accent outline with 2 px offset). When reviewing UI, compare desktop and
  narrow layouts in both themes against the deployed host.

Use the live app and its token stylesheet for current values, and the host
design guide and debris panel for component behavior.
[Live app](https://clima-nqn-web.faustino-maggioni.workers.dev/) ·
[Design guide](https://github.com/maggioniduffy/clima-ideas/blob/main/docs/design.md) ·
[Theme tokens](https://github.com/maggioniduffy/clima-ideas/blob/main/web/src/theme/tokens.css) ·
[Debris panel](https://github.com/maggioniduffy/clima-ideas/blob/main/web/src/app/DebrisPanel.tsx)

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
