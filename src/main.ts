import type { VerificationReport } from "../verification/types";
import { element } from "./ui/dom";
import type { mountChannel } from "./ui/channel/page";
import { createLogoLockup } from "./ui/logo";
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
const isViewer = location.pathname.replace(/\/$/, "") === `${base}viewer`;
const isVerification = location.pathname.replace(/\/$/, "") === `${base}verification`;
const isChannel = location.pathname.replace(/\/$/, "") === `${base}channel`;
if (isViewer) document.body.classList.add("viewer-route");
const themePreference = matchMedia("(prefers-color-scheme: dark)");
let manualTheme: "light" | "dark" | undefined;
let language: Language = initialLanguage(location.search);
let status: "checking" | "ready" | "fallback" | "error" = "checking";
let adapterInfo = "";
let limits = "";
let report: VerificationReport | null | undefined;
let viewer: { update: (language: Language, theme: "light" | "dark") => void } | undefined;
const viewerContainer = document.createElement("main");
const channelContainer = element("main");
let channel: ReturnType<typeof mountChannel> | undefined;
const selection: ReportSelection = { caseId: "lake", runs: {} };

function renderHome(): HTMLElement {
  const t = dictionaries[language];
  const home = element("main");
  const title = element("h1", undefined, "home-title");
  title.append(createLogoLockup(t.title, "home"));
  home.append(title, element("p", t.notice, "notice"));
  const panel = element("section", undefined, "card");
  const message = element(
    "p",
    status === "checking"
      ? t.checking
      : status === "ready"
        ? t.available
        : status === "fallback"
          ? t.fallback
          : t.error,
  );
  message.setAttribute("role", "status");
  panel.append(message);
  if (status === "ready") {
    panel.append(
      element("p", t.smokePassed),
      element("p", `${t.adapter} · ${adapterInfo}`),
      element("p", `${t.limits} · ${limits}`),
    );
  }
  home.append(panel);
  return home;
}

function render(): void {
  const t = dictionaries[language];
  const theme = manualTheme ?? (themePreference.matches ? "dark" : "light");
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = theme;
  document.body.dataset.gpuStatus = status;
  document.title = isViewer ? `${t.viewer} · flowsim` : isVerification ? `${verificationStrings[language].title} · flowsim` : isChannel ? `${t.channel} · flowsim` : t.title;
  const activeControl = document.activeElement?.getAttribute("data-testid");
  const header = element("header", undefined, "topbar");
  const brand = element("a", undefined, "pill brand");
  brand.append(createLogoLockup(t.title, "bar"));
  brand.href = `${base}?lang=${language}`;
  const actions = element("div", undefined, "topbar-actions");
  if (!isVerification) {
    const verification = element("a", t.verification, "pill primary");
    verification.href = `${base}verification?lang=${language}`;
    actions.append(verification);
  }
  if (!isViewer) {
    const link = element("a", t.viewer, "pill");
    link.href = `${base}viewer?lang=${language}`;
    actions.append(link);
  }
  if (!isViewer && !isVerification && !isChannel) {
    const link = element("a", t.channel, "pill");
    link.href = `${base}channel?lang=${language}`;
    actions.append(link);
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
  actions.append(themeToggle, toggle);
  header.append(brand, actions);
  const view = isViewer ? viewerContainer : isVerification ? verificationReportView(report, selection, language) : isChannel ? channel?.view ?? channelContainer : renderHome();
  if ((isViewer || isChannel) && view.isConnected) {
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
    status = "fallback";
    render();
    return;
  }
  const { adapterInfo: info, device } = result;
  let lost = false;
  void deviceLoss(device).then(() => {
    lost = true;
    status = "fallback";
    render();
  });
  try {
    adapterInfo =
      [info?.vendor, info?.architecture, info?.device, info?.description]
        .filter(Boolean)
        .join(" / ") || "—";
    limits = `maxStorageBufferBindingSize: ${device.limits.maxStorageBufferBindingSize}; maxComputeWorkgroupSizeX: ${device.limits.maxComputeWorkgroupSizeX}; maxComputeInvocationsPerWorkgroup: ${device.limits.maxComputeInvocationsPerWorkgroup}`;
    await runSmoke(device);
    if (!lost) {
      status = "ready";
      render();
    }
  } catch (error) {
    if (!lost) {
      status = "error";
      console.error("WebGPU smoke check failed:", error);
      render();
    }
  }
}
if (isViewer) {
  void import("./ui/viewer/viewer").then(({ mountViewer }) => {
    viewer = mountViewer(viewerContainer, { language, theme: manualTheme ?? (themePreference.matches ? "dark" : "light") });
  });
} else if (isVerification) {
  void loadVerificationReport().then(
    (result) => { report = result; render(); },
    () => { report = null; render(); },
  );
} else if (isChannel) {
  void import("./ui/channel/page").then(({ mountChannel }) => {
    channel = mountChannel(language);
    render();
  });
} else {
  void start();
}
