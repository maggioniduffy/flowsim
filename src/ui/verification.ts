import {
  caseIds,
  type CaseId,
  type VerificationReport,
  type VerificationResult,
} from "../../verification/types";
import { element } from "./dom";
import type { Language } from "./i18n";
import { verificationStrings } from "./verification-i18n";
import { verificationPlot } from "./verification-plot";

const reportUrl = `${import.meta.env.BASE_URL}verification-report.json`;

export async function loadVerificationReport(): Promise<VerificationReport> {
  const response = await fetch(reportUrl);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const report: VerificationReport = await response.json();
  if (
    report.schemaVersion !== 1 ||
    !Number.isFinite(Date.parse(report.date)) ||
    typeof report.commitSha !== "string" ||
    !["fast", "full"].includes(report.mode) ||
    !Array.isArray(report.results) ||
    !report.sources
  ) {
    throw new Error("Invalid verification report");
  }
  return report;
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
): HTMLElement {
  const t = verificationStrings[language];
  const view = element("main");
  const title = element("h1", t.title);
  view.append(title);
  if (!report) {
    const status = element("p", report === undefined ? t.loading : t.unavailable, "notice");
    status.setAttribute("role", "status");
    view.append(status);
    return view;
  }

  const summary = element("div", undefined, "report-summary");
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
  view.append(summary);

  const cases = caseIds.filter((id) => report.results.some((result) => result.case === id));
  if (!cases.length) {
    view.append(element("p", t.unavailable));
    return view;
  }
  if (!cases.includes(selection.caseId)) selection.caseId = cases[0];
  const tabs = element("div", undefined, "segmented");
  tabs.setAttribute("role", "group");
  tabs.setAttribute("aria-label", t.synthetic);
  const content = element("section", undefined, "card case-card");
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
    const runControl = element("label", t.run, "run-control");
    const picker = element("select");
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
    runControl.append(picker);
    const caseTitle = element("div");
    caseTitle.append(name, caseSource);
    const header = element("header", undefined, "case-header");
    header.append(caseTitle, runControl);
    content.replaceChildren(header, resultArea);
    renderRun();
  }

  view.append(tabs, content);
  renderCase();
  return view;
}
