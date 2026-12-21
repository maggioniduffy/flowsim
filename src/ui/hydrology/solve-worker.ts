import { hydroIssue, solveHydrology, type HydroSolveOutcome } from "../../results/hydro-controller";
import type { HydroCaseV0 } from "../../hydro";

export interface HydroWorkerInput { input: HydroCaseV0; scenarioIds: readonly string[] }

self.onmessage = ({ data }: MessageEvent<HydroWorkerInput>) => {
  let result: HydroSolveOutcome;
  try {
    result = solveHydrology(data.input, data.scenarioIds);
  } catch (error) {
    result = { issue: hydroIssue(error) };
  }
  postMessage(result);
};
