import { normalizeOptions } from "../core/scenario";
import { initGpu } from "../gpu/device";
import type { BuiltScenario } from "../scenario/build";
import { simulate, type RunResult } from "./simulate";

export type RunErrorCode = "glo-missing-proxy" | "scenario-invalid" | "gpu-failed" | "run-failed" | "unknown";
type LoadContext = {
  signal: AbortSignal;
  reportDownload: (done: number, total: number) => void;
};
type ScenarioFactory = (context: LoadContext) => Promise<BuiltScenario>;

export type RunState = Readonly<{
  phase: "idle" | "loading" | "running" | "done" | "cancelled" | "error";
  built?: BuiltScenario;
  result?: RunResult;
  demo: boolean;
  dry: number;
  backend?: "CPU" | "GPU";
  progress: number;
  download?: Readonly<{ done: number; total: number }>;
  error?: Readonly<{ code: RunErrorCode; detail: string }>;
}>;

function releaseFrames(result: RunResult | undefined): void {
  for (const buffer of result?.gpuDepth?.frames ?? []) buffer.destroy();
}

function logGpuError(event: GPUUncapturedErrorEvent): void {
  console.error("WebGPU validation:", event.error.message);
}

const initialState: RunState = { phase: "idle", demo: false, dry: 0, progress: 0 };

/** Own one active load and the GPU frame buffers in its published result. */
export function createRunController(dependencies: {
  initGpu?: typeof initGpu;
  simulate?: typeof simulate;
} = {}) {
  const initializeGpu = dependencies.initGpu ?? initGpu;
  const simulateRun = dependencies.simulate ?? simulate;
  const listeners = new Set<(state: RunState) => void>();
  let state = initialState;
  let active: AbortController | undefined;
  let disposed = false;

  function publish(update: Partial<RunState>): void {
    const next = { ...state, ...update };
    state = next;
    for (const listener of listeners) {
      if (state !== next) break;
      listener(next);
    }
  }

  async function load(factory: ScenarioFactory, isDemo: boolean): Promise<void> {
    if (disposed) return;
    const previous = active;
    const controller = new AbortController();
    const { signal } = controller;
    active = controller;
    previous?.abort();
    if (active !== controller) return;
    releaseFrames(state.result);
    publish({ phase: "loading", result: undefined, error: undefined, download: undefined, progress: 0 });

    let failureCode: RunErrorCode = "scenario-invalid";
    try {
      if (active !== controller) return;
      const built = await factory({
        signal,
        reportDownload(done, total) {
          if (active === controller && state.phase === "loading") publish({ download: { done, total } });
        },
      });
      if (active !== controller) return;
      const dry = normalizeOptions(built.grid, built.state, built.options).dryThreshold;
      publish({ built, demo: isDemo, dry, phase: "running", download: undefined });

      if (active !== controller) return;
      failureCode = "gpu-failed";
      const gpu = await initializeGpu();
      if (active !== controller) return;
      if (gpu.ok) gpu.device.addEventListener("uncapturederror", logGpuError);
      else failureCode = "run-failed";
      publish({ backend: gpu.ok ? "GPU" : "CPU" });

      if (active !== controller) return;
      const result = await simulateRun(built, {
        backend: gpu.ok ? "gpu" : "cpu",
        device: gpu.ok ? gpu.device : undefined,
        snapshotIntervalS: 60,
        keepGpuDepth: gpu.ok,
        signal,
        onProgress(time, until) {
          const progress = until ? Math.round(time / until * 100) : 100;
          if (active === controller && progress !== state.progress) publish({ progress });
        },
      });
      if (active !== controller) {
        releaseFrames(result);
        return;
      }
      active = undefined;
      publish({ phase: "done", result });
    } catch (error) {
      if (active !== controller) return;
      active = undefined;
      if (error instanceof Error || error instanceof DOMException) {
        if (error.name === "AbortError") {
          publish({ phase: "cancelled", download: undefined });
          return;
        }
        const detail = error.message;
        const code = failureCode === "scenario-invalid" && detail === "glo30: requires options.demProvider"
          ? "glo-missing-proxy" : failureCode;
        publish({ phase: "error", error: { code, detail }, download: undefined });
      } else {
        let detail: string;
        try { detail = String(error); }
        catch { detail = ""; }
        publish({ phase: "error", error: { code: "unknown", detail }, download: undefined });
      }
    }
  }

  function cancel(): void {
    if (!active) return;
    const controller = active;
    active = undefined;
    publish({ phase: "cancelled", download: undefined });
    controller.abort();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    const controller = active;
    active = undefined;
    listeners.clear();
    releaseFrames(state.result);
    state = initialState;
    controller?.abort();
  }

  function subscribe(listener: (state: RunState) => void): () => void {
    if (!disposed) listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  return { load, cancel, dispose, getState: () => state, subscribe };
}
