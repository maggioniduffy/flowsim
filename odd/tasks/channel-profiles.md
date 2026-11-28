# Feature: steady 1D channel profiles + Córdoba Manning catalogue

Objective: let students do the UNC hydrology practical (1D steady gradually-varied flow, Ex1–Ex4) in flowsim, and add a provenance-bearing Manning catalogue from the UNC report. Branch: feat/channel-profiles. Delivery: ask-on-risk, chain strategy stacked-to-main (user, 2026-11-27); forecast ≈ 2000+ authored lines. Runner: vitest (single-threaded, focused files), Playwright one spec at a time; full suite in GitHub Actions.

## Specs

- S1 (T0) User request: "Uso recomendado en flowsim: tomar esos rangos como n de cauce y margen para esos tres tramos, cargados con el mapa de clases que ya existe (src/terrain/manning.ts). Se citaría como \"Grosso Ribero, Olivieri, Viotti (2026), informe UNC, no publicado\". Fuera de esos tramos los valores quedarían marcados \"sin verificar\", como pide el CLAUDE.md." + "Ok eso". Values: report Tablas 2–9 (transcribed in L3).
- S2 (T1) Cross-section geometry: station–elevation sections, bank stations, n breakpoints, reach lengths, rectangular/trapezoidal generators, interpolation at a given spacing preserving breaks; section hydraulics A, P, T, subdivided K, α, β, Sf=(Q/K)², specific energy, specific force.
- S3 (T2) Critical and normal depth, compound-section safe, flags for multiple minima.
- S4 (T3) Standard step single regime; boundaries known WS, normal depth from slope, critical depth; flagged fallbacks.
- S5 (T4) Mixed regime + hydraulic jump by specific force.
- S6 (T5) General user-entered case (no fixed exercise geometry): the user enters geometry (prismatic generator or section table), lengths, slopes, n, discharges and boundaries; case serialises to/from JSON; CSV export of the station table; direct-step worksheet. Regression uses manufactured cases, not exercise fixtures. User: "No te enrosques, la app es general, si necesitan hacer eso, tendran los datos seguro. Que se puedan ingresar en la app".
- S7 (T6) General public UI page, not tied to any course (es first, en), profile chart, station table, CSV download, Arena tokens, one Playwright spec.
- S8 (T7) README + general user guide (worked example with user-entered data), limitations. Not course-specific.
- Verification gate (frozen): see plan/06-channel-profiles.md "Exit criteria".

## Tasks

| ID | Specs | Route | Status | Commit |
|----|-------|-------|--------|--------|
| T0 | S1 | delegated: Codex Sol (role override), parallel with T1 | completa (RED 7 fails → GREEN 14/14 focused; typecheck, eslint) | 1a5b1da |
| T1 | S2 | delegated: Codex Sol (role override), parallel with T0 | completa (RED 28+1 → GREEN 29/29 focused; typecheck, eslint) | see L10 |
| T2 | S3 | delegated: Codex Sol | completa (RED 23 + 2 regressions → GREEN 26/26 focused; typecheck, eslint) | see git log |
| T3 | S4 | delegated: Codex Sol (one worker with T4: dependent); Astra numerical review | completa (RED 18 → GREEN; review fixes RED→GREEN 22/22) | see git log |
| T4 | S5 | delegated: Codex Sol (with T3); Astra numerical review | completa (RED 6 → GREEN; review fixes 8/8) | see git log |
| T5 | S6 | delegated: Codex Sol (parallel with Astra review of T3+T4, disjoint files) | completa (RED 23+3 → GREEN; channel tests 111) | 0597c89 |
| T6 | S7 | delegated: Codex Sol (parallel with T7, disjoint) | completa (3 review rounds, 12 fixes; RED→GREEN; 418 unit; Playwright channel/app/verification pass locally) | see git log |
| T7 | S8 | delegated: Codex Sol (parallel with T6, disjoint) | completa (worked example run via runChannelCase; 71 identifier checks; 118 focused tests) | see git log |

## Log

