# Outlet drainage and outlet snap

Objective: subcritical flow drains through the catchment outlet (issue #32); opt-in outlet snap (issue #33); general-use fix, not clima-ideas-only.
Branch: `maggioniduffy/System-fixes`. Delivery: `ask-on-risk`. Runner: vitest (`npm test`), Playwright (`npm run e2e -- --trace off`) for GPU checks.

## Specs

- **S1 (issue #32, reproduce first).** "Reproduce it with a failing test before proposing a fix." Then "Recommend one, with its trade-offs, before implementing." Options: "A. Slope the drain downward: z = z_outlet - slope * dx * k, as an option with a documented default." / "B. Use a normal-depth or critical-depth condition at the open edge instead of zero gradient."
- **S2 (#32 acceptance).** "Regression test: a subcritical channel drains after the rain ends."
- **S3 (#32 acceptance).** "Regression test: a longer drain does not change the outlet depth beyond a stated tolerance."
- **S4 (#32 acceptance).** "Cover all four grid edges, and an outlet that is already on the edge (no drain cells)."
- **S5 (#32 acceptance).** "CPU and GPU use the same outlet condition and agree within the existing tolerance."
- **S6 (#32 acceptance).** "Active catchment cells keep their bed elevation; mass stays conserved."
- **S7 (#32 acceptance).** "The exported result records which outlet condition (and slope) was used."
- **S8 (#32 acceptance).** "README and schema are updated, and the changelog states that depths near outlets will change."
- **S9 (issue #33).** "An opt-in snap with a maximum distance that reports the original point, the used point and the distance. Keep the current error as the default." Downstream: "It detects the snap case by the exact error message, so keep that message stable or add an error code."
- **S10.** "Not solve it to be used only in clima-ideas, solve it for general use and investigate other possible errors and improvements"
- **S11.** "Do not publish a release without my approval." / "Tell me which version ships the fix so those workarounds can be removed."
- **S12 (decision 2026-12-20).** Fix = "A+B normal depth": slope the drain cells at slope S, and set the open edge to normal depth at the same S (Manning with the local n). Critical depth is an explicit alternative; zero-gradient `outflow` stays available unchanged.
- **S13 (decision).** Default S "From the DEM": mean bed slope of the cells just upstream of the outlet, with a documented minimum; flat or adverse ground falls back to critical depth and the export says so; overridable in the scenario. Constants marked sin verificar.
- **S14 (decision, #33).** Snap "Yes, as described": opt-in `terrain.outlet.snap.maxDistance` (m) to the nearest active cell centre that can drain to the edge, deterministic ties; export records original point, used point, distance. Default unchanged: same message `Outlet must lie inside the catchment`, plus stable code `OUTLET_OUTSIDE_CATCHMENT`.
- **S15 (decision "All").** Also fix: (a) same-edge user boundary silently replacing the outlet edge (reject with a coded error); (b) drain leaking into non-outlet active cells through its side faces (block those faces); (c) automatic outlet choice considers hole boundaries and shares one outlet across disconnected pieces (only exterior-connected cells; report undrained pieces).

## Tasks

| ID | Specs | Route | Status | Commit / evidence |
|----|-------|-------|--------|-------------------|
| T0 | S1 | inline: GitHub issues #32, #33; this document | done | issues created 2026-12-20 |
| T1 | S1–S4 | delegated: Codex via Orca (role override), RED reproduction tests only; dispatch ctx_1544b91a97c1 | done (RED) | tests/outlet-drainage.test.ts: 12 failed, 1 passed (bed + mass guard); uncommitted |
| T2 | S10 | delegated: Codex via Orca, read-only investigation (parallel with T1); dispatch ctx_3f9e5120a80d | running | — |
| T3 | S1, S12–S15 | inline: recommendation and user decisions | done | L4 |
| T4 | S2, S4, S5, S6, S12 | delegated: Codex via Orca, parallel with T5 (writer reason: parallel units, disjoint surfaces) — edge condition in CPU + GPU | done (CPU GREEN; GPU e2e pending T6) | RED 21 → GREEN 41 focused; report /tmp/tmp.Ff7bngmCAv/t4-report.md |
| T5 | S3, S6–S9, S12–S15 | delegated: Codex via Orca, parallel with T4 — drain slope, DEM slope, outlet choice, snap, build/schema/export, README, CHANGELOG | done | 157 focused GREEN; d.ts fix ctx_1cde17902a06 (package tests 3/3) |
| T6 | S2–S9 | inline seam: full vitest + GPU Playwright spec (capped), then independent verifier (Risk item 3: public Boundary type, schema, export) | pending | — |
| T7 | S11 | inline: issue comments; version proposal; no release without approval | pending | — |

## Log

- L1 (2026-12-20, user request, verbatim excerpt): "Track and fix this bug in flowsim. First create an issue (or the repo's usual task document) with the evidence below. Then reproduce it with a failing test before proposing a fix. Do not publish a release without my approval." … "Not solve it to be used only in clima-ideas, solve it for general use and investigate other possible errors and improvements" … "/orchestration". Full evidence and criteria are in issues #32 and #33.
- L2 (2026-12-20): code map. `openOutlet` (src/terrain/outlet.ts) BFS-opens inactive cells to the nearest grid edge and sets them to the outlet bed. `buildScenario` (src/scenario/build.ts:82) makes the whole outlet edge `outflow`. Outflow ghost = interior cell copy with same bed (reference-solver.ts:131, second-order.ts:141, gpu/common.wgsl). Note: with the outlet already on the edge there are no drain cells, but the zero-gradient ghost still holds still water, so option A alone cannot fix that case.
- L3 (2026-12-20): T1 RED observed. Synthetic 6-cell channel, 0.1% bed slope, rain 0.05 mm/s for 1800 s, 7200 s tail. Outlet depth peak/end (m), order 1 / order 2: one drain cell, every edge 0.1106/0.1101 and 0.1081/0.1075; outlet on the edge (no drain) 0.1320/0.0902 and 0.1338/0.1282; four drain cells 0.0799/0.0776 and 0.0842/0.0770. Short vs long drain end-depth difference 0.0325 and 0.0304 m (> 5 mm tolerance). Bed preserved and mass balanced to 1e-9. User capped resources: tests run under systemd-run MemoryMax=1500M CPUQuota=200%, nice 19, single vitest worker, no Playwright/build.
- L4 (2026-12-20, user decisions): outlet fix "A+B normal depth (Recommended)"; default S "From the DEM (Recommended)"; snap "Yes, as described (Recommended)"; extra defects "All". T2 report: scratch t2-report.md (summarised in issue #32 comment).
- L5 (2026-12-20): shared contract fixed before parallel dispatch, see T4/T5 specs: `Boundary` gains `{ type: "normalDepth"; start; end; slope }` and `{ type: "criticalDepth"; start; end }` (segment [start,end), rest of edge wall). Forecast ~900 authored lines → over 400; delivery strategy question pending before the first commit.
- L6 (2026-12-20, user decision): delivery strategy `ask-on-risk`, chain strategy "stacked-to-main". Planned slices: (1) T4 solver edge condition CPU+GPU; (2) T5 outlet, snap, schema, export + regression tests; (3) docs/CHANGELOG. Push/PR only with user go-ahead.
- L7 (2026-12-20): contract addition at T5 request: `outflow` gains optional `start`/`end` (both or neither; whole edge when omitted). Sent to T4.
- L8 (2026-12-20): T6 seam. Full vitest (capped, 2 workers): 591 passed, 1 failed (tests/package.test.ts consumer typecheck: export.d.ts emits `import("..").Edge`, TS2307) → sent back to T5. typecheck 0, lint 0. Playwright e2e/solver.spec.ts with FLOWSIM_REQUIRE_WEBGPU=1: 3 passed, 5 failed "Instance dropped"/"valid external Instance reference no longer exists"; the base commit (git archive HEAD in scratch) fails the same 5 identically, with and without the cgroup cap → local WebGPU environment fault, S5 GPU agreement not verified locally.
- L9 (2026-12-20, user): "run the GPU check in GitHub Actions". Committed three work units: 59fbf72 feat(solver) (347 lines), 3f00044 fix(outlet) (674 lines; one coherent behaviour with schema/export/tests, above the 400 heuristic), a072b8d docs (122). Pushed branch maggioniduffy/System-fixes (no PR); CI run 50701212198 runs Playwright with FLOWSIM_REQUIRE_WEBGPU=1 (SwiftShader). V1 verifier ctx_5b726943ab62 running on the same tree.
- L10 (2026-12-20): V1 ctx_5b726943ab62: S1–S9, S12–S15 pass; S5 GPU execution and S11 not verifiable; S10 FAIL: legacy n = 0 scenario with sloping DEM throws "normalDepth requires positive Manning n". Advisory: near-dry critical ghost vs HLLC 2c bound; test gap: no default-build drainage regression. Sent to T5 worker as T8.
- L11 (2026-12-20): T8 fixes (ctx_9616e8dd6278): implicit outlet with n = 0 → criticalDepth + conditionFallback "zero-manning"; explicit normalDepth with n = 0 → RangeError code OUTLET_ZERO_MANNING; default buildScenario drainage regression; open-boundary speed factor 4/3 → 2 (global, conservative; follow-up issue for a localized bound). Parent rerun: vitest 597/597 (capped), RED→GREEN per worker report /tmp/tmp.NB6t0MS8jv/report.md.
