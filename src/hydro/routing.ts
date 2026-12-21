import type { HydroRouting } from "./case";

export interface HydroRoutingWarning {
  readonly code: "muskingum-stability";
  readonly minTimeStepMinutes: number;
  readonly timeStepMinutes: number;
  readonly maxTimeStepMinutes: number;
}

export interface HydroRoutingResult {
  readonly outflowM3s: number[];
  /**
   * End-minus-start stored volume under trapezoidal integration of sampled flows.
   * It converges to the physical storage change as the step is refined.
   * For a linear reservoir, R × O describes instantaneous physical storage.
   */
  readonly storageChangeM3: number;
  readonly warnings: readonly HydroRoutingWarning[];
}

// Lag Model, "Basic Concepts and Equations" (translation of flow ordinates):
// https://www.hec.usace.army.mil/confluence/hmsdocs/hmstrm/channel-flow/lag-model
// S4 defines interpolation and constant pre-event inflow on the sampling grid.
function routeLag(
  inflowM3s: ArrayLike<number>,
  timeStepMinutes: number,
  lagMinutes: number,
): HydroRoutingResult {
  const lagSteps = lagMinutes / timeStepMinutes;
  const outflowM3s = Array.from(inflowM3s, (_, i) => {
    const sample = Math.max(0, i - lagSteps);
    const left = Math.floor(sample);
    const fraction = sample - left;
    if (fraction === 0) return inflowM3s[left];
    return (1 - fraction) * inflowM3s[left] + fraction * inflowM3s[left + 1];
  });

  // Integrate net inflow on the same trapezoidal grid used for the flow volumes.
  let netFlowSumM3s = 0;
  let previousNetFlowM3s = 0;
  for (let i = 1; i < inflowM3s.length; i++) {
    const netFlowM3s = inflowM3s[i] - outflowM3s[i];
    netFlowSumM3s += (previousNetFlowM3s + netFlowM3s) / 2;
    previousNetFlowM3s = netFlowM3s;
  }
  return { outflowM3s, storageChangeM3: netFlowSumM3s * (timeStepMinutes * 60), warnings: [] };
}

// PennDOT Publication 584 (2015), ch. 7, eqs. 7.42–7.46 and Table 7.21:
// https://www.pa.gov/content/dam/copapwp-pagov/en/penndot/documents/public/pubsforms/publications/pub-584/june%202022-change%201.pdf
function routeMuskingum(
  inflowM3s: ArrayLike<number>,
  timeStepMinutes: number,
  routing: Extract<HydroRouting, { method: "muskingum" }>,
): HydroRoutingResult {
  const { k, x, subreaches } = routing;
  const kSubreachMinutes = (k.value / subreaches) * (k.unit === "hours" ? 60 : 1);
  const minTimeStepMinutes = kSubreachMinutes * (2 * x);
  const maxTimeStepMinutes = kSubreachMinutes * (2 * (1 - x));
  const denominator = maxTimeStepMinutes + timeStepMinutes;
  const currentInflowWeight = (timeStepMinutes - minTimeStepMinutes) / denominator;
  const previousInflowWeight = (timeStepMinutes + minTimeStepMinutes) / denominator;
  const previousOutflowWeight = (maxTimeStepMinutes - timeStepMinutes) / denominator;

  const warnings: HydroRoutingWarning[] = [];
  // Allow for rounding in unit conversion and subreach division at either bound.
  const relativeTolerance = 1e-9;
  if (timeStepMinutes < minTimeStepMinutes * (1 - relativeTolerance)
    || timeStepMinutes > maxTimeStepMinutes * (1 + relativeTolerance)) {
    warnings.push({ code: "muskingum-stability", minTimeStepMinutes, timeStepMinutes, maxTimeStepMinutes });
  }

  let subreachInflowM3s = Array.from(inflowM3s);
  let subreachOutflowM3s = new Array<number>(inflowM3s.length);
  let storageChangeM3 = 0;
  const last = inflowM3s.length - 1;
  for (let subreach = 0; subreach < subreaches; subreach++) {
    subreachOutflowM3s[0] = subreachInflowM3s[0];
    for (let i = 1; i <= last; i++) {
      subreachOutflowM3s[i] = currentInflowWeight * subreachInflowM3s[i]
        + previousInflowWeight * subreachInflowM3s[i - 1]
        + previousOutflowWeight * subreachOutflowM3s[i - 1];
    }
    storageChangeM3 += (kSubreachMinutes * 60) * (
      x * (subreachInflowM3s[last] - subreachInflowM3s[0])
      + (1 - x) * (subreachOutflowM3s[last] - subreachOutflowM3s[0])
    );
    [subreachInflowM3s, subreachOutflowM3s] = [subreachOutflowM3s, subreachInflowM3s];
  }

  return { outflowM3s: subreachInflowM3s, storageChangeM3, warnings };
}

/** Route instantaneous samples including both endpoints and report the end-minus-start storage. */
export function routeHydrograph(
  routing: HydroRouting,
  inflowM3s: ArrayLike<number>,
  timeStepMinutes: number,
): HydroRoutingResult {
  if (routing.method === "lag") return routeLag(inflowM3s, timeStepMinutes, routing.lagMinutes);
  return routeMuskingum(inflowM3s, timeStepMinutes, routing);
}
