import type { State } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { basinCase } from "./basins";
import { waveCase } from "./waves";
import {
  caseIds,
  caseMetadata,
  type Backend,
  type CaseDefinition,
  type CaseId,
  type Order,
  type Profile,
  type VerificationMode,
  type VerificationReport,
  type VerificationResult,
} from "./types";

export { caseMetadata } from "./types";

export interface VerificationOptions {
  backend: Backend;
  order: Order;
  mode: VerificationMode;
  commitSha: string;
  device?: GPUDevice;
  cases?: readonly CaseId[];
  date?: string;
}

const waveWidths = { fast: [64, 128, 256], full: [256, 512, 1024] };
const backends: Backend[] = ["cpu", "gpu"];
const orders: Order[] = [1, 2];

function definitions(id: CaseId, mode: VerificationMode): CaseDefinition[] {
  if (id === "ritter" || id === "stoker")
    return waveWidths[mode].map((nx) => waveCase(id, nx));
  return [basinCase(id, mode === "full")];
}

function copyState(state: State): State {
  return {
    z: state.z.slice(),
    h: state.h.slice(),
    hu: state.hu.slice(),
    hv: state.hv.slice(),
  };
}

interface SamplingSolver {
  readonly time: number;
  step(dt: number): void | Promise<void>;
  advance(duration: number): void | Promise<void>;
}

async function collectSamples(
  definition: CaseDefinition,
  solver: SamplingSolver,
  readState: () => State | Promise<State>,
): Promise<State[]> {
  const samples: State[] = [];
  const fixed = definition.fixedSteps;
  if (fixed) {
    for (let step = 0; step < fixed.count; step++) await solver.step(fixed.dt);
    samples.push(await readState());
  } else {
    for (const time of definition.times) {
      await solver.advance(time - solver.time);
      samples.push(await readState());
    }
  }
  const size = definition.grid.nx * definition.grid.ny;
  for (const sample of samples) {
    for (const values of Object.values(sample)) {
      if (values.length !== size || !values.every(Number.isFinite))
        throw new Error("Non-finite or incomplete solver state");
    }
    if (sample.h.some((depth) => depth < 0))
      throw new Error("Negative depth in solver state");
  }
  return samples;
}

async function solve(
  definition: CaseDefinition,
  { backend, order, device }: VerificationOptions,
): Promise<State[]> {
  const initial = copyState(definition.initial);
  const options = { ...definition.options, order, gravity: 9.81, cfl: 0.4, manning: 0 };
  if (backend === "cpu") {
    const solver = new ReferenceSolver(definition.grid, initial, options);
    return collectSamples(definition, solver, () => copyState(solver.state()));
  }
  if (!device) throw new Error("WebGPU device unavailable");
  const { GpuSolver } = await import("../src/gpu/solver");
  const solver = await GpuSolver.create(device, definition.grid, initial, options);
  device.pushErrorScope("validation");
  try {
    return await collectSamples(definition, solver, () => solver.readState())
      .finally(async () => {
        const error = await device.popErrorScope();
        if (error) throw new Error(error.message);
      });
  } finally {
    solver.destroy();
  }
}

function validProfile(profile: Profile): boolean {
  const { x, numeric, analytic } = profile;
  return x.length > 0 &&
    [x, numeric, analytic].every(
      (values) => values.length === x.length && values.every(Number.isFinite),
    );
}

async function runResolution(
  definition: CaseDefinition,
  options: VerificationOptions,
  acceptanceResolution: boolean,
): Promise<VerificationResult> {
  const { backend, order } = options;
  const result = {
    case: definition.id,
    backend,
    order,
    resolution: definition.grid,
    times: definition.times,
    fixedSteps: definition.fixedSteps,
    acceptanceResolution,
    convergenceRate: null,
  };
  try {
    const evaluation = definition.evaluate(await solve(definition, options), backend);
    const metrics = evaluation.metrics.map((metric) => {
      const value = Number.isFinite(metric.value) ? metric.value : null;
      if (!Number.isFinite(metric.tolerance) || metric.tolerance < 0)
        throw new Error(`Invalid tolerance for ${metric.id}`);
      return { ...metric, value, pass: value !== null && value >= 0 && value <= metric.tolerance };
    });
    const profile = validProfile(evaluation.profile) ? evaluation.profile : null;
    return {
      ...result,
      metrics,
      profile,
      pass: profile !== null && metrics.length > 0 && metrics.every((metric) => metric.pass),
    };
  } catch (error) {
    return {
      ...result,
      metrics: [],
      profile: null,
      pass: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

function summarize(
  mode: VerificationMode,
  commitSha: string,
  date: string,
  results: VerificationResult[],
): VerificationReport {
  const pass = results.some((result) => result.acceptanceResolution) &&
    results.every(({ error, ...result }) =>
      !error && (result.acceptanceResolution
        ? result.pass
        : result.profile !== null &&
          result.metrics.length > 0 &&
          result.metrics.every(
            ({ value }) => value !== null && Number.isFinite(value) && value >= 0,
          )),
    );
  const complete = mode === "full" && backends.every((backend) =>
    orders.every((order) =>
      caseIds.every((id) =>
        definitions(id, mode).every(({ grid }, index, all) =>
          results.some((result) =>
            result.backend === backend && result.order === order &&
            result.case === id &&
            result.resolution.nx === grid.nx && result.resolution.ny === grid.ny &&
            result.resolution.dx === grid.dx && result.resolution.dy === grid.dy &&
            result.acceptanceResolution === (index === all.length - 1),
          ),
        ),
      ),
    ),
  );
  return {
    schemaVersion: 1,
    commitSha,
    date,
    mode,
    sources: caseMetadata,
    results,
    pass,
    gatePassed: pass && complete,
  };
}

export async function runVerification(options: VerificationOptions): Promise<VerificationReport> {
  const results: VerificationResult[] = [];
  for (const id of new Set(options.cases ?? caseIds)) {
    const cases = definitions(id, options.mode);
    let previousError: number | null = null;
    for (const [index, definition] of cases.entries()) {
      const result = await runResolution(definition, options, index === cases.length - 1);
      if (id === "ritter" || id === "stoker") {
        const error = result.metrics[0]?.value ?? null;
        if (previousError !== null && previousError > 0 && error !== null && error > 0) {
          result.convergenceRate = Math.log2(previousError) - Math.log2(error);
        }
        previousError = error;
      }
      results.push(result);
    }
  }
  return summarize(options.mode, options.commitSha, options.date ?? new Date().toISOString(), results);
}

export function mergeVerificationReports(reports: readonly VerificationReport[]): VerificationReport {
  const first = reports[0];
  if (!first) throw new Error("At least one verification report is required");
  const results: VerificationResult[] = [];
  let date = first.date;
  for (const report of reports) {
    if (report.mode !== first.mode || report.commitSha !== first.commitSha)
      throw new Error("Verification reports must use the same mode and commit");
    if (report.date > date) date = report.date;
    results.push(...report.results);
  }
  return summarize(first.mode, first.commitSha, date, results);
}
