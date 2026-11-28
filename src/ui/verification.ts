import {
  caseIds,
  caseMetadata,
  type CaseId,
  type VerificationReport,
  type VerificationResult,
} from "../../verification/types";
import { element } from "./dom";
import type { Language } from "./i18n";
import { verificationStrings } from "./verification-i18n";
import { verificationPlot } from "./verification-plot";

const reportUrl = `${import.meta.env.BASE_URL}verification-report.json`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isFiniteNumber);
}

function isProfile(value: unknown): value is NonNullable<VerificationResult["profile"]> {
  return isRecord(value) &&
    typeof value.axis === "string" &&
    typeof value.quantity === "string" &&
    typeof value.unit === "string" &&
    isNumberArray(value.x) &&
    isNumberArray(value.numeric) &&
    isNumberArray(value.analytic) &&
    value.x.length > 0 &&
    value.x.length === value.numeric.length &&
    value.x.length === value.analytic.length;
}

function isMetric(value: unknown): value is VerificationResult["metrics"][number] {
  return isRecord(value) &&
    typeof value.id === "string" &&
    (value.value === null || isFiniteNumber(value.value)) &&
    isFiniteNumber(value.tolerance) &&
    typeof value.unit === "string" &&
    typeof value.pass === "boolean";
}

function isResult(value: unknown): value is VerificationResult {
  if (!isRecord(value)) return false;
  const { resolution, fixedSteps } = value;
  return caseIds.some((id) => id === value.case) &&
    (value.backend === "cpu" || value.backend === "gpu") &&
    (value.order === 1 || value.order === 2) &&
    isRecord(resolution) &&
    isFiniteNumber(resolution.nx) && isFiniteNumber(resolution.ny) &&
    isFiniteNumber(resolution.dx) && isFiniteNumber(resolution.dy) &&
    isNumberArray(value.times) && value.times.length > 0 &&
    (fixedSteps === undefined ||
      (isRecord(fixedSteps) && isFiniteNumber(fixedSteps.count) && isFiniteNumber(fixedSteps.dt))) &&
    Array.isArray(value.metrics) && value.metrics.every(isMetric) &&
    (value.profile === null || isProfile(value.profile)) &&
    (value.convergenceRate === null || isFiniteNumber(value.convergenceRate)) &&
    typeof value.acceptanceResolution === "boolean" &&
    typeof value.pass === "boolean" &&
    (value.error === undefined || typeof value.error === "string");
}

export async function loadVerificationReport(): Promise<VerificationReport> {
  const response = await fetch(reportUrl);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const report: unknown = await response.json();
  if (
    !isRecord(report) ||
    report.schemaVersion !== 1 ||
    typeof report.date !== "string" ||
    !Number.isFinite(Date.parse(report.date)) ||
    typeof report.commitSha !== "string" ||
    (report.mode !== "fast" && report.mode !== "full") ||
    typeof report.pass !== "boolean" ||
    typeof report.gatePassed !== "boolean" ||
    !Array.isArray(report.results) ||
    !report.results.every(isResult) ||
    !isRecord(report.sources)
  ) {
    throw new Error("Invalid verification report");
  }

  const referencedCases = new Set(report.results.map((result) => result.case));
  const sources = { ...report.sources, ...caseMetadata };
  for (const id of caseIds) {
    const entry = report.sources[id];
    if (isRecord(entry) && typeof entry.source === "string" && typeof entry.url === "string") {
      sources[id] = {
        ...entry,
        name: typeof entry.name === "string" ? entry.name : caseMetadata[id].name,
        source: entry.source,
        url: entry.url,
      };
    } else if (referencedCases.has(id) && id !== "ritter" && id !== "rain") {
      throw new Error("Invalid verification report");
    }
  }
  return {
    schemaVersion: report.schemaVersion,
    commitSha: report.commitSha,
    date: report.date,
    mode: report.mode,
    sources,
    results: report.results,
    pass: report.pass,
    gatePassed: report.gatePassed,
  };
}

