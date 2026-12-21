# Feature: event basin hydrology (phase 7)

Objective: general-purpose event rainfall-runoff tool in `src/hydro/` with a `/hydrology` page. Delivery: `stacked-to-main` (user, 2026-12-20), one branch per slice, `feat/event-hydrology-NN-*`; forecast ≈ 2,450 authored lines. Runner: vitest (focused files), Playwright one spec at a time; full suite in GitHub Actions.
Scope, decisions and frozen exit criteria: `plan/07-event-hydrology.md` (read "Decisions", "Scope" and "Exit criteria" together with the specs below).

## Specs

- S0 (all) General public tool: no course names, presets, fixtures or wording in the app. No names, file formats, icons or UI layout of commercial or agency tools. Every formula, constant and table is cited to a primary source actually checked; anything else is marked "sin verificar". `ScenarioV0`, `ScenarioV1` and the channel case are unchanged. No new dependencies. The design details in S1 are orchestrator decisions, not user wording.
- S1 (T0) `HydroCaseV0` types, strict parser and canonical serializer in `src/hydro/case.ts`:
  - Top level: `kind: "event-hydrology"`, `version: 0`, `name`, `provenance` (nonempty), `control`, `hyetographs`, `elements`, `scenarios`.
  - `control`: `start` and `end` (ISO 8601 date-times with an explicit offset or `Z`, end after start) and `timeStepMinutes` > 0; the simulated duration is a whole number of time steps.
  - `hyetographs`: `{ id, name, data }`, where `data` is the existing `Hyetograph` validated by `parseHyetograph` from `src/core/hyetograph.ts` (reuse; do not reimplement). Its time zero is `control.start`. May be longer or shorter than the simulation.
  - `elements`: discriminated by `kind`, all with unique nonempty `id` and `name`:
    - `subbasin`: `areaKm2` > 0, `downstream`, `hyetograph` (id), `loss`, `transform`, `baseflow`.
    - `reach`: `downstream`, `routing`.
    - `junction`: `downstream`.
    - `outlet`: no `downstream`; exactly one.
  - `loss`: `{ method: "scs-cn", curveNumber (0 < CN ≤ 100), initialAbstractionRatio (≥ 0, default 0.2) }` or `{ method: "initial-constant", initialLossMm ≥ 0, constantRateMmH ≥ 0 }`.
  - `transform`: `{ method: "scs-uh", timeOfConcentrationMinutes > 0, lagRatio > 0 (default 0.6) }` or `{ method: "clark", timeOfConcentrationMinutes > 0, storageCoefficientMinutes > 0 }`.
  - `baseflow`: `{ method: "none" }` or `{ method: "constant", dischargeM3s ≥ 0 }`.
  - `routing`: `{ method: "lag", lagMinutes ≥ 0 }` or `{ method: "muskingum", k: { value > 0, unit: "minutes" | "hours" }, x (0 ≤ x ≤ 0.5), subreaches (integer ≥ 1) }`. The K unit is required, never assumed. Stability violations are run-time warnings (S4), not parse errors.
  - Network: `downstream` names an existing non-subbasin element other than itself; every element reaches the outlet; cycles, unknown references and orphans (a reach or junction that receives no inflow) are rejected. At least one subbasin.
  - `scenarios` (may be empty): `{ id, name, overrides: [{ element, loss?, transform?, baseflow?, routing?, hyetograph? }] }`. An override replaces the whole block, must fit the element kind, and names each element at most once per scenario with at least one block.
  - Errors: a `RangeError` subclass with a stable `code` and a JSON `path`, following `src/channel/case.ts`, so the UI can translate and place them. Unknown keys are rejected. Defaults are written out by the serializer. Parse → serialize → parse is lossless. The result is an independent copy of the input.
- S2 (T1) Losses: SCS-CN, initial + constant.
- S3 (T2) Transform: SCS dimensionless unit hydrograph, Clark; base flow.
- S4 (T3) Routing (lag, Muskingum with subreaches and stability warning) and network computation in topological order.
- S5 (T4) Design tools: Tc formulas side by side, IDF log-log interpolation, alternating block storm, rational method.
- S6 (T5) Morphometry: KML/KMZ, GeoJSON and zipped shapefile import; DEM statistics on the existing terrain module.
- S7 (T6) Case run, scenarios, JSON save/load, CSV export.
- S8 (T7) `/hydrology` UI, i18n es/en, Arena design, one Playwright spec.
- S9 (T8) README section and user guide with a worked example on user-entered data.

S2–S9 follow `plan/07-event-hydrology.md` and are detailed here before each task starts.

## Tasks

| ID | Specs | PR | Route | Status | Commit |
|----|-------|----|-------|--------|--------|
| T0 | S0, S1 | 1 | delegated: Codex Sol (role override) | en curso | |
| T1 | S2 | 2 | delegated: Codex Sol | pendiente | |
| T2 | S3 | 2 | delegated: Codex Sol | pendiente | |
| T3 | S4 | 3 | delegated: Codex Sol | pendiente | |
| T4 | S5 | 4 | delegated: Codex Sol | pendiente | |
| T5 | S6 | 5 | delegated: Codex Sol | pendiente | |
| T6 | S7 | 6 | delegated: Codex Sol | pendiente | |
| T7 | S8 | 7 | delegated: Codex Sol | pendiente | |
| T8 | S9 | 7 | delegated: Codex Sol | pendiente | |

## Log

- L1 (2026-12-20) User: "Dale, seguí con la fase 7". Plan presented (7 stacked PRs, Codex Sol implements, Codex Terra reviews the numerics of PRs 2–5).
- L2 (2026-12-20) User: "Dale, aprobado, con stacked-to-main". Push and PR creation are asked for separately.
- L3 Plan change: elements use one `downstream` reference each, so the network is a tree by construction once cycles are excluded.
