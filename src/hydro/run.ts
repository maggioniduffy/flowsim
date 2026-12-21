import { hydroStepCount, type HydroCaseV0, type HydroOverride } from "./case";
import { applyLossesMm, resampleRainMm } from "./losses";
import { runHydroNetwork, type HydroElementFlows, type HydroNetworkWarning } from "./network";
import { addBaseflowM3s, transformExcessMm, type HydroTransformWarning } from "./transform";

/** Inclusive caps on simulation steps and step × element work, with each Muskingum subreach counted as an element. */
export const HYDRO_RUN_LIMITS = Object.freeze({ maxSteps: 20_160, maxWork: 600_000 });

export class HydroRunRangeError extends RangeError {
  constructor(readonly code: "HYDRO_UNKNOWN_SCENARIO" | "HYDRO_STEP_LIMIT" | "HYDRO_WORK_LIMIT", message: string) {
    super(message);
  }
}

interface HydroRunScenario {
  readonly id: string;
  readonly name: string;
}

interface HydroRainMetadata {
  readonly id: string;
  readonly source: string;
  readonly period: string;
}

export interface HydroFlowSummary {
  readonly peakM3s: number;
  readonly timeToPeakMinutes: number | null;
  readonly outflowVolumeM3: number;
  readonly contributingAreaKm2: number;
}

export interface HydroSubbasinSummary extends HydroFlowSummary {
  readonly rainDepthMm: number;
  readonly lossDepthMm: number;
  readonly excessDepthMm: number;
  readonly directRunoffVolumeM3: number;
  readonly baseflowVolumeM3: number;
}

interface HydroSubbasinSeries {
  readonly rainMm: Float64Array;
  readonly lossesMm: Float64Array;
  readonly excessMm: Float64Array;
  readonly directRunoffM3s: Float64Array;
  readonly baseflowM3s: Float64Array;
}

export type HydroRunElement = HydroElementFlows & (
  | (HydroSubbasinSeries & { readonly kind: "subbasin"; readonly summary: HydroSubbasinSummary })
  | { readonly kind: "reach" | "junction" | "outlet"; readonly summary: HydroFlowSummary }
);

export interface HydroRunBalance {
  readonly excessVolumeM3: number;
  readonly baseflowVolumeM3: number;
  readonly outletVolumeM3: number;
  readonly transformRemainingVolumeM3: number;
  readonly reachStorageChangeM3: number;
  /** Absolute imbalance divided by total excess plus base flow. Zero for a dry, balanced event. */
  readonly relativeError: number;
}

export type HydroRunWarning =
  | (HydroTransformWarning & { readonly elementId: string })
  | HydroNetworkWarning
  | { readonly code: "mass-balance"; readonly relativeError: number }
  | { readonly code: "event-not-receded"; readonly remainingFraction: number };

export interface HydroRunResult {
  readonly scenario: HydroRunScenario | null;
  readonly timesMinutes: readonly number[];
  readonly elements: ReadonlyMap<string, HydroRunElement>;
  readonly rain: readonly HydroRainMetadata[];
  readonly balance: HydroRunBalance;
  readonly warnings: readonly HydroRunWarning[];
}

/** Resolve entire parameter blocks, sharing the unchanged, read-only parts of a parsed case. */
export function resolveHydroScenario(caseData: HydroCaseV0, scenarioId?: string): {
  hydroCase: HydroCaseV0; scenario: HydroRunScenario | null;
} {
  if (scenarioId === undefined) return { hydroCase: caseData, scenario: null };
  const scenario = caseData.scenarios.find(({ id }) => id === scenarioId);
  if (!scenario) throw new HydroRunRangeError("HYDRO_UNKNOWN_SCENARIO", `Unknown scenario "${scenarioId}".`);

  const byElement = new Map<string, HydroOverride>(scenario.overrides.map((override) => [override.element, override]));
  const elements = caseData.elements.map((element) => {
    const override = byElement.get(element.id);
    if (!override) return element;
    if (element.kind === "reach") return { ...element, routing: override.routing ?? element.routing };
    if (element.kind !== "subbasin") return element;
    return {
      ...element,
      loss: override.loss ?? element.loss,
      transform: override.transform ?? element.transform,
      baseflow: override.baseflow ?? element.baseflow,
      hyetograph: override.hyetograph ?? element.hyetograph,
    };
  });
  return { hydroCase: { ...caseData, elements }, scenario: { id: scenario.id, name: scenario.name } };
}

