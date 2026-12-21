# Phase 6 — Steady 1D channel profiles

State: **completa** (2026-11-27; merged 2026-11-28 in PRs #21–#25; CI green on `main`, run 50705422591). Feature doc: odd/tasks/channel-profiles.md.

Original, general-purpose 1D steady gradually-varied-flow module for public
use (motivated by, but not specific to, the UNC hydrology course). Textbook hydraulics only (Chow 1959,
Henderson 1966, Sturm 2001); no names, file formats or UI of commercial tools.
Separate typed case in src/channel/; ScenarioV0 is unchanged.

## Tasks

0. Córdoba Manning catalogue from the UNC report (sin verificar outside its three reaches).
1. Section geometry and hydraulics (A, P, T, K by subdivision, α, β, Sf, E, M).
2. Critical and normal depth (compound-section safe).
3. Standard step, single regime; boundaries known WS, normal depth, critical depth.
4. Mixed regime and hydraulic jump (specific force).
5. User-entered case (geometry, slopes, n, Q, boundaries) with JSON save/load, CSV export, direct-step worksheet.
6. UI page: case form, n per zone with catalogue picker, profile chart, table, CSV.
7. README and general user guide (worked example with user-entered data).

## Exit criteria (frozen before running)

- Geometry, K, α, β vs closed form: relative error ≤ 1e-10.
- Normal depth, finite rectangle with manufactured y: ≤ 2e-6 m.
- Critical depth, rectangular and symmetric triangular closed forms: ≤ 2e-6 m;
  compound minima vs dense stage scan: ≤ 1e-4 m.
- M1/M2/M3 and S profiles vs independent adaptive ODE reference: ≤ 1 cm,
  error decreasing when spacing is halved.
- Manufactured stationary jump (Bélanger): location within one spacing,
  sequent depth ratio within 1 %, positive head loss, force mismatch ≤ 1e-5.
- lint, typecheck, vitest and one Playwright spec green in CI.

## Open inputs

1. Resolved 2026-11-27: the app is general; students enter their own
   geometry, boundaries and n (no fixed exercise data).
2. Instructor acceptance of a tool other than the one named in the class (user decision).

## Log

- 2026-11-27: phase planned and approved; T0 and T1 started in parallel.
- 2026-11-27: user: cases are entered in the app; exercise fixtures dropped.
- 2026-11-27: user: general public tool, not course-specific; no course presets or wording.
- 2026-11-27: T0-T7 done; numerical review by an independent worker (3 findings fixed); UI reviewed with the app-screen taste check in 3 rounds. Local: typecheck, lint, 418 unit (one pre-existing timeout under load), Playwright channel/app/verification.
- 2026-12-20: state reconciled: PRs #21–#25 merged; CI on `main` green (597 unit, 27 Playwright, including `e2e/channel.spec.ts`).
