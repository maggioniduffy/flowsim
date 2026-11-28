import { afterEach, expect, it, vi } from "vitest";

vi.mock("../src/gpu/device", () => ({
  initGpu: () => new Promise(() => {}),
}));
vi.mock("../src/ui/viewer/viewer", () => ({
  mountViewer: () => ({ update() {} }),
}));
vi.mock("../src/ui/channel/page", () => ({
  mountChannel: () => ({ view: document.createElement("main"), update() {} }),
}));
vi.mock("../src/ui/verification", () => ({
  loadVerificationReport: async () => null,
  verificationReportView: () => document.createElement("main"),
}));

class TestElement {
  children: TestElement[] = [];
  attributes = new Map<string, string>();
  classList = { add() {} };
  dataset: Record<string, string> = {};
  textContent = "";
  href = "";

  constructor(readonly tag: string) {}

  append(...children: TestElement[]) { this.children.push(...children); }
  replaceChildren(...children: TestElement[]) { this.children = children; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener() {}
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["/", "/", "viewer"],
  ["/viewer", "/", "viewer"],
  ["/viewer/", "/", "viewer"],
  ["/channel", "/", "channel"],
  ["/verification/", "/", "verification"],
  ["/unknown", "/", "viewer"],
  ["/flowsim", "/flowsim/", "viewer"],
  ["/flowsim/", "/flowsim/", "viewer"],
  ["/flowsim/channel/", "/flowsim", "channel"],
  ["/flowsim/verification", "/flowsim/", "verification"],
  ["/flowsim-extra/channel", "/flowsim/", "viewer"],
])("resolves %s under the base %s to %s", async (pathname, base, route) => {
  const { resolveRoute } = await import("../src/ui/route");
  expect(resolveRoute(pathname, base)).toBe(route);
});

it.each([
  ["/", "viewer"],
  ["/viewer/", "viewer"],
  ["/channel", "channel"],
  ["/verification", "verification"],
])("renders the same header links on %s with %s current", async (pathname, current) => {
  vi.resetModules();
  const app = new TestElement("div");
  vi.stubGlobal("location", { pathname, search: "?lang=en" });
  vi.stubGlobal("document", {
    body: new TestElement("body"),
    documentElement: new TestElement("html"),
    querySelector: () => app,
    createElement: (tag: string) => new TestElement(tag),
    createElementNS: (_namespace: string, tag: string) => new TestElement(tag),
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));

  await import("../src/main");
  await vi.dynamicImportSettled();

  const [header] = app.children;
  const [brand, actions] = header.children;
  const [navigation, preferences] = actions.children;
  expect(brand.href).toBe("/?lang=en");
  expect(navigation.tag).toBe("nav");
  expect(navigation.children.map(node => [
    node.tag, node.textContent, node.href, node.attributes.get("aria-current"),
  ])).toEqual([
    ["a", "Viewer", "/viewer?lang=en", current === "viewer" ? "page" : undefined],
    ["a", "Channel profiles", "/channel?lang=en", current === "channel" ? "page" : undefined],
    ["a", "Verification", "/verification?lang=en", current === "verification" ? "page" : undefined],
  ]);
  expect(preferences.children.map(node => [node.tag, node.textContent])).toEqual([
    ["button", "Dark theme"],
    ["button", "Español"],
  ]);
});
