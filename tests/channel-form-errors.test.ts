import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { issueMessage } from "../src/ui/channel/form-errors";
import { channelDraft } from "../src/ui/channel/draft";
import { channelEditor } from "../src/ui/channel/editor";
import { channelIssues, channelStrings } from "../src/ui/i18n";

class Node {
  children: Node[] = [];
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  listeners: Record<string, () => void> = {};
  classList = { add() {} };
  className = "";
  textContent = "";
  value = "";
  constructor(readonly tag: string) {}
  append(...children: (Node | string)[]) {
    for (const child of children) {
      if (typeof child === "string") this.textContent += child;
      else this.children.push(child);
    }
  }
  setAttribute(key: string, value: string) { this.attributes[key] = value; }
  addEventListener(event: string, callback: () => void) { this.listeners[event] = callback; }
  querySelector(tag: string) { return elements(this, tag)[0] ?? null; }
}
function elements(root: Node, tag: string): Node[] {
  return [...(root.tag === tag ? [root] : []), ...root.children.flatMap(child => elements(child, tag))];
}

beforeEach(() => {
  vi.stubGlobal("document", { createElement: (tag: string) => new Node(tag) });
  vi.stubGlobal("HTMLInputElement", Node);
});
afterEach(() => vi.unstubAllGlobals());

it.each([
  ["boundaries.upstream", "Condición de borde (aguas arriba)", "Upstream boundary condition"],
  ["boundaries.downstream.stage", "Cota de agua (m)", "Water surface elevation (m)"],
  ["geometry.baseWidth", "Ancho de base (m)", "Bottom width (m)"],
  ["bed.reaches[1].slope", "Pendiente del lecho (m/m)", "Bed slope (m/m)"],
  ["discharges[0]", "Caudal (m³/s)", "Discharge (m³/s)"],
  ["geometry.sections[1].points[2].z", "Cota z (m)", "Elevation z (m)"],
  ["geometry.sections[0].roughness[1].end", "Fin (s, m)", "End (s, m)"],
  ["bed.elevations[0]", "Cota del fondo aguas arriba (m)", "Upstream invert (m)"],
  ["bed.elevations[1]", "Cota del fondo (m)", "Bed invert (m)"],
  ["solver.expansionCoefficient", "Coeficiente de expansión", "Expansion coefficient"],
] as const)("names the visible field for %s in both languages", (path, es, en) => {
  for (const [language, label] of [["es", es], ["en", en]] as const) {
    const message = issueMessage({ code: "CASE_REQUIRED", path }, language) as unknown as Node;
    expect(message.textContent).toContain(label);
    expect(message.textContent).toContain(channelIssues[language].CASE_REQUIRED);
    expect(message.textContent).not.toContain(path);
    expect(elements(message, "code")).toHaveLength(0);
  }
});

const actions = { edit() {}, redraw() {}, load() {}, save() {}, run() {}, setAdvanced() {} };

it("starts both boundaries unselected on switching a new draft to mixed flow", () => {
  const draft = channelDraft();
  const t = channelStrings.es;
  const draw = () => channelEditor(draft, "es", false, actions) as unknown as Node;
  const regime = elements(draw(), "select").find(node => node.dataset.channelFocus === "regime")!;
  regime.value = "mixed";
  regime.listeners.change();
  const mixedSelects = elements(draw(), "select").filter(node =>
    node.children[0]?.textContent === t.chooseBoundary);
  expect(mixedSelects.map(node => node.value)).toEqual(["", ""]);
});

it("describes bad provenance without asking for the case name", () => {
  const message = issueMessage({ code: "CASE_STRING", path: "provenance" }, "en");
  expect(message.textContent).toBe("Data source and period: Enter valid text.");
});

it("names the nearest known group for unknown properties in imported cases", () => {
  const message = issueMessage({ code: "CASE_UNKNOWN_KEY", path: "geometry.sections[1].extra" }, "es");
  expect(message.textContent).toBe("Sección: Este campo no se admite en esta ubicación.");
});

it("keeps an explicitly selected downstream condition when changing to mixed flow", () => {
  const draft = channelDraft();
  const draw = () => elements(channelEditor(draft, "en", false, actions) as unknown as Node, "select");
  const downstream = draw().find(node => node.dataset.channelFocus === "boundaries.downstream")!;
  downstream.value = "critical";
  downstream.listeners.change();
  const regime = draw().find(node => node.dataset.channelFocus === "regime")!;
  regime.value = "mixed";
  regime.listeners.change();
  expect(draw().find(node => node.dataset.channelFocus === "boundaries.downstream")?.value).toBe("critical");
});
