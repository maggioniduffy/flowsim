export interface ConcentrationInputs {
  /** Main channel length from headwater to outlet, or the channel evaluated by Témez. */
  readonly mainChannelLengthM?: number;
  /** Mean slope of the supplied channel, as rise per unit run. */
  readonly channelSlopeMPerM?: number;
  readonly longestWatercourseLengthM?: number;
  /** Elevation of the highest point in the basin minus outlet elevation. */
  readonly basinReliefToOutletM?: number;
  readonly basinAreaKm2?: number;
  readonly meanElevationAboveOutletM?: number;
  /** Longest path followed by water from the watershed divide to the outlet. */
  readonly flowPathLengthM?: number;
  /** Mean watershed land slope, as rise per unit run. */
  readonly meanBasinSlopeMPerM?: number;
  readonly curveNumber?: number;
}

export type ConcentrationMethod = "kirpich" | "california-culverts" | "temez" | "giandotti" | "nrcs-lag";
type InputName = keyof ConcentrationInputs;

interface Citation {
  readonly text: string;
  readonly url?: string;
}

export interface ConcentrationEstimate {
  readonly minutes: number | null;
  readonly missingInputs: readonly InputName[];
  readonly invalidInputs: readonly InputName[];
  readonly applicability: string;
  readonly citations: readonly Citation[];
}

const METRES_PER_FOOT = 0.3048;
const METRES_PER_MILE = 1_609.344;
const METRES_PER_KILOMETRE = 1_000;
const MINUTES_PER_HOUR = 60;
const NEH_CHAPTER_15 = "https://directives.nrcs.usda.gov/sites/default/files2/1712930617/14081.pdf";

function evaluate(
  inputs: ConcentrationInputs,
  fields: readonly InputName[],
  applicability: string,
  citations: readonly Citation[],
  calculate: (values: readonly number[]) => number,
): ConcentrationEstimate {
  const missingInputs: InputName[] = [];
  const invalidInputs: InputName[] = [];
  const values: number[] = [];
  for (const field of fields) {
    const value = inputs[field];
    if (value === undefined) missingInputs.push(field);
    else if (!Number.isFinite(value) || value <= 0 || (field === "curveNumber" && value > 100)) {
      invalidInputs.push(field);
    } else {
      values.push(value);
    }
  }
  const minutes = missingInputs.length || invalidInputs.length ? null : calculate(values);
  return { minutes, missingInputs, invalidInputs, applicability, citations };
}

