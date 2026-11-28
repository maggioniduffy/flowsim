import type { VerificationReport } from "../verification/types";
import { element } from "./ui/dom";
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
let report: VerificationReport | null | undefined;
let viewer: { update: (language: Language, theme: "light" | "dark") => void } | undefined;
const viewerContainer = document.createElement("main");
const channelContainer = element("main");
let channel: ReturnType<typeof mountChannel> | undefined;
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
  for (const destination of ["viewer", "channel", "verification"] as const) {
    const link = element("a", t[destination], "pill");
    link.href = `${base}${destination}?lang=${language}`;
    if (destination === route) link.setAttribute("aria-current", "page");
    navigation.append(link);
  }
  const themeToggle = element("button", theme === "light" ? t.darkTheme : t.lightTheme, "pill");
  themeToggle.dataset.testid = "theme-toggle";
  themeToggle.addEventListener("click", () => {
    manualTheme = theme === "light" ? "dark" : "light";
    render();
  });
  const toggle = element("button", t.language, "pill");
  toggle.lang = language === "es" ? "en" : "es";
  toggle.dataset.testid = "language-toggle";
  toggle.addEventListener("click", () => {
    language = language === "es" ? "en" : "es";
    const url = new URL(location.href);
    url.searchParams.set("lang", language);
    history.replaceState(null, "", url);
    render();
  });
  const preferences = element("div", undefined, "topbar-preferences");
  preferences.append(themeToggle, toggle);
  actions.append(navigation, preferences);
  header.append(brand, actions);
  const view = isViewer ? viewerContainer : isVerification ? verificationReportView(report, selection, language) : channel?.view ?? channelContainer;
  if (!isVerification && view.isConnected) {
    app.firstElementChild?.replaceWith(header);
  } else app.replaceChildren(header, view);
  viewer?.update(language, theme);
  channel?.update(language);
  if (activeControl === "theme-toggle") themeToggle.focus();
  if (activeControl === "language-toggle") toggle.focus();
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
} else {
  void import("./ui/channel/page").then(({ mountChannel }) => {
    channel = mountChannel(language);
    render();
  });
}
