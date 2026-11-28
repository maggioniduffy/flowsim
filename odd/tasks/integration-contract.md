# integration-contract — Phase 5 (flowsim side)

Objective: npm core package + versioned scenario/result JSON schemas for clima-ideas. Branch `maggioniduffy/phase-5`.
Delivery: ask-on-risk (forecast ~900 authored lines). Runner: vitest (`npx vitest run <file>`); lint `npm run lint`; types `npm run typecheck`.

## Specs

- **S1 Package.** From `plan/05-integration.md` task 1: "Publish the solver core as an npm package (name to be agreed; scope and registry decided with the user). Contents: core types, CPU solver, GPU solver, scenario/result schemas. No UI." User decision (L2): name `@maggioniduffy/flowsim`; make it publish-ready (build, `exports`, `npm pack` check) but do **not** publish.
- **S2 Scenario schema.** Task 2: "**Scenario JSON** schema (versioned, JSON Schema file): grid, terrain reference, Manning, storm (hyetograph; later IDF/TR-55 from clima-ideas), BCs, output request, provenance (source and period of every input)." User decision (L2): new version 1 adds BCs, output points and per-input provenance; version 0 files are still accepted and upgraded on read; one JSON Schema file per version.
- **S3 Result schema.** Task 3: "**Result JSON** schema: metadata (solver version, backend CPU/GPU, commit, verification report version), envelopes, point series, snapshots (binary side files), and the verification status flag (`\"sin verificar para sitios reales\"` until an observed event exists)."
- **S4 Validation.** Exit criterion: "Schemas published with examples and validation tests." User decision (L2): ajv as a devDependency used only in tests; the runtime keeps the hand-written parser; tests prove that parser and schema agree on every example.
- **S5 Out of scope here.** Task 4 / exit criterion 2 ("A clima-ideas-side proof of concept consumes the package (in that repo)") happens in clima-ideas, after the contract is agreed. It stays open.
- Project rules that apply: nothing invented (unchecked values are marked "sin verificar"); every displayed number carries its source and period ("caso sintético" for analytic cases); code and docs in English.

## Tasks

| ID | Specs | Route | Status | Commit / evidence |
|----|-------|-------|--------|-------------------|
| T0 | S4 | inline (glue: ajv devDep, this doc, plan state) | done | — |
| T1 | S2, S4 | delegated: Codex Sol via Orca (role override; parallel with T2, disjoint surfaces) | done | c9eea31; verifier fix: parser-only examples pinned; parent rerun 106/106 focused |
| T2 | S3, S4 | delegated: Codex Sol via Orca (role override; parallel with T1) | done | 00fec21; verifier fixes: RED→GREEN 16/16 (parent rerun 16/16) |
| T3 | S1 | delegated: Codex Sol via Orca (after T1+T2) | done | b8350c7; Terra verifier ctx_8378a52147e0 PASS all 6 checks |
| T4 | S1–S5 | inline: plan/README state | done | docs commit |
| T5 | S1–S5, L11 | inline: docs/clima-ideas-handoff.md | done | docs commit |

Risk: T1/T2 item 3 (new public contract; v0 parsing touched). T3 items 3 and 5 (exports, build). Each gets an independent Codex Terra verifier.

## Log

- **L1 (2026-11-28, user request):** "Implement Phase 5 of the plan (integration)\n\nYou may want to refresh main first"
- **L2 (2026-11-28, user answers):** package "@maggioniduffy/flowsim (Recommended)"; scenario schema "v1 + keep reading v0 (Recommended)"; validator "ajv as devDependency (Recommended)". The plan was approved.
- **L3:** main refreshed (origin/main = HEAD = de560aa). T0 done: `ajv@^8.20.0` added as a devDependency; plan.md phase 5 set to "en curso".
- **L4:** T1 asked to extend its surface: tsc needs a "boundary" key in viewerStrings (src/ui/i18n.ts, es "Condición de borde" / en "Boundary condition"). Parent authorized only those two entries.
- **L5:** T1 and T2 were reported done. Parent reviewed: the T1 change to the existing test (invalid version 1→2) is legitimate. A Terra read-only verifier (structworker_94d16437) and the T3 writer started in parallel. The running count is already above 400 authored lines, so the chain strategy is asked before the first commit.
- **L6 (user):** chain strategy "feature-branch-chain (Recommended)". One commit per task on maggioniduffy/phase-5; commits happen after each task is verified.
- **L7:** Verifier ctx_0d25dad5584f failed T1/T2. Decision: cross-field invariants (increasing times, t_s < durationS, unique point ids, inflow start < end) cannot be expressed in JSON Schema; the schema is structural, the parser is normative, and parser-only examples are pinned in the tests (sent to T1). Real gaps sent to T2: default points from scenario.output.points, blank provenance source or period becomes "sin verificar", and no import of verification/types (the T3 rootDir conflict; T3 was denied editing export.ts to avoid a collision).
- **L8:** T1 committed c9eea31 (package.json and lock staged with the ajv change only, built from HEAD in scratch). T2 committed 00fec21. Verifier check 4 (v0 regression vs HEAD) passed earlier; the fixes changed no runtime behavior except the two RED-tested T2 rules. T3 was told that export.ts landed.
- **L9 (user, 2026-11-28):** on whether cross-field rules can be checked with code: "Can't you check it with code?" → chose "Way 1": the package code is the validator (parseScenario plus a non-throwing validateScenario); the README tells consumers to validate through the package, with the schema file for structure and documentation. S4 extended accordingly.
- **L10:** validateScenario committed (T1b). RED 9 fails → GREEN 107 focused; parent reran tests.
- **L11 (user, 2026-11-28):** "When done give me hand-off for clima-ideas so it now what changed from what it may expect and how to use the package properly" → planned as T5: docs/clima-ideas-handoff.md (what changed versus what clima-ideas may expect, plus correct package usage), written after T3 is verified and the full checks pass.
- **L12:** The parent's full suite: 510/514. Four regressions come from T1. (a) parseScenario output (ScenarioV1 with sourceVersion) is not valid input: structuredClone or JSON round-trip of DEMO_SCENARIO fails with "sourceVersion is unknown" (tests/scenario-glo30-provider.test.ts, tests/results-load.test.ts demo + glo30). (b) tests/results-load.test.ts:18 still expects version 1 to be rejected. Decision: parse output must round-trip; v1 accepts optional sourceVersion (0|1, preserved); the unknown-version message becomes "version must be 0 or 1". Sent to the T1 worker. Lint, tsc, build and build:lib are OK.
- **L13:** Round-trip fix 620534d (RED 9 → GREEN 131 focused). Parent full checks: lint OK, typecheck OK, vitest 519/519, build OK, build:lib OK. Differential: neuquen-basin v0, CPU, --until 300 on base de560aa vs branch: reports identical except generatedAt, commit, file paths and wallSeconds. Not run: Playwright e2e (CI) and GLO-30 scenarios (download; CI). T4/T5 done. Open: clima-ideas PoC (S5), npm publish (owner), push/PR (owner).
