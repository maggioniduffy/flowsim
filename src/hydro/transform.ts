import type { HydroBaseflow, HydroTransform } from "./case";

export interface HydroTransformWarning {
  code: "uh-time-step-too-coarse";
  stepMinutes: number;
  limitMinutes: number;
}

export interface HydroTransformResult {
  flowM3s: Float64Array;
  /**
   * Future outflow under trapezoidal integration of sampled flows.
   * It converges to the physical volume still in transit as the step is refined.
   * For a linear reservoir, R × O describes instantaneous physical storage.
   */
  remainingVolumeM3: number;
  /** Multiplier from dimensionless shape to unit-volume discharge, applicable to the dimensionless method. */
  normalizationFactorPerSecond: number | null;
  warnings: HydroTransformWarning[];
}

// USDA NRCS NEH-630 ch. 16, Table 16-1, columns t/Tp and q/qp.
// https://directives.nrcs.usda.gov/sites/default/files2/1712930620/7303.pdf
const unitHydrograph = [
  [0, 0], [0.1, 0.030], [0.2, 0.100], [0.3, 0.190], [0.4, 0.310],
  [0.5, 0.470], [0.6, 0.660], [0.7, 0.820], [0.8, 0.930], [0.9, 0.990],
  [1.0, 1.000], [1.1, 0.990], [1.2, 0.930], [1.3, 0.860], [1.4, 0.780],
  [1.5, 0.680], [1.6, 0.560], [1.7, 0.460], [1.8, 0.390], [1.9, 0.330],
  [2.0, 0.280], [2.2, 0.207], [2.4, 0.147], [2.6, 0.107], [2.8, 0.077],
  [3.0, 0.055], [3.2, 0.040], [3.4, 0.029], [3.6, 0.021], [3.8, 0.015],
  [4.0, 0.011], [4.5, 0.005], [5.0, 0],
] as const;

function dimensionlessTransform(
  volumesM3: Float64Array, stepMinutes: number,
  transform: Extract<HydroTransform, { method: "scs-uh" }>,
): HydroTransformResult {
  // NEH-630 ch. 15 eq. 15-3 (default lag ratio):
  // https://directives.nrcs.usda.gov/sites/default/files2/1712930617/14081.pdf
  // Ch. 16 Appendix 16A, eq. 16A-7 and the duration limit on p. 16A-3.
  // The stated maximum is 0.25 Tp; the next sentence also questions accuracy at equality.
  const peakMinutes = stepMinutes / 2 + transform.lagRatio * transform.timeOfConcentrationMinutes;
  const limitMinutes = peakMinutes / 4;
  const stepRatio = stepMinutes / peakMinutes;
  const stepSeconds = stepMinutes * 60;
  const sampleCount = Math.min(volumesM3.length, Math.ceil(5 / stepRatio) - 1);
  const unitFlow = new Float64Array(sampleCount + 1);
  let ordinateSum = 0;
  for (let i = 1; i < unitHydrograph.length; i++) {
    const [leftTime, leftFlow] = unitHydrograph[i - 1];
    const [rightTime, rightFlow] = unitHydrograph[i];
    const slope = (rightFlow - leftFlow) / (rightTime - leftTime);
    const first = Math.ceil(leftTime / stepRatio);
    const end = Math.ceil(rightTime / stepRatio);
    // Each segment samples an arithmetic progression. Sum the entire
    // kernel even when samples beyond the simulation window are unnecessary.
    const count = end - first;
    if (count > 0) {
      const meanRatio = ((first + end - 1) / 2) * stepRatio;
      ordinateSum += count * (leftFlow + slope * (meanRatio - leftTime));
    }
    for (let sample = first; sample < end && sample <= sampleCount; sample++) {
      unitFlow[sample] = leftFlow + slope * (sample * stepRatio - leftTime);
    }
  }

  // The two zero endpoints make the full trapezoidal sum equal to the
  // interior ordinate sum times the step duration.
  const normalizationFactorPerSecond = 1 / (ordinateSum * stepSeconds);
  const flowM3s = new Float64Array(volumesM3.length + 1);
  let totalVolumeM3 = 0;
  volumesM3.forEach((volumeM3, start) => {
    if (volumeM3 === 0) return;
    totalVolumeM3 += volumeM3;
    const scale = volumeM3 * normalizationFactorPerSecond;
    const last = Math.min(sampleCount, volumesM3.length - start);
    for (let lag = 1; lag <= last; lag++) {
      flowM3s[start + lag] += scale * unitFlow[lag];
    }
  });
  let outflowVolumeM3 = 0;
  for (let i = 1; i < flowM3s.length; i++) {
    outflowVolumeM3 += (flowM3s[i - 1] + flowM3s[i]) * (stepSeconds / 2);
  }
  return {
    flowM3s,
    remainingVolumeM3: Math.max(0, totalVolumeM3 - outflowVolumeM3),
    normalizationFactorPerSecond,
    warnings: stepMinutes > limitMinutes
      ? [{ code: "uh-time-step-too-coarse", stepMinutes, limitMinutes }] : [],
  };
}

