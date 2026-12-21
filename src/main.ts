import type { VerificationReport } from "../verification/types";
import { element } from "./ui/dom";
import type { mountHydrology } from "./ui/hydrology/page";
import type { mountChannel } from "./ui/channel/page";
import { createLogoLockup } from "./ui/logo";
import { resolveRoute } from "./ui/route";
import { loadVerificationReport, verificationReportView, type ReportSelection } from "./ui/verification";
import { verificationStrings } from "./ui/verification-i18n";
import "./ui/style.css";
import { deviceLoss, initGpu } from "./gpu/device";
import { runSmoke } from "./gpu/axpy";
import { dictionaries, initialLanguage, type Language } from "./ui/i18n";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("Missing app root");
const app = root;
const base = import.meta.env.BASE_URL;
const route = resolveRoute(location.pathname, base);
const isViewer = route === "viewer";
const isVerification = route === "verification";
if (isViewer) document.body.classList.add("viewer-route");
document.body.dataset.gpuStatus = "checking";
const themePreference = matchMedia("(prefers-color-scheme: dark)");
let manualTheme: "light" | "dark" | undefined;
let language: Language = initialLanguage(location.search);
let preferencesOpen = false;
let preferencesListeners: AbortController | undefined;
let report: VerificationReport | null | undefined;
let viewer: { update: (language: Language, theme: "light" | "dark") => void } | undefined;
const viewerContainer = document.createElement("main");
const editorContainer = element("main");
let editor: ReturnType<typeof mountChannel> | ReturnType<typeof mountHydrology> | undefined;
const selection: ReportSelection = { caseId: "lake", runs: {} };

function render(): void {
  const t = dictionaries[language];
  const theme = manualTheme ?? (themePreference.matches ? "dark" : "light");
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = theme;
  const title = isVerification ? verificationStrings[language].title : t[route];
  document.title = `${title} · ${t.title}`;
  const activeControl = document.activeElement?.getAttribute("data-testid");
  const header = element("header", undefined, "topbar");
  const brand = element("a", undefined, "pill brand");
  brand.append(createLogoLockup(t.title, "bar"));
  brand.href = `${base}?lang=${language}`;
  const actions = element("div", undefined, "topbar-actions");
  const navigation = element("nav", undefined, "topbar-navigation");
  navigation.setAttribute("aria-label", t.navigation);
  for (const destination of ["viewer", "channel", "hydrology", "verification"] as const) {
    const link = element("a", t[destination], "pill");
    link.href = `${base}${destination}?lang=${language}`;
    if (destination === route) link.setAttribute("aria-current", "page");
    navigation.append(link);
  }
  const themeToggle = element("button", theme === "light" ? t.darkTheme : t.lightTheme, "pill");
  themeToggle.dataset.testid = "theme-toggle";
  themeToggle.addEventListener("click", () => {
    themeToggle.focus();
    manualTheme = theme === "light" ? "dark" : "light";
    render();
  });
  const toggle = element("button", t.language, "pill");
  toggle.lang = language === "es" ? "en" : "es";
  toggle.dataset.testid = "language-toggle";
  toggle.addEventListener("click", () => {
    toggle.focus();
    language = language === "es" ? "en" : "es";
    const url = new URL(location.href);
    url.searchParams.set("lang", language);
    history.replaceState(null, "", url);
    render();
  });
  const preferences = element("div", undefined, "topbar-preferences");
  const menuButton = element("button", undefined, "pill topbar-menu-button");
  menuButton.dataset.testid = "preferences-menu";
  menuButton.setAttribute("aria-label", t.menu);
  menuButton.setAttribute("aria-haspopup", "dialog");
  const svgNamespace = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(svgNamespace, "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  const lines = document.createElementNS(svgNamespace, "path");
  lines.setAttribute("d", "M4 6h16 M4 12h16 M4 18h16");
  lines.setAttribute("stroke", "currentColor");
  lines.setAttribute("stroke-width", "2");
  lines.setAttribute("stroke-linecap", "round");
  icon.append(lines);
  menuButton.append(icon);

  const dropdown = element("div", undefined, "topbar-menu");
  dropdown.id = "header-preferences";
  dropdown.setAttribute("role", "dialog");
  dropdown.setAttribute("aria-label", t.menu);
  dropdown.append(themeToggle, toggle);
  menuButton.setAttribute("aria-controls", dropdown.id);

  function setPreferencesOpen(open: boolean): void {
    preferencesOpen = open;
    dropdown.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
    preferencesListeners?.abort();
    preferencesListeners = undefined;
    if (!open) return;

    preferencesListeners = new AbortController();
    const { signal } = preferencesListeners;
    document.addEventListener("click", (event) => {
      if (!event.composedPath().includes(preferences)) setPreferencesOpen(false);
    }, { capture: true, signal });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setPreferencesOpen(false);
      menuButton.focus();
    }, { signal });
  }

  menuButton.addEventListener("click", () => {
    setPreferencesOpen(!preferencesOpen);
    (preferencesOpen ? themeToggle : menuButton).focus();
  });
  setPreferencesOpen(preferencesOpen);
  preferences.append(menuButton, dropdown);
  actions.append(navigation, preferences);
  header.append(brand, actions);
  const view = isViewer ? viewerContainer : isVerification ? verificationReportView(report, selection, language) : editor?.view ?? editorContainer;
  if (!isVerification && view.isConnected) {
    app.firstElementChild?.replaceWith(header);
  } else app.replaceChildren(header, view);
  viewer?.update(language, theme);
  editor?.update(language);
  if (preferencesOpen && activeControl === "theme-toggle") themeToggle.focus();
  if (preferencesOpen && activeControl === "language-toggle") toggle.focus();
  if (activeControl === "preferences-menu") menuButton.focus();
}

themePreference.addEventListener("change", render);
render();
async function start(): Promise<void> {
  const result = await initGpu();
  if (!result.ok) {
    console.error(
      "WebGPU initialization failed:",
      result.reason,
      result.detail,
    );
    document.body.dataset.gpuStatus = "fallback";
    return;
  }
  const { device } = result;
  let lost = false;
  void deviceLoss(device).then(() => {
    lost = true;
    document.body.dataset.gpuStatus = "fallback";
  });
  try {
    await runSmoke(device);
    if (!lost) document.body.dataset.gpuStatus = "ready";
  } catch (error) {
    if (!lost) {
      document.body.dataset.gpuStatus = "error";
      console.error("WebGPU smoke check failed:", error);
    }
  }
}
if (isViewer) {
  void start();
  void import("./ui/viewer/viewer").then(({ mountViewer }) => {
    viewer = mountViewer(viewerContainer, { language, theme: manualTheme ?? (themePreference.matches ? "dark" : "light") });
  });
} else if (isVerification) {
  void loadVerificationReport().then(
    (result) => { report = result; render(); },
    () => { report = null; render(); },
  );
} else if (route === "hydrology") {
  void import("./ui/hydrology/page").then(({ mountHydrology }) => {
    editor = mountHydrology(language);
    render();
  });
} else {
  void import("./ui/channel/page").then(({ mountChannel }) => {
    editor = mountChannel(language);
    render();
  });
}
