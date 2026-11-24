import type { Grid, State } from "../src/core/grid";
import type { SolverOptions } from "../src/core/scenario";

export const caseIds = ["lake", "ritter", "stoker", "thacker", "rain"] as const;
export type CaseId = (typeof caseIds)[number];
export type Backend = "cpu" | "gpu";
export type Order = 1 | 2;
export type VerificationMode = "fast" | "full";

export interface Metric {
  id: string;
  value: number | null;
  tolerance: number;
  unit: string;
}

export interface Profile {
  axis: string;
  quantity: string;
  unit: string;
  x: number[];
  numeric: number[];
  analytic: number[];
}

export interface CaseDefinition {
  id: CaseId;
  grid: Grid;
  initial: State;
  options?: SolverOptions;
  times: number[];
  fixedSteps?: { count: number; dt: number };
  evaluate(samples: State[], backend: Backend): {
    metrics: Metric[];
    profile: Profile;
  };
}

export interface VerificationResult {
  case: CaseId;
  backend: Backend;
  order: Order;
  resolution: Grid;
  times: number[];
  fixedSteps?: CaseDefinition["fixedSteps"];
  metrics: (Metric & { pass: boolean })[];
  profile: Profile | null;
  convergenceRate: number | null;
  acceptanceResolution: boolean;
  pass: boolean;
  error?: string;
}

export interface VerificationReport {
  schemaVersion: 1;
  commitSha: string;
  date: string;
  mode: VerificationMode;
  sources: typeof caseMetadata;
  results: VerificationResult[];
  pass: boolean;
  gatePassed: boolean;
}

export const caseMetadata: Record<
  CaseId,
  { name: string; source: string; url: string }
> = {
  lake: {
    name: "Lago en reposo",
    source: "Delestre et al. (2013), SWASHES",
    url: "https://doi.org/10.1002/fld.3741",
  },
  ritter: {
    name: "Rotura de presa de Ritter",
    source: "Ritter (1892), recogido en SWASHES",
    url: "https://doi.org/10.1002/fld.3741",
  },
  stoker: {
    name: "Rotura de presa de Stoker",
    source: "Stoker (1957), Water Waves",
    url: "https://doi.org/10.1002/9781118033159.ch10",
  },
  thacker: {
    name: "Oscilación de Thacker",
    source: "Thacker (1981), Journal of Fluid Mechanics",
    url: "https://doi.org/10.1017/S0022112081001882",
  },
  rain: {
    name: "Conservación de masa con lluvia",
    source: "Balance integral de masa",
    url: "https://doi.org/10.1002/fld.3741",
  },
};