// USACE Clark technical reference, equation 1:
// https://www.hec.usace.army.mil/confluence/hmsdocs/hmstrm/transform/clark-unit-hydrograph-model
// The reference prints 1.414. Using sqrt(2) makes both branches meet at
// A/Ac = 0.5. This is the integral of A/Ac from 0 to t, in minutes.
function integratedTimeArea(tMinutes: number, concentrationMinutes: number): number {
  const midpoint = concentrationMinutes / 2;
  if (tMinutes >= concentrationMinutes) return tMinutes - midpoint;
  const reflected = tMinutes > midpoint;
  const earlyMinutes = reflected ? concentrationMinutes - tMinutes : tMinutes;
  const earlyIntegral = earlyMinutes * (Math.SQRT2 / 2.5) *
    (earlyMinutes / concentrationMinutes) ** 1.5;
  return reflected ? tMinutes - midpoint + earlyIntegral : earlyIntegral;
}

function clarkTransform(
  volumesM3: Float64Array, stepMinutes: number,
  transform: Extract<HydroTransform, { method: "clark" }>,
): HydroTransformResult {
  const concentration = transform.timeOfConcentrationMinutes;
  const stepSeconds = stepMinutes * 60;
  const fractionCount = Math.min(volumesM3.length, Math.ceil(concentration / stepMinutes) + 1);
  const translatedFraction = new Float64Array(fractionCount);
  const untranslatedFraction = new Float64Array(fractionCount + 1);
  untranslatedFraction[0] = 1;
  let previouslyArrived = 0;
  for (let i = 0; i < fractionCount; i++) {
    const start = i * stepMinutes;
    const end = (i + 1) * stepMinutes;
    // Averaging the cumulative time-area curve over the uniform block
    // gives the part that has arrived by the end of this interval.
    const arrived = start >= concentration ? 1 : Math.min(1,
      (integratedTimeArea(end, concentration) - integratedTimeArea(start, concentration)) / stepMinutes);
    translatedFraction[i] = arrived - previouslyArrived;
    untranslatedFraction[i + 1] = 1 - arrived;
    previouslyArrived = arrived;
  }

  const inflowM3 = new Float64Array(volumesM3.length);
  let stillTranslatingM3 = 0;
  volumesM3.forEach((volumeM3, start) => {
    if (volumeM3 === 0) return;
    const count = Math.min(fractionCount, volumesM3.length - start);
    for (let lag = 0; lag < count; lag++) {
      inflowM3[start + lag] += volumeM3 * translatedFraction[lag];
    }
    stillTranslatingM3 += volumeM3 * untranslatedFraction[count];
  });

  // Solve R dO/dt = I - O with constant I in each interval. This derives
  // the exponential update from the reference's eqs. 2 and 3.
  const exponent = -stepMinutes / transform.storageCoefficientMinutes;
  const decay = Math.exp(exponent);
  const gain = -Math.expm1(exponent);
  const flowM3s = new Float64Array(volumesM3.length + 1);
  for (let i = 0; i < inflowM3.length; i++) {
    flowM3s[i + 1] = decay * flowM3s[i] + gain * (inflowM3[i] / stepSeconds);
  }
  // The sampled response releases this much volume under trapezoidal
  // integration of its geometric recession, including the first half-weight.
  const finalFlowM3s = flowM3s[volumesM3.length];
  const reservoirTailM3 = (finalFlowM3s / gain) * stepSeconds * (1 - gain / 2);
  return {
    flowM3s,
    remainingVolumeM3: stillTranslatingM3 + reservoirTailM3,
    normalizationFactorPerSecond: null,
    warnings: [],
  };
}

/** Transform interval excess depths into instantaneous direct runoff, starting at time zero. */
export function transformExcessMm(
  excessMm: ArrayLike<number>, stepMinutes: number, areaKm2: number, transform: HydroTransform,
): HydroTransformResult {
  // One millimetre of depth over one square kilometre is 1000 m³.
  const volumesM3 = Float64Array.from(excessMm, (depthMm) => depthMm * areaKm2 * 1000);
  return transform.method === "scs-uh" ?
    dimensionlessTransform(volumesM3, stepMinutes, transform) :
    clarkTransform(volumesM3, stepMinutes, transform);
}

/** Add the base flow to each direct runoff sample. */
export function addBaseflowM3s(
  flowM3s: ArrayLike<number>, baseflow: HydroBaseflow,
): Float64Array {
  const baseM3s = baseflow.method === "constant" ? baseflow.dischargeM3s : 0;
  return Float64Array.from(flowM3s, (dischargeM3s) => dischargeM3s + baseM3s);
}
