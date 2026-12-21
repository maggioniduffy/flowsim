import type { HydroCaseV0, HydroRunResult } from "../../hydro";
import type { createHydroController } from "../../results/hydro-controller";
import { button, choice, download, grid } from "../channel/controls";
import { element } from "../dom";
import { hydroStrings } from "../hydrology-i18n";
import type { Language } from "../i18n";
import { plotChart, type PlotOptions } from "../plot/chart";

type Controller = ReturnType<typeof createHydroController>;
type Result = NonNullable<Controller["state"]["result"]>;
export interface ResultSelection { element?: string; rain?: string; rainRun: number; exportRun: number }

export function dataTable(headers: readonly string[], rowCount: number, rowAt: (row: number) => string[],
  more: string, labelColumns = 0): HTMLElement {
  const table = element("table", undefined, "channel-table");
  const head = table.createTHead().insertRow();
  for (const header of headers) {
    const th = element("th", header);
    th.scope = "col";
    head.append(th);
  }
  const body = table.createTBody();
  const scroll = element("div", undefined, "table-scroll");
  scroll.append(table);
  const wrapper = element("div", undefined, "hydro-table");
  wrapper.append(scroll);
  let shown = 0;
  function appendRows(limit: number): void {
    const rows = document.createDocumentFragment();
    for (let i = shown; i < Math.min(rowCount, shown + limit); i++) {
      const row = element("tr");
      rowAt(i).forEach((value, j) => {
        const cell = element(j === 0 ? "th" : "td", value, j < labelColumns ? "hydro-table-label" : "num");
        if (cell instanceof HTMLTableCellElement && j === 0) cell.scope = "row";
        row.append(cell);
      });
      rows.append(row);
    }
    shown = Math.min(rowCount, shown + limit);
    body.append(rows);
  }
  appendRows(100);
  if (shown < rowCount) {
    const next = button(more, () => {
      appendRows(250);
      if (shown === rowCount) {
        scroll.tabIndex = 0;
        scroll.focus();
        next.remove();
      }
    });
    wrapper.append(next);
  }
  if (headers.length > 3) scroll.tabIndex = 0;
  return wrapper;
}

function tableDetails(title: string, build: () => HTMLElement): HTMLDetailsElement {
  const details = element("details", undefined, "hydro-data");
  details.append(element("summary", title));
  details.addEventListener("toggle", () => {
    if (details.open && details.children.length === 1) details.append(build());
  });
  return details;
}

function flowValues(data: HydroCaseV0, run: HydroRunResult) {
  const outlet = data.elements.find(({ kind }) => kind === "outlet")!;
  return run.elements.get(outlet.id)!.summary;
}

type NameLookup = (collection: "elements" | "hyetographs" | "scenarios", id: string, fallback: string) => string;

