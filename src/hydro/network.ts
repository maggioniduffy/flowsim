import { hydroStepCount, type HydroCaseV0, type HydroElement } from "./case";
import { routeHydrograph, type HydroRoutingWarning } from "./routing";

export interface HydroElementFlows {
  /** Flow arriving from upstream elements, zero for subbasins. */
  readonly inflowM3s: number[];
  readonly outflowM3s: number[];
  /**
   * End-minus-start reach storage under trapezoidal integration of sampled flows.
   * It converges to the physical storage change as the step is refined.
   * For a linear reservoir, R × O describes instantaneous physical storage.
   */
  readonly storageChangeM3?: number;
}

export interface HydroNetworkWarning extends HydroRoutingWarning {
  readonly elementId: string;
}

export interface HydroNetworkResult {
  readonly elements: ReadonlyMap<string, HydroElementFlows>;
  readonly warnings: readonly HydroNetworkWarning[];
}

/** Route supplied subbasin outflows, sampled at every control step including both endpoints. */
export function runHydroNetwork(
  hydroCase: HydroCaseV0,
  subbasinOutflowsM3s: ReadonlyMap<string, ArrayLike<number>>,
): HydroNetworkResult {
  const { timeStepMinutes } = hydroCase.control;
  const sampleCount = hydroStepCount(hydroCase.control) + 1;
  const byId = new Map(hydroCase.elements.map((element) => [element.id, element]));
  const pendingUpstream = new Map<string, number>();
  const pendingInflowsM3s = new Map<string, number[]>();
  const ready: HydroElement[] = [];

  // In a parsed tree, subbasins are the only elements without upstream neighbors.
  for (const element of hydroCase.elements) {
    if (element.kind === "subbasin") ready.push(element);
    if (element.kind !== "outlet") {
      pendingUpstream.set(element.downstream, (pendingUpstream.get(element.downstream) ?? 0) + 1);
    }
  }

  const elements = new Map<string, HydroElementFlows>();
  const warnings: HydroNetworkWarning[] = [];
  for (let i = 0; i < ready.length; i++) {
    const element = ready[i];
    const inflowM3s = pendingInflowsM3s.get(element.id) ?? new Array<number>(sampleCount).fill(0);
    let flows: HydroElementFlows;
    if (element.kind === "subbasin") {
      const suppliedM3s = subbasinOutflowsM3s.get(element.id);
      if (suppliedM3s?.length !== sampleCount) {
        throw new RangeError(`Subbasin "${element.id}" requires ${sampleCount} outflow samples.`);
      }
      flows = { inflowM3s, outflowM3s: Array.from(suppliedM3s) };
    } else if (element.kind === "reach") {
      const routed = routeHydrograph(element.routing, inflowM3s, timeStepMinutes);
      flows = { inflowM3s, outflowM3s: routed.outflowM3s, storageChangeM3: routed.storageChangeM3 };
      for (const warning of routed.warnings) warnings.push({ ...warning, elementId: element.id });
    } else {
      flows = { inflowM3s, outflowM3s: inflowM3s.slice() };
    }
    elements.set(element.id, flows);

    if (element.kind === "outlet") continue;
    const downstream = element.downstream;
    const downstreamInflowM3s = pendingInflowsM3s.get(downstream);
    if (downstreamInflowM3s) {
      for (let j = 0; j < sampleCount; j++) downstreamInflowM3s[j] += flows.outflowM3s[j];
    } else {
      pendingInflowsM3s.set(downstream, flows.outflowM3s.slice());
    }
    const remaining = pendingUpstream.get(downstream)! - 1;
    pendingUpstream.set(downstream, remaining);
    if (remaining === 0) ready.push(byId.get(downstream)!);
  }

  return { elements, warnings };
}
