import { fileStem } from "./file-name";
import {
  HydroCaseRangeError, HydroRunRangeError, hydrographCsv, hydroSummaryCsv, parseHydroCase, runHydroCase,
  serializeHydroCase, type HydroCaseV0, type HydroRunResult, type HydroCaseErrorCode, type HydroCsvLanguage,
} from "../hydro";

export const MAX_HYDRO_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_HYDRO_RUNS = 4;
export type HydroIssueCode = HydroCaseErrorCode | HydroRunRangeError["code"]
  | "HYDRO_FILE_SIZE" | "HYDRO_FILE" | "HYDRO_RUN" | "HYDRO_COMPARISON_LIMIT";
export interface HydroIssue { code: HydroIssueCode; path: string }
export type HydroSolveOutcome = HydroRunResult[] | { issue: HydroIssue };
export type HydroSolve = (
  input: HydroCaseV0, scenarioIds: readonly string[], signal: AbortSignal,
) => HydroSolveOutcome | Promise<HydroSolveOutcome>;

interface RunSnapshot { caseData: HydroCaseV0; runs: readonly HydroRunResult[] }
interface HydroState {
  running: boolean;
  outdated: boolean;
  result?: RunSnapshot;
  issue?: HydroIssue;
  issueOrigin?: "file" | "draft";
}

export function hydroIssue(error: unknown): HydroIssue {
  if (error instanceof HydroCaseRangeError) return { code: error.code, path: error.path };
  if (error instanceof HydroRunRangeError) {
    return { code: error.code, path: error.code === "HYDRO_STEP_LIMIT" ? "control.timeStepMinutes" : "$" };
  }
  return { code: "HYDRO_RUN", path: "$" };
}

export function solveHydrology(input: HydroCaseV0, scenarioIds: readonly string[]): HydroRunResult[] {
  return [runHydroCase(input), ...scenarioIds.map(id => runHydroCase(input, id))];
}

export function createHydroController(solve: HydroSolve = solveHydrology) {
  let state: HydroState = { running: false, outdated: false };
  let active: AbortController | undefined;
  const listeners = new Set<(state: HydroState) => void>();

  function publish(update: Partial<HydroState>): void {
    state = { ...state, ...update };
    for (const listener of listeners) listener(state);
  }

  function stop(): void {
    active?.abort();
    active = undefined;
  }

  function edit(): void {
    stop();
    publish({ running: false, outdated: Boolean(state.result), issue: undefined, issueOrigin: undefined });
  }

  function reportFile(code: "HYDRO_FILE_SIZE" | "HYDRO_FILE"): void {
    publish({ issue: { code, path: "$" }, issueOrigin: "file" });
  }

  return {
    get state() { return state; },
    subscribe(listener: (next: HydroState) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    edit,
    reportFile,
    cancel() {
      stop();
      publish({ running: false });
    },
    load(text: string): HydroCaseV0 | undefined {
      if (new TextEncoder().encode(text).byteLength > MAX_HYDRO_FILE_BYTES) {
        reportFile("HYDRO_FILE_SIZE");
        return;
      }
      try {
        const parsed = parseHydroCase(text);
        edit();
        return parsed;
      } catch (error) {
        publish({ issue: hydroIssue(error), issueOrigin: "file" });
      }
    },
    save(input: unknown) {
      try {
        const parsed = parseHydroCase(input);
        return { name: `${fileStem(parsed.name, "hydrology")}.json`, content: serializeHydroCase(parsed) };
      } catch (error) {
        publish({ issue: hydroIssue(error), issueOrigin: "draft" });
      }
    },
    async run(input: unknown, scenarioIds: readonly string[]): Promise<void> {
      stop();
      let parsed: HydroCaseV0;
      const ids = [...new Set(scenarioIds)];
      try {
        parsed = parseHydroCase(input);
      } catch (error) {
        publish({ running: false, issue: hydroIssue(error), issueOrigin: "draft", outdated: Boolean(state.result) });
        return;
      }
      if (ids.length >= MAX_HYDRO_RUNS) {
        publish({ running: false, issue: { code: "HYDRO_COMPARISON_LIMIT", path: "scenarios" },
          issueOrigin: "draft", outdated: Boolean(state.result) });
        return;
      }
      const task = new AbortController();
      active = task;
      publish({ running: true, issue: undefined, issueOrigin: undefined });
      try {
        const outcome = await solve(parsed, ids, task.signal);
        if (active !== task) return;
        if ("issue" in outcome) publish({ running: false, issue: outcome.issue, issueOrigin: "draft" });
        else publish({ running: false, result: { caseData: parsed, runs: outcome }, outdated: false });
      } catch (error) {
        if (active === task) publish({ running: false, issue: hydroIssue(error), issueOrigin: "draft" });
      } finally {
        if (active === task) active = undefined;
      }
    },
    hydrograph(index: number, language: HydroCsvLanguage) {
      const result = state.result;
      const run = result?.runs[index];
      if (result && run) return {
        name: `${fileStem(result.caseData.name, "hydrology")}-${run.scenario ? fileStem(run.scenario.name, "hydrology") : "base"}-hydrograph.csv`,
        content: hydrographCsv(result.caseData, run, language),
      };
    },
    summary(language: HydroCsvLanguage) {
      const result = state.result;
      if (result) return {
        name: `${fileStem(result.caseData.name, "hydrology")}-summary.csv`,
        content: hydroSummaryCsv(result.caseData, result.runs, language),
      };
    },
  };
}
