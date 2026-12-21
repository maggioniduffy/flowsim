/// <reference types="@webgpu/types" preserve="true" />

export * from "./core/grid.js";
export * from "./core/scenario.js";
export * from "./core/hyetograph.js";
export type { Solver } from "./core/solver.js";

export { ReferenceSolver } from "./cpu/reference-solver.js";
export { GpuSolver } from "./gpu/solver.js";
export { initGpu, type GpuInitResult, type GpuFailureReason } from "./gpu/device.js";

export { parseScenario, validateScenario, type ScenarioV0, type ScenarioV1, type OutputPoint } from "./scenario/schema.js";
export { buildScenario, type BuiltScenario, type Loader, type ProvenanceEntry } from "./scenario/build.js";
export { simulate, type Frame, type RunResult, type SimulateOptions } from "./results/simulate.js";
export { exportResult, readSideFile, type ExportedOutlet, type ResultExportMetadata, type SideFileRef } from "./results/export.js";
export { pointSeries } from "./results/sample.js";

export { default as scenarioSchemaV0 } from "../schemas/scenario.v0.schema.json";
export { default as scenarioSchemaV1 } from "../schemas/scenario.v1.schema.json";
export { default as resultSchemaV1 } from "../schemas/result.v1.schema.json";