export function hydroResults(
  snapshot: Result, current: ResultSelection, language: Language, controller: Controller, redraw: (focus: string) => void,
  layoutSignal: AbortSignal, displayName: NameLookup = (_collection, _id, fallback) => fallback,
): HTMLElement[] {
  const { caseData, runs } = snapshot;
  const t = hydroStrings[language];
  const value = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 }).format;
  const whole = new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format;
  const exact = new Intl.NumberFormat(language, { maximumSignificantDigits: 12 }).format;
  const volume = (m3: number) => m3 >= 1000 ? whole(m3) : value(m3);
  const time = (minutes: number | null) => minutes === null ? t.noPeak : exact(minutes);
  const runName = ({ scenario }: HydroRunResult) => scenario ? displayName("scenarios", scenario.id, scenario.name) : t.base;
  const elementName = ({ id, name }: { id: string; name: string }) => displayName("elements", id, name);
  const readoutFormat = { formatX: exact, formatY: value };
  const runOptions = runs.map((run, index) => [String(index), runName(run)] as const);
  const metadata = element("section", undefined, "notice hydro-source");
  const sourceTitle = element("strong", caseData.name);
  metadata.append(sourceTitle);
  if (caseData.name !== caseData.provenance) metadata.append(element("p", caseData.provenance));
  metadata.append(element("p", `${caseData.control.start} – ${caseData.control.end}`, "num"));
  const provenance = element("ul");
  for (const run of runs) {
    for (const rain of run.rain) {
      const name = displayName("hyetographs", rain.id, caseData.hyetographs.find(({ id }) => id === rain.id)!.name);
      provenance.append(element("li",
        `${runName(run)} · ${name} · ${t.source} ${rain.source} · ${rain.period ? `${t.period} ${rain.period}` : t.unspecifiedPeriod}`));
    }
  }
  metadata.append(provenance);

  const metrics = element("section");
  metrics.dataset.testid = "hydro-outlet";
  metrics.append(element("h3", `${t.outlet} · ${runName(runs[0])}`));
  const cards = element("div", undefined, "hydro-metrics");
  const base = flowValues(caseData, runs[0]);
  for (const [label, amount, unit] of [
    [t.peak, value(base.peakM3s), "m³/s"],
    [t.peakTime, time(base.timeToPeakMinutes), base.timeToPeakMinutes === null ? "" : "min"],
    [t.volume, volume(base.outflowVolumeM3), "m³"],
  ]) {
    const cell = element("div");
    cell.append(element("span", label.replace(/ \([^()]*\)$/, ""), "muted"),
      element("strong", unit ? `${amount} ${unit}` : amount, "num"));
    cards.append(cell);
  }
  metrics.append(cards);

  const outlet = caseData.elements.find(({ kind }) => kind === "outlet")!;
  const selected = caseData.elements.find(({ id }) => id === current.element) ?? outlet;
  const basins = caseData.elements.filter(({ kind }) => kind === "subbasin");
  const rainId = selected.kind === "subbasin" ? selected.id
    : basins.find(({ id }) => id === current.rain)?.id ?? basins[0].id;
  const rainRun = runs[current.rainRun] ?? runs[0];
  const charts = element("section", undefined, "hydro-charts");
  const controls = [];
  if (selected.kind !== "subbasin" && basins.length > 1) controls.push(choice(t.inspectRain, rainId,
    basins.map(basin => [basin.id, elementName(basin)]), (id) => { current.rain = id; redraw("result-rain"); }, "result-rain"));
  if (runs.length > 1) controls.push(choice(t.rainScenario, String(runs.indexOf(rainRun)), runOptions,
    id => { current.rainRun = Number(id); redraw("result-rain-run"); }, "result-rain-run"));
  if (controls.length) charts.append(grid(...controls));

  const times = runs[0].timesMinutes;
  const timeDomain = [times[0], times[times.length - 1]] as const;
  const rain = rainRun.elements.get(rainId)!;
  if (rain.kind === "subbasin") {
    const { lossDepth, excessDepth } = t;
    const rainSeries: PlotOptions["series"] = [
      { name: lossDepth, style: "loss", values: Array.from(rain.lossesMm, (depth, i) => [times[i], depth]) },
      { name: excessDepth, style: "excess", values: Array.from(rain.excessMm, (depth, i) => [times[i], depth]) },
    ];
    const basin = basins.find(({ id }) => id === rainId)!;
    charts.append(plotChart({
      title: `${t.rainTitle} · ${elementName(basin)}`, language, xLabel: t.time, yLabel: t.rainUnit,
      series: rainSeries, timeDomain, barBounds: times, readoutFormat, layoutSignal,
    }, "hydro"), tableDetails(t.rainData, () => dataTable(
      [t.time, t.intervalEnd, lossDepth, excessDepth], rain.lossesMm.length,
      i => [exact(times[i]), exact(times[i + 1]), value(rain.lossesMm[i]), value(rain.excessMm[i])], t.showMore,
    )));
  }

  const palette = ["scenario-1", "scenario-2", "scenario-3"] as const;
  type ScenarioStyle = typeof palette[number];
  const styles = new Map<string, ScenarioStyle>();
  const active = new Set(runs.map(({ scenario }) => scenario?.id));
  // Keep the first three case scenarios in their own slots even when some are unchecked.
  caseData.scenarios.slice(0, palette.length).forEach(({ id }, index) => {
    if (active.has(id)) styles.set(id, palette[index]);
  });
  const freeStyles = palette.filter(style => ![...styles.values()].includes(style));
  for (const { scenario } of runs) {
    if (scenario && !styles.has(scenario.id)) styles.set(scenario.id, freeStyles.shift()!);
  }
  const flow: PlotOptions["series"] = runs.map(run => ({
    name: runName(run), style: run.scenario ? styles.get(run.scenario.id)! : "water",
    values: run.elements.get(selected.id)!.outflowM3s.map((q, j) => [times[j], q]),
  }));
  charts.append(plotChart({
    title: `${t.flowTitle} · ${elementName(selected)}`, language, xLabel: t.time, yLabel: t.flowUnit, series: flow,
    timeDomain, readoutFormat, layoutSignal,
  }, "hydro"));
  if (flow.some(({ values }) => values.some(([, q]) => q < 0))) {
    charts.append(element("p", t.negativeFlow, "notice"));
  }
  charts.append(tableDetails(t.flowData, () => dataTable([t.time, ...flow.map(({ name }) => `${name} (m³/s)`)],
    times.length, i => [exact(times[i]), ...flow.map(row => value(row.values[i][1]))], t.showMore)));

  const summary = element("section", undefined, "hydro-charts");
  const ordered = [outlet, ...caseData.elements.filter(({ id }) => id !== outlet.id)];
  const columns = [t.element, t.scenario, t.peak, t.peakTime, t.volume, t.lossDepth];
  summary.append(element("h3", t.summary), dataTable(columns, ordered.length * runs.length, i => {
    const item = ordered[Math.floor(i / runs.length)];
    const run = runs[i % runs.length];
    const result = run.elements.get(item.id)!;
    const s = result.summary;
    return [elementName(item), runName(run), value(s.peakM3s), time(s.timeToPeakMinutes),
      volume(s.outflowVolumeM3), result.kind === "subbasin" ? value(result.summary.lossDepthMm) : "—"];
  }, t.showMore, 2));

  const files = element("section", undefined, "hydro-charts");
  const csv = (kind: "hydrograph" | "summary") => {
    const file = kind === "hydrograph" ? controller.hydrograph(current.exportRun, language) : controller.summary(language);
    if (file) download(file, "text/csv;charset=utf-8");
  };
  const fileActions = element("div", undefined, "channel-actions");
  fileActions.append(button(t.flowCsv, () => csv("hydrograph")), button(t.summaryCsv, () => csv("summary")));
  files.append(element("h3", t.downloads));
  if (runs.length > 1) files.append(choice(t.exportRun, String(current.exportRun), runOptions,
    id => { current.exportRun = Number(id); }, "result-csv"));
  files.append(fileActions);

  return [metrics, metadata, charts, summary, files];
}
