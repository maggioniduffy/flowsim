import type { ChannelCase } from "./case";
import type { ProfileRow } from "./profile";
import type { ChannelCaseResult } from "./run";

export type ChannelCsvLanguage = "es" | "en";

const HEADERS = {
  es: [
    "Progresiva [m]", "Caudal [m3/s]", "Cota mínima del cauce [m]", "Cota del agua [m]",
    "Cota crítica [m]", "Cota de energía [m]", "Pendiente de fricción [m/m]", "Velocidad del cauce [m/s]",
    "Área mojada [m2]", "Ancho superficial [m]", "Froude del cauce [-]", "Régimen", "Banderas",
  ],
  en: [
    "Chainage [m]", "Discharge [m3/s]", "Minimum channel elevation [m]", "Water surface elevation [m]",
    "Critical water surface elevation [m]", "Energy grade elevation [m]", "Energy slope [m/m]", "Channel velocity [m/s]",
    "Flow area [m2]", "Top width [m]", "Channel Froude [-]", "Regime", "Flags",
  ],
};

const METADATA = {
  es: {
    case: "Caso", provenance: "Procedencia", solver: "Método de cálculo",
    jump: "Resalto", control: "Control crítico", notice: "Aviso", userData: "datos ingresados por el usuario",
  },
  en: {
    case: "Case", provenance: "Provenance", solver: "Solver",
    jump: "Jump", control: "Control", notice: "Notice", userData: "user-entered data",
  },
};

const format = new Intl.NumberFormat("en-US", { useGrouping: false, minimumFractionDigits: 3, maximumFractionDigits: 3 });
const slopeFormat = new Intl.NumberFormat("en-US", { useGrouping: false, minimumFractionDigits: 6, maximumFractionDigits: 6 });

export function csvNumber(value: number, slope = false): string {
  if (!Number.isFinite(value)) return "";
  return (slope ? slopeFormat : format).format(value);
}

export function csvRecord(fields: readonly string[]): string {
  return fields.map((field) => /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field).join(",");
}

function comments(label: string, value: string): string[] {
  return value.split(/\r\n|\r|\n/).map((line) => csvRecord([`# ${label}`, line]));
}

function stationRecord(row: ProfileRow): string {
  return csvRecord([
    ...[row.chainage, row.discharge, row.minBedElevation, row.waterSurface, row.criticalWaterSurface,
      row.energyElevation].map((value) => csvNumber(value)),
    csvNumber(row.frictionSlope, true),
    ...[row.channelVelocity, row.flowArea, row.topWidth, row.channelFroude].map((value) => csvNumber(value)),
    row.regime, row.flags.join("|"),
  ]);
}

function profileTable(result: ChannelCaseResult): {
  rows: readonly ProfileRow[];
  friction: string;
  summary: readonly [label: "jump" | "control", text: string];
} {
  if (result.regime !== "mixed") {
    return { rows: result.profile.rows, friction: result.profile.frictionMethod, summary: ["jump", "none"] };
  }
  const { profile } = result;
  const friction = profile.subcritical.frictionMethod;
  if (profile.status === "unresolved") {
    return {
      rows: [...profile.supercritical.rows, ...profile.subcritical.rows],
      friction, summary: ["jump", `unresolved (${profile.reason}); rows are the supercritical and subcritical sweeps in that order`],
    };
  }
  if (profile.status === "controlled") {
    const locations = profile.criticalControls.map(({ chainage }) => `${csvNumber(chainage)} m`);
    return { rows: profile.rows, friction, summary: ["control", `interior critical control at ${locations.join(", ")}`] };
  }
  const { chainage, headLoss, normalizedForceMismatch } = profile.jump;
  return {
    rows: profile.rows, friction,
    summary: ["jump", `resolved at ${csvNumber(chainage)} m; head loss ${csvNumber(headLoss)} m; normalized force mismatch ${csvNumber(normalizedForceMismatch, true)}`],
  };
}

/** Export one result. Unresolved mixed flow includes both solver sweeps in sweep order. */
export function channelProfileCsv(
  channelCase: ChannelCase, result: ChannelCaseResult, language: ChannelCsvLanguage = "es",
): string {
  const { friction, summary, rows } = profileTable(result);
  const { contractionCoefficient, expansionCoefficient } = channelCase.solver;
  const boundaries = JSON.stringify(channelCase.boundaries);
  const settings = `regime=${result.regime}; friction=${friction}; contraction=${contractionCoefficient ?? "solver default"}; expansion=${expansionCoefficient ?? "solver default"}; spacing=${channelCase.spacing} m; boundaries=${boundaries}`;
  const labels = METADATA[language];
  return [
    ...comments(labels.case, channelCase.name),
    ...comments(labels.provenance, channelCase.provenance),
    ...comments(labels.solver, settings),
    ...comments(labels[summary[0]], summary[1]),
    ...comments(labels.notice, labels.userData),
    csvRecord(HEADERS[language]),
    ...rows.map(stationRecord),
    "",
  ].join("\r\n");
}
