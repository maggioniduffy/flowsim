# report-improvements
Objective: apply the architecture/quality report findings (host-app theming and phase-5 package excluded). Branch: maggioniduffy/soldierfish. Delivery: ask-on-risk. Runners: vitest (`npm test`), Playwright (`npm run e2e -- --trace off`), `npm run lint`, `npm run typecheck`.
Plan: ~/.config/orca/claude-profiles/.../plans/moonlit-drifting-wind.md (approved 2026-11-27).

## Specs

- **S1 — Verification report validation.** `loadVerificationReport` (src/ui/verification.ts) validates the full report shape: every `results[]` entry has a known `case`, numeric-or-null metric values with numeric `tolerance`, string `unit`, boolean `pass`; every case referenced has `sources[id]` with string `source` and `url`, except `ritter` and `rain` which take i18n source texts. An invalid report renders the existing unavailable state, never an exception. Finding: "an HTTP 200 malformed/stale report can crash the page instead of showing unavailable".
- **S2 — Run controller.** Scenario/run state and logic move out of `mountViewer` into a DOM-free `src/results/run-controller.ts` with `load(factory, isDemo)`, `cancel()`, `dispose()`, `getState()`, `subscribe(listener)`. The viewer becomes an adapter. Invariants: a new load aborts the previous run; GPU depth frame buffers are destroyed when results are replaced or discarded; `AbortError` maps to cancelled; visible DOM/messages unchanged (existing e2e must pass untouched). Reuse `simulate`, `initGpu`, `loadScenarioFiles`, `buildDemo`.
- **S3 — Localized errors.** The controller exposes `error: { code, detail }` (codes such as `glo-missing-proxy`, `scenario-invalid`, `gpu-failed`, `run-failed`, `unknown`). The alert shows a localized message (es first, en) for every code; technical detail is secondary (collapsed `<details>`), never the alert's main text. Finding: "UI renders arbitrary exception text directly into the alert". Arena tokens; design-taste-frontend-v2-experimental skill.
- **S4 — E2E robustness, required WebGPU, central tolerances.** No `waitForTimeout` in e2e (wait on observable state). With `FLOWSIM_REQUIRE_WEBGPU=1` GPU tests fail instead of skipping; CI sets it (SwiftShader). CPU/GPU parity thresholds in e2e/solver.spec.ts come from named constants with unit and rationale in `e2e/tolerances.ts`; numeric values unchanged. Hardware overlay validation stays an explicit open gate.
- **S5 — plan.md phase-4 state clarified** (implementation complete; hardware overlay and long-run tolerance open) and phase-4 log entry.

## Tasks

| ID | Specs | Route | Status | Commit / evidence |
|----|-------|-------|--------|-------------------|
| T1 | S1 | delegated: Codex Sol (parallel unit) | done | bbc60e6; RED 18/19 failing → GREEN 20/20 (incl. shipped report) |
| T2 | S2, S3 | delegated: Codex Sol (parallel unit); Risk item 4 → Terra verifier | done | fa5199d; RED controller absent + 5 missing i18n keys → GREEN 10/10 |
| T3 | S4 | delegated: Codex Sol (parallel unit); Risk item 5 → Terra verifier | done | de51579; structural RED→GREEN, 31 solver assertions identical after constant substitution |
| T4 | S5 | inline (Opus, docs) | done | plan.md row 4 + legend; plan/04 log section |
| V1 | S1–S4 | Codex Terra verifier/reviewer, e2e one spec at a time | done | ctx_dbce1742da43: S1–S4 pass; e2e viewer 8/8, solver 8/8, solver with FLOWSIM_REQUIRE_WEBGPU=1 8/8; no defects |

Route reason: user override "Para implementar utiliza Codex Sol y para lo demas Terra"; T1–T3 have disjoint edit surfaces and run in parallel in the same worktree.

## Log

- L1 (2026-11-27, user, verbatim): "Aplica las mejoras del inform haciendo uso de /orchestration \nDesestima la de la app anfitriona\n\nPara implementar utiliza Codex Sol y para lo demas Terra\n\nPara mejoras de ui hace uso de /design-taste-frontend-v2-experimental \n\nPlan mode primero"
- L2 (2026-11-27, user answer): scope question → "Solo el controlador" (include run-controller extraction; exclude phase-5 solver-only package).
- L3 (2026-11-27): npm ci done; baseline green — lint OK, typecheck OK, vitest 38 files / 240 tests passed. T1–T3 dispatched to Codex Sol (gpt-6.2-sol) in run run_9cdce89ca166, same worktree, disjoint surfaces.
- L4 (2026-11-27): Orca restart interrupted T1 follow-up, T2, T3; resumed via send. User: "Trata de mantener los agentes dentro de 7gb de ram y no sobrecalentar la cpu" (Tctl 96 °C) → workers limited to single-thread focused vitest, no Playwright. T1 committed bbc60e6. T3 review: renderer wait assumed bitmap (SwiftShader-only); fix requested.
- L5 (2026-11-27): T3 renderer fix applied (accepts gpu or bitmap); committed de51579. Playwright not run under resource limit; pending V1.
- L6 (2026-11-27): T2 reviewed and committed fa5199d. Seam check: lint OK, typecheck OK, vitest 40 files / 270 tests (maxWorkers=2; Tctl 65→82 °C). V1 dispatched to Codex Terra (gpt-6.1-terra) with temperature gate 85 °C.
- L7 (2026-11-27): V1 (Codex Terra) verdict S1–S4 pass, no confirmed defects. Tctl peaked 97.9 °C during Playwright despite the 85 °C gate (gate only checked before each run). Open: hardware overlay validation, long-run tolerance (unchanged). Scratch /tmp/report-verify.QchJCO removed by coordinator. Push/PR left to the user.