export interface ReportSelection {
  caseId: CaseId;
  runs: Partial<Record<CaseId, number>>;
}

function metricTable(result: VerificationResult, language: Language): HTMLElement {
  const t = verificationStrings[language];
  const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 5 });
  const scientific = new Intl.NumberFormat(language, {
    notation: "scientific",
    maximumSignificantDigits: 5,
  });
  const percentage = new Intl.NumberFormat(language, {
    style: "percent",
    maximumSignificantDigits: 5,
  });
  const scientificPercentage = new Intl.NumberFormat(language, {
    style: "percent",
    notation: "scientific",
    maximumSignificantDigits: 5,
  });
  function display(value: number | null, unit: string): string {
    if (value === null) return "—";
    if (unit === "fraction") {
      return (value > 0 && value < 1e-5 ? scientificPercentage : percentage).format(value);
    }
    const number = Math.abs(value) < 0.001 && value !== 0 ? scientific : format;
    return `${number.format(value)} ${unit === "cells" ? t.cells : unit}`;
  }

  const table = element("table");
  const header = table.createTHead().insertRow();
  for (const title of [t.metric, t.value, t.tolerance, t.status]) {
    const cell = element("th", title);
    cell.scope = "col";
    header.append(cell);
  }
  const body = table.createTBody();
  const metricNames: Readonly<Record<string, string>> = t.metricNames;
  for (const metric of result.metrics) {
    const row = body.insertRow();
    const cell = element("th", metricNames[metric.id] ?? metric.id);
    cell.scope = "row";
    row.append(
      cell,
      element("td", display(metric.value, metric.unit), "num"),
      element("td", display(metric.tolerance, metric.unit), "num"),
      element("td", metric.pass ? t.pass : t.fail),
    );
  }
  const scroll = element("div", undefined, "table-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", t.metrics);
  scroll.append(table);
  return scroll;
}