/** Estimate all five methods independently. Calibration notes are advisory. */
export function estimateTimeOfConcentration(
  inputs: ConcentrationInputs,
): Readonly<Record<ConcentrationMethod, ConcentrationEstimate>> {
  return {
    // NEH 630 ch. 15, eq. 15A-1 prints 0.007 with the same units and exponents,
    // which gives times about 10% shorter than HDS-2's 0.0078.
    kirpich: evaluate(inputs, ["mainChannelLengthM", "channelSlopeMPerM"],
      "Developed for 1–112 acre drainage areas. HDS-2 describes applying the equation to channel flow where gullying or constructed conveyances are evident along more than 10% of the primary watercourse.",
      [
        { text: "Highway Hydrology, HDS-2 (2024), eq. 3.12. Uses main-channel slope.",
          url: "https://www.fhwa.dot.gov/engineering/hydraulics/pubs/hif24007.pdf#page=80" },
        { text: "Chow, Maidment and Mays, Applied Hydrology (1988), Table 15.1.2, also gives 0.0078 for length in feet. It labels S as average watershed slope." },
        { text: "National Engineering Handbook 630, ch. 15, eq. 15A-1 prints 0.007 with the same units and exponents, yielding times about 10% shorter.",
          url: `${NEH_CHAPTER_15}#page=23` },
      ],
      ([lengthM, slope]) => 0.0078 * (lengthM / METRES_PER_FOOT) ** 0.77 / slope ** 0.385),

    "california-culverts": evaluate(inputs, ["longestWatercourseLengthM", "basinReliefToOutletM"],
      "Developed for small mountainous watersheds in California (Applied Hydrology, Table 15.1.2).",
      [
        { text: "Cafferata et al. (2017), Designing Watercourse Crossings for Passage of 100-Year Flood Flows, Wood, and Sediment, Appendix A. H is the elevation difference between the highest point in the watershed and the crossing point.",
          url: "https://research.fs.usda.gov/sites/default/files/2024-12/psw-cafferata2017_100_yr_revised_8-08-17_final-b_corrected_sept_11_2017.pdf#page=100" },
        { text: "Chow, Maidment and Mays, Applied Hydrology (1988), Table 15.1.2. H is the “elevation difference between divide and outlet.”" },
      ],
      ([lengthM, reliefM]) => {
        const lengthMiles = lengthM / METRES_PER_MILE;
        const reliefFeet = reliefM / METRES_PER_FOOT;
        return ((11.9 * lengthMiles ** 3) / reliefFeet) ** 0.385 * MINUTES_PER_HOUR;
      }),

    temez: evaluate(inputs, ["mainChannelLengthM", "channelSlopeMPerM"],
      "For main catchments. Compare candidate channels or flow routes and use the pair that gives the greatest time. The standard recommends a different procedure when the calculated time is 15 minutes or less.",
      [{ text: "Road Drainage Standard 5.2-IC (2016), §2.2.2.5.",
        url: "https://www.boe.es/boe/dias/2016/03/10/pdfs/BOE-A-2016-2405.pdf#page=20" }],
      ([lengthM, slope]) => {
        const lengthKm = lengthM / METRES_PER_KILOMETRE;
        return 0.3 * lengthKm ** 0.76 * slope ** -0.19 * MINUTES_PER_HOUR;
      }),

    giandotti: evaluate(inputs, ["mainChannelLengthM", "basinAreaKm2", "meanElevationAboveOutletM"],
      "Derived for Italian basins with an area greater than 170 km², as reported in the civil protection manual.",
      [
        { text: "Manuale operativo per la predisposizione di un piano comunale o intercomunale di protezione civile (2007), pp. 39–40.",
          url: "https://emergenze.protezionecivile.gov.it/static/aefd7127e73d0ba99d2f6a9a6063c39a/Manuale.pdf#page=40" },
        { text: "Borgone Susa, Relazione idrologica e idraulica, p. 8, explicitly gives time in hours.",
          url: "https://comune.borgonesusa.to.it/wp-content/uploads/2019/12/RELAZIONE-IDROLOGICA-E-IDRAULICA-2-2016.pdf#page=9" },
      ],
      ([lengthM, areaKm2, meanElevationM]) => {
        const lengthKm = lengthM / METRES_PER_KILOMETRE;
        return (4 * Math.sqrt(areaKm2) + 1.5 * lengthKm) / (0.8 * Math.sqrt(meanElevationM)) * MINUTES_PER_HOUR;
      }),

    "nrcs-lag": evaluate(inputs, ["flowPathLengthM", "meanBasinSlopeMPerM", "curveNumber"],
      "The handbook recommends curve numbers 50–95. Calibration used 24 watersheds from 1.3 acres to 9.2 square miles, mostly below 2,000 acres.",
      [{ text: "National Engineering Handbook 630, ch. 15, eqs. 15–3 and 15–4a, pp. 15–4 to 15–6.",
        url: `${NEH_CHAPTER_15}#page=11` }],
      ([lengthM, slope, curveNumber]) => {
        const lengthFeet = lengthM / METRES_PER_FOOT;
        const slopePercent = slope * 100;
        const retentionInches = 1_000 / curveNumber - 10;
        const lagHours = lengthFeet ** 0.8 * (retentionInches + 1) ** 0.7 / (1_900 * Math.sqrt(slopePercent));
        return lagHours / 0.6 * MINUTES_PER_HOUR;
      }),
  };
}
