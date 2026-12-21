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
vi.mock("../src/ui/hydrology/page", () => ({
  mountHydrology: () => ({ view: document.createElement("main"), update() {} }),
}));
vi.mock("../src/ui/verification", () => ({
  loadVerificationReport: async () => null,
  verificationReportView: () => document.createElement("main"),
}));

class TestElement extends EventTarget {
  children: TestElement[] = [];
  attributes = new Map<string, string>();
  classList = { add() {} };
  dataset: Record<string, string> = {};
  textContent = "";
  href = "";
  hidden = false;

  constructor(readonly tag: string) { super(); }

  append(...children: TestElement[]) { this.children.push(...children); }
  replaceChildren(...children: TestElement[]) { this.children = children; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return name === "data-testid" ? this.dataset.testid : this.attributes.get(name); }
  focus() { testDocument.activeElement = this; }
}

const testDocument = Object.assign(new EventTarget(), { activeElement: undefined as TestElement | undefined });

async function loadApp(pathname: string, search = "?lang=en"): Promise<TestElement> {
  vi.resetModules();
  const app = new TestElement("div");
  testDocument.activeElement = undefined;
  vi.stubGlobal("location", { pathname, search, href: `http://localhost${pathname}${search}` });
  vi.stubGlobal("document", Object.assign(testDocument, {
    body: new TestElement("body"),
    documentElement: new TestElement("html"),
    querySelector: () => app,
    createElement: (tag: string) => new TestElement(tag),
    createElementNS: (_namespace: string, tag: string) => new TestElement(tag),
  }));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  await import("../src/main");
  await vi.dynamicImportSettled();
  return app;
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["/", "/", "viewer"],
  ["/viewer", "/", "viewer"],
  ["/viewer/", "/", "viewer"],
  ["/channel", "/", "channel"],
  ["/verification/", "/", "verification"],
  ["/hydrology", "/", "hydrology"],
  ["/hydrology/", "/", "hydrology"],
  ["/unknown", "/", "viewer"],
  ["/flowsim", "/flowsim/", "viewer"],
  ["/flowsim/", "/flowsim/", "viewer"],
  ["/flowsim/channel/", "/flowsim", "channel"],
  ["/flowsim/verification", "/flowsim/", "verification"],
  ["/flowsim/hydrology/", "/flowsim/", "hydrology"],
  ["/flowsim-extra/hydrology", "/flowsim/", "viewer"],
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
  ["/hydrology", "hydrology"],
])("renders the same header links on %s with %s current", async (pathname, current) => {
  const app = await loadApp(pathname);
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
    ["a", "Hydrology", "/hydrology?lang=en", current === "hydrology" ? "page" : undefined],
    ["a", "Verification", "/verification?lang=en", current === "verification" ? "page" : undefined],
  ]);
  expect(preferences.children[0].getAttribute("aria-label")).toBe("Menu");
});

it("opens the preferences menu and closes it with Escape or the menu button", async () => {
  const app = await loadApp("/", "");
  const [menu, dropdown] = app.children[0].children[1].children[1].children;
  expect(menu.getAttribute("aria-label")).toBe("Menú");
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(dropdown.hidden).toBe(true);
  menu.dispatchEvent(new Event("click"));
  expect(menu.getAttribute("aria-expanded")).toBe("true");
  expect(dropdown.hidden).toBe(false);
  expect(dropdown.children.map(node => node.dataset.testid)).toEqual(["theme-toggle", "language-toggle"]);
  expect(testDocument.activeElement).toBe(dropdown.children[0]);
  testDocument.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  expect(menu.getAttribute("aria-expanded")).toBe("false");
  expect(dropdown.hidden).toBe(true);
  expect(testDocument.activeElement).toBe(menu);
  menu.dispatchEvent(new Event("click"));
  menu.dispatchEvent(new Event("click"));
  expect(menu.getAttribute("aria-expanded")).toBe("false");
});

it("keeps the menu and focused setting across theme and language changes", async () => {
  const app = await loadApp("/", "");
  const replaceState = vi.fn();
  vi.stubGlobal("history", { replaceState });
  const preferences = () => app.children[0].children[1].children[1].children;
  preferences()[0].dispatchEvent(new Event("click"));
  preferences()[1].children[0].dispatchEvent(new Event("click"));
  expect(preferences()[0].getAttribute("aria-expanded")).toBe("true");
  expect(preferences()[1].children[0].textContent).toBe("Tema claro");
  expect(testDocument.activeElement).toBe(preferences()[1].children[0]);

  const languageToggle = preferences()[1].children[1];
  languageToggle.focus();
  languageToggle.dispatchEvent(new Event("click"));
  expect(preferences()[0].getAttribute("aria-expanded")).toBe("true");
  expect(testDocument.activeElement).toBe(preferences()[1].children[1]);
  expect(replaceState).toHaveBeenCalledWith(null, "", new URL("http://localhost/?lang=en"));
  testDocument.dispatchEvent(new Event("click"));
  expect(preferences()[0].getAttribute("aria-expanded")).toBe("false");
});
