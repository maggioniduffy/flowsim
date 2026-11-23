# Phase 5 — Integration contract (clima-ideas)

State: **pendiente** — nothing is integrated until phase 2 passes.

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

## Exit criteria

- Schemas published with examples and validation tests.
- A clima-ideas-side proof of concept consumes the package (in that repo).
