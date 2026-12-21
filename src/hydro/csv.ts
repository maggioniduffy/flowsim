import { csvComments, csvNumber, csvRecord, csvUserText } from "../core/csv";
import type { HydroCaseV0, HydroControl } from "./case";
import type { HydroRunResult } from "./run";

export type HydroCsvLanguage = "es" | "en";

const LABELS = {
  es: {
    case: "Caso", provenance: "Procedencia", scenario: "Escenario", base: "Caso base",
    rainSource: "Fuente de lluvia", rainPeriod: "Período de lluvia", notice: "Aviso",
    unverified: "datos ingresados por el usuario sin verificar para sitios reales",
    missingPeriod: "sin verificar", time: "Tiempo [min]", date: "Fecha y hora",
    summary: ["Elemento", "Caudal pico [m3/s]", "Tiempo al pico [min]", "Volumen de salida [m3]",
      "Área aportante [km2]", "Lluvia [mm]", "Pérdidas [mm]", "Exceso [mm]",
      "Volumen de escorrentía directa [m3]", "Volumen de caudal base [m3]"],
  },
  en: {
    case: "Case", provenance: "Provenance", scenario: "Scenario", base: "Base case",
    rainSource: "Rain source", rainPeriod: "Rain period", notice: "Notice",
    unverified: "user-entered data unverified for real sites",
    missingPeriod: "unverified", time: "Time [min]", date: "Date-time",
    summary: ["Element", "Peak discharge [m3/s]", "Time to peak [min]", "Outflow volume [m3]",
      "Contributing area [km2]", "Rain [mm]", "Losses [mm]", "Excess [mm]",
      "Direct runoff volume [m3]", "Base flow volume [m3]"],
  },
};

function metadata(caseData: HydroCaseV0, runs: readonly HydroRunResult[], language: HydroCsvLanguage): string[] {
  const labels = LABELS[language];
  const comments = (label: string, value: string) => csvComments(label, value, csvUserText);
  return [
    ...comments(labels.case, caseData.name),
    ...comments(labels.provenance, caseData.provenance),
    ...runs.flatMap(({ scenario, rain }) => [
      ...comments(labels.scenario, scenario?.name ?? labels.base),
      ...rain.flatMap(({ source, period }) => [
        ...comments(labels.rainSource, source),
        ...comments(labels.rainPeriod, period || labels.missingPeriod),
      ]),
    ]),
    ...comments(labels.notice, labels.unverified),
  ];
}

/** Use exact decimal offsets on the case's local clock, including fractions below a millisecond. */
function timestampFormatter({ start, timeStepMinutes }: HydroControl): (step: number) => string {
  const [, date, hour, minute, second = "00", fraction = "", offset] =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(start)!;
  const offsetText = offset === "Z" ? offset : `${offset.slice(0, 3)}:${offset.slice(3).replace(":", "") || "00"}`;
  const localSeconds = Date.parse(`${date}T${hour}:${minute}:${second}Z`) / 1000;
  const [mantissa, exponent = "0"] = timeStepMinutes.toString().split("e");
  const [whole, decimal = ""] = mantissa.split(".");
  const stepPlaces = decimal.length - Number(exponent);
  const places = Math.max(fraction.length, stepPlaces);
  const scale = 10n ** BigInt(places);
  const fractionTicks = BigInt(fraction.padEnd(places, "0"));
  const stepTicks = BigInt(whole + decimal) * 60n * 10n ** BigInt(places - stepPlaces);
  return (step) => {
    const elapsed = fractionTicks + BigInt(step) * stepTicks;
    const seconds = localSeconds + Number(elapsed / scale);
    const digits = (elapsed % scale).toString().padStart(places, "0").replace(/0+$/, "");
    const clock = new Date(seconds * 1000).toISOString().slice(0, -5);
    return `${clock}${digits ? "." + digits : ""}${offsetText}`;
  };
}

/** Export instantaneous outflows in case element order for one run of the supplied case. */
export function hydrographCsv(caseData: HydroCaseV0, run: HydroRunResult, language: HydroCsvLanguage = "es"): string {
  const labels = LABELS[language];
  const timestamp = timestampFormatter(caseData.control);
  const columns = caseData.elements.map(({ id }) => run.elements.get(id)!.outflowM3s);
  const rows = run.timesMinutes.map((time, i) => csvRecord([
    csvNumber(time), timestamp(i), ...columns.map((series) => csvNumber(series[i])),
  ]));
  return [
    ...metadata(caseData, [run], language),
    csvRecord([labels.time, labels.date, ...caseData.elements.map(({ name }) => csvUserText(`${name} [m3/s]`))]),
    ...rows, "",
  ].join("\r\n");
}

/** Compare element summaries from runs of the same case. Subbasin-only columns are empty elsewhere. */
export function hydroSummaryCsv(caseData: HydroCaseV0, runs: readonly HydroRunResult[], language: HydroCsvLanguage = "es"): string {
  const labels = LABELS[language];
  const rows = runs.flatMap(({ scenario, elements }) => caseData.elements.map(({ id, name }) => {
    const element = elements.get(id)!;
    const summary = element.summary;
    const subbasinFields = element.kind === "subbasin" ? [
      element.summary.rainDepthMm, element.summary.lossDepthMm, element.summary.excessDepthMm,
      element.summary.directRunoffVolumeM3, element.summary.baseflowVolumeM3,
    ].map((value) => csvNumber(value)) : ["", "", "", "", ""];
    return csvRecord([
      csvUserText(scenario?.name ?? labels.base), csvUserText(name), csvNumber(summary.peakM3s),
      summary.timeToPeakMinutes === null ? "" : csvNumber(summary.timeToPeakMinutes),
      csvNumber(summary.outflowVolumeM3), csvNumber(summary.contributingAreaKm2), ...subbasinFields,
    ]);
  }));
  return [...metadata(caseData, runs, language), csvRecord([labels.scenario, ...labels.summary]), ...rows, ""].join("\r\n");
}