function volumeM3(flowM3s: ArrayLike<number>, stepMinutes: number): number {
  const halfStepSeconds = stepMinutes * 30;
  let volume = 0;
  for (let i = 1; i < flowM3s.length; i++) {
    volume += (flowM3s[i - 1] + flowM3s[i]) * halfStepSeconds;
  }
  return volume;
}

function summarizeFlow(outflowM3s: readonly number[], stepMinutes: number, contributingAreaKm2: number): HydroFlowSummary {
  let peakIndex = 0;
  let hasFlow = false;
  for (let i = 0; i < outflowM3s.length; i++) {
    if (outflowM3s[i] > outflowM3s[peakIndex]) peakIndex = i;
    if (outflowM3s[i] !== 0) hasFlow = true;
  }
  return {
    peakM3s: outflowM3s[peakIndex],
    timeToPeakMinutes: hasFlow ? peakIndex * stepMinutes : null,
    outflowVolumeM3: volumeM3(outflowM3s, stepMinutes),
    contributingAreaKm2,
  };
}

function checkWorkLimit(hydroCase: HydroCaseV0, stepCount: number): void {
  let units = 0;
  for (const element of hydroCase.elements) {
    units += element.kind === "reach" && element.routing.method === "muskingum" ? element.routing.subreaches : 1;
    if (stepCount * units > HYDRO_RUN_LIMITS.maxWork) {
      throw new HydroRunRangeError("HYDRO_WORK_LIMIT", `A run supports at most ${HYDRO_RUN_LIMITS.maxWork} step × element work units.`);
    }
  }
}

