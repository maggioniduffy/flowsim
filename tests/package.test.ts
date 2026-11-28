import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const timeout = 60_000;
let workspace: string;

function run(command: string, args: string[]) {
  return execFileSync(command, args, {
    cwd: workspace, encoding: "utf8", timeout,
    env: { ...process.env, npm_config_cache: join(workspace, "npm-cache") },
  });
}

beforeAll(() => {
  workspace = mkdtempSync(join(tmpdir(), "flowsim-package-"));
  for (const name of ["src", "schemas", "tests", "package.json", "LICENSE", "README.md",
    "tsconfig.json", "tsconfig.lib.json", "vite.lib.config.ts"]) {
    cpSync(join(root, name), join(workspace, name), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(workspace, "node_modules"), "junction");
  run("npm", ["run", "build:lib"]);
}, timeout);

afterAll(() => {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
});

test("packs the solver, declarations and schemas without UI sources or tests", () => {
  const [pack] = JSON.parse(run("npm", ["pack", "--dry-run", "--json"])) as {
    files: { path: string }[];
  }[];
  const paths = pack.files.map(({ path }) => path);
  expect(paths).toEqual(expect.arrayContaining([
    "LICENSE",
    "README.md",
    "dist-lib/index.js",
    "dist-lib/index.d.ts",
    "schemas/examples/scenario-v1-minimal.json",
    "schemas/scenario.v0.schema.json",
    "schemas/scenario.v1.schema.json",
    "schemas/result.v1.schema.json",
  ]));
  expect(paths.filter((path) => !/^(dist-lib\/|schemas\/|LICENSE$|README\.md$|package\.json$)/.test(path))).toEqual([]);
}, timeout);

test("loads the public ESM exports and parses the scenario example in Node", () => {
  run(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import * as flowsim from "@maggioniduffy/flowsim";
    import scenarioV1 from "@maggioniduffy/flowsim/schemas/scenario.v1.schema.json" with { type: "json" };

    for (const name of [
      "createState", "totalVolume", "normalizeOptions", "parseHyetograph", "hyetographToRain",
      "totalDepthMm", "ReferenceSolver", "GpuSolver", "initGpu", "parseScenario", "validateScenario",
      "buildScenario", "simulate", "exportResult", "readSideFile", "pointSeries"
    ]) assert.equal(typeof flowsim[name], "function", name);
    assert.equal(typeof flowsim.scenarioSchemaV0, "object");
    assert.deepEqual(flowsim.scenarioSchemaV1, scenarioV1);
    assert.equal(typeof flowsim.resultSchemaV1, "object");

    const example = JSON.parse(readFileSync("schemas/examples/scenario-v1-minimal.json", "utf8"));
    const parsed = flowsim.parseScenario(example);
    assert.equal(parsed.version, 1);
    assert.deepEqual(flowsim.validateScenario(example), { ok: true, scenario: parsed });

    const invalid = JSON.parse(readFileSync("schemas/examples/scenario-parser-only-output-time-order.json", "utf8"));
    assert.deepEqual(flowsim.validateScenario(invalid), {
      ok: false,
      errors: [{ path: "output.times_s[1]", message: "output.times_s[1] must increase" }],
    });
  `]);
}, timeout);

test("resolves the public declarations in a strict ESM TypeScript consumer", () => {
  writeFileSync(join(workspace, "consumer.mts"), `
    import { exportResult, GpuSolver, simulate, validateScenario } from "@maggioniduffy/flowsim";
    import type { Boundary, BuiltScenario, Grid, ProvenanceEntry, RunResult,
      ScenarioV0, ScenarioV1, SolverOptions } from "@maggioniduffy/flowsim";

    export function check(
      scenario: ScenarioV0 | ScenarioV1, built: BuiltScenario,
      device: GPUDevice, metadata: Parameters<typeof exportResult>[2],
    ) {
      const validated = validateScenario(scenario);
      if (!validated.ok) throw new Error(validated.errors[0].message);
      const parsed: ScenarioV1 = validated.scenario;
      const grid: Grid = built.grid;
      const options: SolverOptions = built.options;
      const boundaries: Boundary | undefined = options.boundaries?.left;
      const provenance: ProvenanceEntry[] = built.provenance;
      const solver = GpuSolver.create(device, grid, built.state, options);
      const result: Promise<RunResult> = simulate(built, { backend: "gpu", device, snapshotIntervalS: 1 });
      return { parsed, solver, boundaries, provenance, output: result.then(run => exportResult(built, run, metadata)) };
    }
  `);
  run(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit", "--strict",
    "--module", "nodenext", "--resolveJsonModule", "consumer.mts"]);
}, timeout);
