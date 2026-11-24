import { deviceLoss, initGpu } from "./gpu/device";
import { runSmoke } from "./gpu/axpy";
import { dictionaries, initialLanguage, type Language } from "./ui/i18n";

const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("Missing app root");
const app = root;
let language: Language = initialLanguage(location.search);
let status: "checking" | "ready" | "fallback" | "error" = "checking";
let adapterInfo = "";
let limits = "";

function render(): void {
  const t = dictionaries[language];
  document.documentElement.lang = language;
  document.body.dataset.gpuStatus = status;
  app.replaceChildren();
  const title = document.createElement("h1");
  title.textContent = t.title;
  const toggle = document.createElement("button");
  toggle.textContent = t.language;
  toggle.dataset.testid = "language-toggle";
  toggle.addEventListener("click", () => {
    language = language === "es" ? "en" : "es";
    render();
  });
  const notice = document.createElement("p");
  notice.textContent = t.notice;
  const pending = document.createElement("p");
  pending.textContent = t.pending;
  const message = document.createElement("p");
  message.setAttribute("role", "status");
  message.textContent =
    status === "checking"
      ? t.checking
      : status === "ready"
        ? t.available
        : status === "fallback"
          ? t.fallback
          : t.error;
  app.append(title, toggle, notice, pending, message);
  if (status === "ready") {
    const smoke = document.createElement("p");
    smoke.textContent = t.smokePassed;
    const adapter = document.createElement("p");
    adapter.textContent = `${t.adapter}: ${adapterInfo}`;
    const deviceLimits = document.createElement("p");
    deviceLimits.textContent = `${t.limits}: ${limits}`;
    app.append(smoke, adapter, deviceLimits);
  }
}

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
void start();
