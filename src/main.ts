import type { VerificationReport } from "../verification/types";
import { element } from "./ui/dom";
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
const isVerification = location.pathname.replace(/\/$/, "") === `${base}verification`;
document.body.classList.add("app-shell", isVerification ? "verification-route" : "viewer-route");
const themePreference = matchMedia("(prefers-color-scheme: dark)");
let manualTheme: "light" | "dark" | undefined;
let language: Language = initialLanguage(location.search);
let status: "checking" | "ready" | "fallback" | "error" = "checking";
let adapterInfo = "";
let limits = "";
let report: VerificationReport | null | undefined;
let viewer: { update: (language: Language, theme: "light" | "dark") => void } | undefined;
const viewerContainer = document.createElement("main");
const gpuDiagnostic = element("section", undefined, "rail-block gpu-diagnostic");
gpuDiagnostic.setAttribute("aria-labelledby", "gpu-diagnostic-title");
const selection: ReportSelection = { caseId: "lake", runs: {} };

function renderGpuDiagnostic(): void {
  const t = dictionaries[language];
  document.body.dataset.gpuStatus = status;
  const title = element("h2", t.gpuDiagnostic);
  title.id = "gpu-diagnostic-title";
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
  gpuDiagnostic.replaceChildren(title, message);
  if (status === "ready") {
    gpuDiagnostic.append(
      element("p", t.smokePassed),
      element("p", `${t.adapter} · ${adapterInfo}`, "muted"),
      element("p", `${t.limits} · ${limits}`, "muted"),
    );
  }
  gpuDiagnostic.append(element("p", t.notice, "muted"));
}

function render(): void {
  const t = dictionaries[language];
  const theme = manualTheme ?? (themePreference.matches ? "dark" : "light");
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = theme;
  document.title = `${isVerification ? verificationStrings[language].title : t.viewer} · ${t.title}`;
  const activeControl = document.activeElement?.getAttribute("data-testid");
  const header = element("header", undefined, "topbar");
  const brand = element("a", t.title, "pill brand");
  brand.href = `${base}?lang=${language}`;
  const actions = element("div", undefined, "topbar-actions");
  const link = element("a", isVerification ? t.viewer : t.verification, "pill");
  link.href = `${base}${isVerification ? "" : "verification"}?lang=${language}`;
  actions.append(link);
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
  if (isVerification) {
    renderGpuDiagnostic();
    app.replaceChildren(header, verificationReportView(report, selection, language, gpuDiagnostic));
  } else if (viewerContainer.isConnected) {
    app.firstElementChild?.replaceWith(header);
  } else app.replaceChildren(header, viewerContainer);
  viewer?.update(language, theme);
  if (activeControl === "theme-toggle") themeToggle.focus();
  if (activeControl === "language-toggle") toggle.focus();
}

themePreference.addEventListener("change", render);
render();
async function startGpuDiagnostic(): Promise<void> {
  const result = await initGpu();
  if (!result.ok) {
    console.error(
      "WebGPU initialization failed:",
      result.reason,
      result.detail,
    );
    status = "fallback";
    renderGpuDiagnostic();
    return;
  }
  const { adapterInfo: info, device } = result;
  let lost = false;
  void deviceLoss(device).then(() => {
    lost = true;
    status = "fallback";
    renderGpuDiagnostic();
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
      renderGpuDiagnostic();
    }
  } catch (error) {
    if (!lost) {
      status = "error";
      console.error("WebGPU smoke check failed:", error);
      renderGpuDiagnostic();
    }
  }
}
if (!isVerification) {
  void import("./ui/viewer/viewer").then(({ mountViewer }) => {
    viewer = mountViewer(viewerContainer, { language, theme: manualTheme ?? (themePreference.matches ? "dark" : "light") });
  });
} else {
  void loadVerificationReport().then(
    (result) => { report = result; render(); },
    () => { report = null; render(); },
  );
  void startGpuDiagnostic();
}
