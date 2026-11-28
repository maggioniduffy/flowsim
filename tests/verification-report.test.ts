import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { loadVerificationReport, verificationReportView } from "../src/ui/verification";
import { verificationStrings } from "../src/ui/verification-i18n";
import { caseMetadata, type CaseId, type VerificationReport } from "../verification/types";

const result: VerificationReport["results"][number] = {
  case: "lake",
  backend: "cpu",
  order: 2,
  resolution: { nx: 16, ny: 8, dx: 1, dy: 1 },
  times: [1],
  metrics: [
    { id: "depth", value: 0, tolerance: 0.001, unit: "m", pass: true },
    { id: "velocity", value: null, tolerance: 0.001, unit: "m/s", pass: false },
  ],
  profile: { axis: "position", quantity: "h", unit: "m", x: [0], numeric: [1], analytic: [1] },
  convergenceRate: null,
  acceptanceResolution: true,
  pass: false,
};
const report: VerificationReport = {
  schemaVersion: 1,
  commitSha: "test",
  date: "2026-11-25T02:18:37.105Z",
  mode: "fast",
  sources: caseMetadata,
  results: [result],
  pass: false,
  gatePassed: false,
};

function serveReport(body: unknown): void {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
}

class TestNode {
  children: (TestNode | string)[] = [];
  attributes: Record<string, string> = {};
  className = "";
  textContent = "";
  href = "";

  constructor(readonly tag: string) {}
  append(...children: (TestNode | string)[]) { this.children.push(...children); }
  insertBefore(child: TestNode, before: TestNode | null) {
    this.children.splice(before === null ? this.children.length : this.children.indexOf(before), 0, child);
  }
  replaceChildren(...children: TestNode[]) { this.children = children; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  addEventListener() { /* These tests inspect the initial render. */ }

  createTHead() { return this.appendElement("thead"); }
  createTBody() { return this.appendElement("tbody"); }
  insertRow() { return this.appendElement("tr"); }

  private appendElement(tag: string): TestNode {
    const child = new TestNode(tag);
    this.append(child);
    return child;
  }

  find(tag: string): TestNode[] {
    return [
      ...(this.tag === tag ? [this] : []),
      ...this.children.flatMap((child) => typeof child === "string" ? [] : child.find(tag)),
    ];
  }
}

function renderReport(loaded: VerificationReport | null, language: "es" | "en", caseId: CaseId = "lake"): TestNode {
  vi.stubGlobal("document", {
    createElement: (tag: string) => new TestNode(tag),
    createElementNS: (_namespace: string, tag: string) => new TestNode(tag),
  });
  return verificationReportView(loaded, { caseId, runs: {} }, language) as unknown as TestNode;
}

afterEach(() => vi.unstubAllGlobals());

it("loads a valid report with numeric and null metric values", async () => {
  serveReport(report);
  await expect(loadVerificationReport()).resolves.toEqual(report);
});

it("loads the shipped report and renders a source link for every case", async () => {
  const json = readFileSync("public/verification-report.json", "utf8");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(json)));

  const loaded = await loadVerificationReport();
  const cases = new Set(loaded.results.map((entry) => entry.case));
  expect(cases.size).toBeGreaterThan(0);

  for (const caseId of cases) {
    const view = renderReport(loaded, "es", caseId);
    const rail = view.find("aside")[0];
    expect(rail?.className).toBe("viewer-rail");
    expect(rail?.find("h1")[0]?.textContent).toBe(verificationStrings.es.title);
    expect(rail?.find("select")).toHaveLength(1);
    const header = view.find("header")[0];
    expect(header?.find("h2")[0]?.textContent).toBe(verificationStrings.es.cases[caseId].name);
    expect(header?.find("a")).toContainEqual(
      expect.objectContaining({ href: loaded.sources[caseId].url }),
    );
  }
});

it("rejects a missing referenced source so the page can render the unavailable state", async () => {
  serveReport({ ...report, sources: { ritter: caseMetadata.ritter } });
  const loaded = loadVerificationReport();
  await expect(loaded).rejects.toThrow("Invalid verification report");
  const view = renderReport(await loaded.catch(() => null), "es");
  expect(view.find("p")).toEqual([
    expect.objectContaining({
      attributes: { role: "status" },
      textContent: verificationStrings.es.unavailable,
    }),
  ]);
});

it.each([
  ["a non-object report", null],
  ["a non-object source map", { ...report, sources: [] }],
  ["a non-string citation", { ...report, sources: { lake: { source: null, url: "https://example.com" } } }],
  ["a non-string source URL", { ...report, sources: { lake: { source: "Source", url: null } } }],
  ["a non-boolean report status", { ...report, gatePassed: "false" }],
])("rejects %s", async (_description, body) => {
  serveReport(body);
  await expect(loadVerificationReport()).rejects.toThrow("Invalid verification report");
});

it.each([
  ["a null entry", null],
  ["an unknown case", { ...result, case: "unknown" }],
  ["a missing backend", { ...result, backend: undefined }],
  ["a missing resolution", { ...result, resolution: undefined }],
  ["a missing time series", { ...result, times: undefined }],
  ["a malformed profile", { ...result, profile: { ...result.profile, numeric: null } }],
  ["a nonnumeric metric value", { ...result, metrics: [{ ...result.metrics[0], value: "0" }] }],
  ["a nonnumeric metric tolerance", { ...result, metrics: [{ ...result.metrics[0], tolerance: null }] }],
  ["a non-string metric unit", { ...result, metrics: [{ ...result.metrics[0], unit: 1 }] }],
  ["a non-boolean metric status", { ...result, metrics: [{ ...result.metrics[0], pass: "false" }] }],
])("rejects %s in any result", async (_description, malformed) => {
  serveReport({ ...report, results: [result, malformed] });
  await expect(loadVerificationReport()).rejects.toThrow("Invalid verification report");
});

it.each([
  ["ritter", "es", verificationStrings.es.ritterSource],
  ["rain", "en", verificationStrings.en.rainSource],
] as const)("renders %s with its localized citation when its source is absent", async (caseId, language, source) => {
  serveReport({
    ...report,
    sources: {},
    results: [{ ...result, case: caseId, profile: null, metrics: [] }],
  });
  const view = renderReport(await loadVerificationReport(), language);
  expect(view.find("a")).toContainEqual(
    expect.objectContaining({ textContent: source, href: caseMetadata[caseId].url }),
  );
});