- L1 (2026-11-27) User request: "Hace un plan para que flowsim pueda reemplazar a HEC-RAS en el practico" / quoted recommendation (S1) / "Ok eso" / "Siempre con /orchestration". Plan approved 2026-11-27.
- L2 Analysis: practical = 1D steady GVF over sections (2026_Clase HEC-RAS.pdf pp. 15–27); flowsim is 2D transient only (src/core/scenario.ts:14-17). Design: Astra spec (dispatch ctx_5bbf730c114a), summarised in plan/06.
- L3 UNC report (Grosso Ribero, Olivieri, Viotti, Córdoba, agosto 2026, unpublished), BaRatinAGE control n ± uncertainty: T2 Suquía cfg1 0.025±0.010, 0.035±0.01, 0.035±0.01; T3 Suquía cfg2 0.025±0.010, 0.04±0.01, 0.04±0.01; T4 Cosquín cfg1 0.03±0.01, 0.04±0.01, 0.04±0.01; T5 Cosquín cfg2 0.05±0.03, 0.04±0.02, 0.03±0.01; T6 San Antonio cfg1 0.05±0.01, 0.03±0.01, 0.1±0.05, 0.1±0.05; T7 San Antonio cfg2 0.05±0.01, 0.05±0.01; T8 San Antonio cfg3 0.04±0.05, 0.07±0.05. Table 9 (BaRatinAGE / piecewise Manning formula): Suquía 0.025/0.03, 0.04/0.015, 0.04/0.017; Cosquín 0.05/0.2, 0.04/0.06, 0.03/0.046; San Antonio 0.005/0.03, 0.03/0.033, 0.1/0.037, 0.1/0.045. Table 9 San Antonio control 1 (0.005) contradicts Table 6 (0.05): flag, do not resolve. No coordinates in report.
- L4 Finding: classManning sets verified = source non-empty (src/terrain/manning.ts:34). T0 must not change that shared behaviour; catalogue sources carry the "sin verificar" wording explicitly.
- L5 (2026-11-27) User answer to chain strategy prompt: "1" → stacked-to-main. Slice plan: PR1 = T0 + phase docs; PR2 = T1–T2; PR3 = T3–T4; PR4 = T5; PR5 = T6–T7 (each based on the previous). Exercise geometry still pending from user.
- L6 (2026-11-27) User: "No te enrosques, la app es general, si necesitan hacer eso, tendran los datos seguro. Que se puedan ingresar en la app". S6 rewritten: user-entered cases, no Ex1–Ex4 fixtures; T5 unblocked.
- L7 T0 reviewed by Opus: 20 controls match L3; Table 9 pairing with Tables 3/5/6 is an inference, documented as sin verificar. Committed 1a5b1da (PR1 slice).
- L8 (2026-11-27) User: "Claro, pensa que es una app para uso publico, general, que los del cursado podranusar, pero es variable no especifica para ellos". S7/S8 reworded: general public tool; no course names, exercise presets or student-only wording in UI or docs.
- L9 (2026-11-27) User: "Todo es para uso publico, lo hecho hasta hoy tambien". Checked tracked files outside plan/ and odd/: no course-specific wording. Open point raised to user: the catalogue publishes values from an unpublished student report (permission to redistribute not confirmed).
- L10 T1 reviewed by Opus (area/perimeter clipping, pressure moment, conveyance split, alpha/beta, channel Froude). Limitation: interpolation needs equal point and roughness counts. Committed as PR2 slice start.
- L11 (2026-11-27) User on redistributing the unpublished report values: "Me lo permiten". Option 1 kept: catalogue stays with the citation; open point from L9 closed.
- L12 T3+T4 worker: RED 18 + 6 → GREEN 18/18 profile, 6/6 jump; npm test 358/358 (47 files); typecheck, eslint. Uncommitted pending Astra numerical review.
- L13 Astra review (ctx_df30e9ba489e): S4 and S5 pass with fixes. (1) high: subcritical admissibility by global energy minimum, wrong branch on compound sections (profile.ts:204,333; jump.ts:66); (2) high: mixed solver throws on mild-to-steep with normal boundaries instead of marching from the control (jump.ts:172); (3) medium: endpoint exact force match discarded (jump.ts:90). Repros /tmp/tmp.Z51SeqZv1V. Fixes sent to the T3+T4 worker.
- L14 Review fixes landed (new controlled mixed status). Seam check by Opus: typecheck OK, lint OK, npm test 50 files 390/390.
- L15 Commits: T0 1a5b1da, T1 12b1ed7, T2 bcb4920, T3+T4 fbe4d2a, T5 0597c89 (T3+T4/T5 rebuilt with commit-tree so the intermediate index.ts typechecks; final tree unchanged). Follow-up for T6: CSV comment labels are English-only and the notice Spanish-only.
- L16 (2026-11-27) User asked: "Usa /design-taste-frontend-v2-experimental /design-taste-frontend para chequear UI". App-screen inspector: 1 FAIL + 2 WARN all from the shared Arena frame (kept, host design wins). Fixes 1-8 sent to T6. Layout prompt answered "1." -> two columns from 800 px (form left, results right and sticky), stacked on phone.
- L17 T6 closed after three coordinator review rounds (fixes 1-12, incl. two-column layout). Seam: typecheck OK, lint OK, npm test 417/418 with one timeout in tests/verification.test.ts (pre-existing 2D runner, 6.4 s under load vs 5 s limit; passes alone in 2.8 s). Playwright e2e/channel, app, verification specs pass one at a time locally. Open: CI run (branch not pushed).
- L18 (2026-11-27) User: "Si, hacelo". Pushed stack and opened stacked PRs to main: #21 (01-manning, 1a5b1da), #22 (02-sections, 12b1ed7+bcb4920), #23 (03-profiles, fbe4d2a), #24 (04-case, 0597c89), #25 (05-ui, 5f8df8d+e8b6731+this log). All but #21 exceed 400 lines; size:exception requested in each PR body (one cohesive unit with its tests).
