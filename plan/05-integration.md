# Phase 5 — Integration contract (clima-ideas)

State: **completa** on the flowsim side (2026-11-28). Open: the clima-ideas proof of concept (exit criterion 2) and npm publication (owner's decision). Tracking: `odd/tasks/integration-contract.md`. Hand-off: [docs/clima-ideas-handoff.md](../docs/clima-ideas-handoff.md).

## Tasks

1. Publish the solver core as an npm package (name to be agreed; scope and
   registry decided with the user). Contents: core types, CPU solver, GPU
   solver, scenario/result schemas. No UI.
2. **Scenario JSON** schema (versioned, JSON Schema file): grid, terrain
   reference, Manning, storm (hyetograph; later IDF/TR-55 from clima-ideas),
   BCs, output request, provenance (source and period of every input).
3. **Result JSON** schema: metadata (solver version, backend CPU/GPU,
   commit, verification report version), envelopes, point series,
   snapshots (binary side files), and the verification status flag
   (`"sin verificar para sitios reales"` until an observed event exists).
4. Integration target: debris-catchments panel of
   `maggioniduffy/clima-ideas`. Work there happens in that repository, in
   its own plan, after this contract is agreed.

## Outcome (2026-11-28)

- Task 1: done. `@maggioniduffy/flowsim`, built with `npm run build:lib` to `dist-lib/`, UI-free, publish-ready, **not published**.
- Task 2: done. `schemas/scenario.v1.schema.json` (plus v0). `parseScenario` / `validateScenario` are the normative validators; the schema files are structural.
- Task 3: done. `schemas/result.v1.schema.json` and `exportResult` / `readSideFile`.
- Task 4: open, in clima-ideas, from the hand-off document.

## Exit criteria

- Schemas published with examples and validation tests. **Met** (`schemas/examples/`, `tests/scenario-schema.test.ts`, `tests/result-export.test.ts`, `tests/package.test.ts`).
- A clima-ideas-side proof of concept consumes the package (in that repo). **Open.**