export function verificationReportView(
  report: VerificationReport | null | undefined,
  selection: ReportSelection,
  language: Language,
  diagnostic?: HTMLElement,
): HTMLElement {
  const t = verificationStrings[language];
  const view = element("main", undefined, "verification-layout");
  const rail = element("aside", undefined, "viewer-rail");
  rail.append(element("h1", t.title));
  const content = element("section", undefined, "card case-card");
  view.append(rail, content);
  if (diagnostic) rail.append(diagnostic);
  if (!report) {
    const status = element("p", report === undefined ? t.loading : t.unavailable, "notice");
    status.setAttribute("role", "status");
    content.append(status);
    return view;
  }

  const summary = element("section", undefined, "rail-block");
  summary.append(element("h2", t.report));
  let message: string = t.gateBlocked;
  if (report.mode === "fast") message = report.pass ? t.quickPassed : t.quickFailed;
  else if (report.gatePassed) message = t.gatePassed;
  else if (!report.pass) message = `${t.gateBlocked} ${t.gateFailed}`;
  summary.append(element("p", message, "notice"));
  const provenance = element("p", undefined, "muted provenance");
  const date = element("time", new Intl.DateTimeFormat(language, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(report.date)));
  date.dateTime = report.date;
  const commit = element("code", report.commitSha, "num");
  const download = element("a", "JSON");
  download.href = reportUrl;
  download.download = "verification-report.json";
  provenance.append(report.mode === "fast" ? t.quick : t.full, " · ", date, " UTC · ", commit, " · ", download);
  summary.append(provenance);
  rail.insertBefore(summary, diagnostic ?? null);

  const cases = caseIds.filter((id) => report.results.some((result) => result.case === id));
  if (!cases.length) {
    content.append(element("p", t.unavailable));
    return view;
  }
  if (!cases.includes(selection.caseId)) selection.caseId = cases[0];
  const caseSelector = element("section", undefined, "rail-block");
  const tabs = element("div", undefined, "segmented");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", t.synthetic);
  caseSelector.append(element("h2", t.caseSelector), tabs);
  const runControl = element("section", undefined, "rail-block run-control");
  const runHeading = element("h2");
  const runLabel = element("label", t.run);
  runLabel.htmlFor = "verification-run";
  runHeading.append(runLabel);
  rail.insertBefore(caseSelector, diagnostic ?? null);
  rail.insertBefore(runControl, diagnostic ?? null);
  content.setAttribute("aria-labelledby", "case-name");
  const buttons = cases.map((id) => {
    const button = element("button", t.cases[id].short);
    button.type = "button";
    button.setAttribute("aria-pressed", String(id === selection.caseId));
    button.addEventListener("click", () => {
      selection.caseId = id;
      buttons.forEach((tab, index) =>
        tab.setAttribute("aria-pressed", String(cases[index] === id)),
      );
      renderCase();
    });
    tabs.append(button);
    return button;
  });

  function renderCase(): void {
    if (!report) return;
    const id = selection.caseId;
    const runs = report.results.filter((result) => result.case === id);
    const name = element("h2", t.cases[id].name);
    name.id = "case-name";
    const sourceName = id === "ritter" ? t.ritterSource : id === "rain" ? t.rainSource : report.sources[id].source;
    const source = element("a", sourceName);
    source.href = report.sources[id].url;
    const caseSource = element("p", undefined, "muted");
    caseSource.append(`${t.synthetic} · ${t.source} `, source);
    const picker = element("select");
    picker.id = "verification-run";
    for (const [index, run] of runs.entries()) {
      const label = `${run.backend.toUpperCase()} · ${t.order} ${run.order} · ${run.resolution.nx} × ${run.resolution.ny}`;
      const option = element("option", label);
      option.value = String(index);
      picker.append(option);
    }
    const first = runs.findIndex((run) => run.acceptanceResolution && run.backend === "cpu" && run.order === 2);
    picker.selectedIndex = selection.runs[id] ?? Math.max(0, first);
    const resultArea = element("div", undefined, "run-details");
    function renderRun(): void {
      const result = runs[picker.selectedIndex];
      if (!result) return;
      const format = new Intl.NumberFormat(language, { maximumFractionDigits: 4 });
      const duration = result.times[result.times.length - 1];
      const period = element("p", `${t.period} 0–${format.format(duration)} s`, "muted");
      if (result.acceptanceResolution) period.append(` · ${t.acceptanceMesh}`);
      resultArea.replaceChildren(period);
      if (result.error) {
        const info = element("details");
        info.append(element("summary", t.simulationError), element("p", result.error));
        resultArea.append(info);
      }
      const grid = element("div", undefined, "result-grid");
      if (result.profile) {
        const plot = element("section", undefined, "result-panel");
        plot.append(
          element("h3", result.profile.axis === "time" ? t.fullSeries : t.snapshot),
          verificationPlot(result.profile, language),
        );
        grid.append(plot);
      }
      if (result.metrics.length) {
        const metrics = element("section", undefined, "result-panel");
        metrics.append(element("h3", t.metrics), metricTable(result, language));
        if (result.convergenceRate !== null) {
          const convergence = element("p", undefined, "muted");
          convergence.append(
            `${t.convergence} `,
            element("span", format.format(result.convergenceRate), "num"),
          );
          metrics.append(convergence);
        }
        grid.append(metrics);
      }
      resultArea.append(grid);
    }
    picker.addEventListener("change", () => {
      selection.runs[id] = picker.selectedIndex;
      renderRun();
    });
    runControl.replaceChildren(runHeading, picker);
    const header = element("header", undefined, "case-header");
    header.append(name, caseSource);
    content.replaceChildren(header, resultArea);
    renderRun();
  }

  renderCase();
  return view;
}