/** Run a parsed case or scenario. Limits are checked before allocating the simulation series. */
export function runHydroCase(caseData: HydroCaseV0, scenarioId?: string): HydroRunResult {
  const stepCount = hydroStepCount(caseData.control);
  if (stepCount > HYDRO_RUN_LIMITS.maxSteps) {
    throw new HydroRunRangeError("HYDRO_STEP_LIMIT", `A run supports at most ${HYDRO_RUN_LIMITS.maxSteps} time steps.`);
  }
  const { hydroCase, scenario } = resolveHydroScenario(caseData, scenarioId);
  checkWorkLimit(hydroCase, stepCount);

  const stepMinutes = hydroCase.control.timeStepMinutes;
  const hyetographs = new Map(hydroCase.hyetographs.map(({ id, data }) => [id, data]));
  const usedRain = new Map<string, HydroRainMetadata>();
  const byId = new Map(hydroCase.elements.map((element) => [element.id, element]));
  const subbasins = new Map<string, HydroSubbasinSeries>();
  const subbasinOutflows = new Map<string, Float64Array>();
  const warnings: HydroRunWarning[] = [];
  let transformRemainingVolumeM3 = 0;
  for (const element of hydroCase.elements) {
    if (element.kind !== "subbasin") continue;
    const data = hyetographs.get(element.hyetograph)!;
    usedRain.set(element.hyetograph, { id: element.hyetograph, source: data.source, period: data.period });
    const rainMm = resampleRainMm(data, stepCount, stepMinutes);
    const { lossesMm, excessMm } = applyLossesMm(rainMm, stepMinutes, element.loss);
    const transformed = transformExcessMm(excessMm, stepMinutes, element.areaKm2, element.transform);
    const outflow = addBaseflowM3s(transformed.flowM3s, element.baseflow);
    // Both transforms start at zero, so the first total sample is the constant base flow.
    const baseflowM3s = new Float64Array(stepCount + 1).fill(outflow[0]);
    subbasins.set(element.id, { rainMm, lossesMm, excessMm, directRunoffM3s: transformed.flowM3s, baseflowM3s });
    subbasinOutflows.set(element.id, outflow);
    transformRemainingVolumeM3 += transformed.remainingVolumeM3;
    for (const warning of transformed.warnings) warnings.push({ ...warning, elementId: element.id });
  }
  const network = runHydroNetwork(hydroCase, subbasinOutflows);
  for (const warning of network.warnings) warnings.push(warning);

  const elements = new Map<string, HydroRunElement>();
  const upstreamAreaKm2 = new Map<string, number>();
  let excessVolumeM3 = 0;
  let baseflowVolumeM3 = 0;
  let outletVolumeM3 = 0;
  let reachStorageChangeM3 = 0;
  // The network returns elements in topological order, so each area can be forwarded once.
  for (const [id, flows] of network.elements) {
    const element = byId.get(id)!;
    const areaKm2 = element.kind === "subbasin" ? element.areaKm2 : (upstreamAreaKm2.get(id) ?? 0);
    const summary = summarizeFlow(flows.outflowM3s, stepMinutes, areaKm2);
    if (element.kind === "subbasin") {
      const series = subbasins.get(id)!;
      const subbasinSummary: HydroSubbasinSummary = {
        ...summary,
        rainDepthMm: series.rainMm.reduce((sum, depth) => sum + depth, 0),
        lossDepthMm: series.lossesMm.reduce((sum, depth) => sum + depth, 0),
        excessDepthMm: series.excessMm.reduce((sum, depth) => sum + depth, 0),
        directRunoffVolumeM3: volumeM3(series.directRunoffM3s, stepMinutes),
        baseflowVolumeM3: volumeM3(series.baseflowM3s, stepMinutes),
      };
      // As in transformExcessMm, one mm of depth over one km² is 1000 m³.
      excessVolumeM3 += subbasinSummary.excessDepthMm * areaKm2 * 1000;
      baseflowVolumeM3 += subbasinSummary.baseflowVolumeM3;
      elements.set(id, { ...flows, ...series, kind: element.kind, summary: subbasinSummary });
    } else {
      elements.set(id, { ...flows, kind: element.kind, summary });
    }
    reachStorageChangeM3 += flows.storageChangeM3 ?? 0;
    if (element.kind === "outlet") outletVolumeM3 = summary.outflowVolumeM3;
    else upstreamAreaKm2.set(element.downstream, (upstreamAreaKm2.get(element.downstream) ?? 0) + areaKm2);
  }

  const totalVolumeM3 = excessVolumeM3 + baseflowVolumeM3;
  const remainingVolumeM3 = transformRemainingVolumeM3 + reachStorageChangeM3;
  const imbalanceM3 = Math.abs(totalVolumeM3 - (outletVolumeM3 + remainingVolumeM3));
  const relativeError = imbalanceM3 === 0 ? 0 : imbalanceM3 / totalVolumeM3;
  if (relativeError > 0.005 || !Number.isFinite(relativeError)) warnings.push({ code: "mass-balance", relativeError });
  const remainingFraction = totalVolumeM3 > 0 ? remainingVolumeM3 / totalVolumeM3 : 0;
  if (remainingFraction > 0.01) warnings.push({ code: "event-not-receded", remainingFraction });

  return {
    scenario, elements, rain: [...usedRain.values()], warnings,
    timesMinutes: Array.from({ length: stepCount + 1 }, (_, index) => index * stepMinutes),
    balance: { excessVolumeM3, baseflowVolumeM3, outletVolumeM3, transformRemainingVolumeM3, reachStorageChangeM3, relativeError },
  };
}
