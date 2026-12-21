import { totalDepthMm, type Hyetograph } from "../core/hyetograph";
import type { HydroLoss } from "./case";

export interface HydroLossResult {
  excessMm: Float64Array;
  lossesMm: Float64Array;
}

/** Integrate constant-intensity rain blocks into simulation intervals. */
export function resampleRainMm(
  hyetograph: Hyetograph, stepCount: number, stepMinutes: number,
): Float64Array {
  const rainMm = new Float64Array(stepCount);
  const stepSeconds = stepMinutes * 60;
  if (stepCount > 0 && hyetograph.durationS <= stepSeconds) {
    rainMm[0] = totalDepthMm(hyetograph);
    return rainMm;
  }

  let block = 0;
  for (let i = 0; i < stepCount; i++) {
    let timeS = i * stepSeconds;
    if (timeS >= hyetograph.durationS) break;
    const intervalEndS = Math.min((i + 1) * stepSeconds, hyetograph.durationS);
    while (timeS < intervalEndS) {
      const blockEndS = hyetograph.series[block + 1]?.t_s ?? hyetograph.durationS;
      const endS = Math.min(blockEndS, intervalEndS);
      rainMm[i] += hyetograph.series[block].intensity_mm_h * ((endS - timeS) / 3600);
      timeS = endS;
      if (timeS === blockEndS) block++;
    }
  }
  return rainMm;
}

/** Apply event losses to the rainfall depth in each simulation interval. */
export function applyLossesMm(
  rainMm: ArrayLike<number>, stepMinutes: number, loss: HydroLoss,
): HydroLossResult {
  const excessMm = new Float64Array(rainMm.length);
  const lossesMm = new Float64Array(rainMm.length);
  if (loss.method === "scs-cn") {
    // USDA NRCS NEH-630 ch. 10, eqs. 10-9, 10-10 and 10-13; example 10-6.
    // https://directives.nrcs.usda.gov/sites/default/files2/1712930608/7300.pdf
    // The handbook's tabulated CN values are calibrated for Ia/S = 0.2.
    const retentionMm = 254 * ((100 - loss.curveNumber) / loss.curveNumber);
    let abstractionLeftMm = loss.initialAbstractionRatio === 0
      ? 0 : loss.initialAbstractionRatio * retentionMm;
    let cumulativeWetMm = 0;
    for (let i = 0; i < rainMm.length; i++) {
      if (retentionMm === 0) {
        excessMm[i] = rainMm[i];
        continue;
      }
      const abstractedMm = Math.min(rainMm[i], abstractionLeftMm);
      abstractionLeftMm -= abstractedMm;
      const wetMm = rainMm[i] - abstractedMm;
      const nextWetMm = cumulativeWetMm + wetMm;
      // Factor Q(next) - Q(previous) to avoid subtracting two large runoff totals.
      const previousFraction = cumulativeWetMm / (cumulativeWetMm + retentionMm);
      const nextFraction = nextWetMm / (nextWetMm + retentionMm);
      excessMm[i] = wetMm * (previousFraction + (1 - previousFraction) * nextFraction);
      lossesMm[i] = rainMm[i] - excessMm[i];
      cumulativeWetMm = nextWetMm;
    }
  } else {
    // USACE TP-95, p. 5, Initial and Constant Loss Rate Method, eq. 1
    // and the accompanying rule for the interval that fills the initial loss.
    // https://www.hec.usace.army.mil/publications/TechnicalPapers/TP-95.pdf#page=9
    const stepHours = stepMinutes / 60;
    let initialLeftMm = loss.initialLossMm;
    for (let i = 0; i < rainMm.length; i++) {
      const depthMm = rainMm[i];
      if (depthMm === 0) continue;
      const initialMm = Math.min(initialLeftMm, depthMm);
      initialLeftMm -= initialMm;
      const remainingMm = depthMm - initialMm;
      const remainingHours = stepHours * (remainingMm / depthMm);
      const constantMm = Math.min(remainingMm, loss.constantRateMmH * remainingHours);
      lossesMm[i] = initialMm + constantMm;
      excessMm[i] = remainingMm - constantMm;
    }
  }
  return { excessMm, lossesMm };
}
