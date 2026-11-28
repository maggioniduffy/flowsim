import { describe, expect, it, vi } from "vitest";
import { buildDemo } from "../src/demo/demo-scenario";
import type { GpuInitResult } from "../src/gpu/device";
import { loadScenarioFiles } from "../src/results/load";
import { createRunController } from "../src/results/run-controller";
import { simulate, type RunResult } from "../src/results/simulate";
import { viewerStrings } from "../src/ui/i18n";

const noGpu = async (): Promise<GpuInitResult> => ({ ok: false, reason: "no-api", detail: "unavailable" });
async function smallScenario() {
  return { ...await buildDemo(), outputTimes: [0, 1] };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(callback => { resolve = callback; });
  return { promise, resolve };
}
function fakeBuffer(destroy: () => void): GPUBuffer {
  const buffer: Pick<GPUBuffer, "destroy"> = {
    destroy() {
      destroy();
      return undefined;
    },
  };
  return buffer as GPUBuffer;
}

it("publishes download and run progress and completes a real CPU run when WebGPU is unavailable", async () => {
  const controller = createRunController({ initGpu: noGpu });
  const observed: ReturnType<typeof controller.getState>[] = [];
  const unsubscribe = controller.subscribe(state => observed.push(state));
  const built = await smallScenario();
  await controller.load(async ({ reportDownload }) => {
    reportDownload(1, 2);
    return built;
  }, true);
  expect(observed).toEqual(expect.arrayContaining([
    expect.objectContaining({ phase: "loading", download: { done: 1, total: 2 } }),
    expect.objectContaining({ phase: "running", download: undefined, backend: "CPU", progress: 0 }),
    expect.objectContaining({ phase: "running", progress: 100 }),
  ]));
  expect(controller.getState()).toMatchObject({
    phase: "done", backend: "CPU", demo: true, built, progress: 100,
    result: { backend: "cpu", times: [0, 1] },
  });
  expect(controller.getState().error).toBeUndefined();
  unsubscribe();
  const count = observed.length;
  await controller.load(async () => built, false);
  expect(observed).toHaveLength(count);
});

it("cancels an active simulation and dismisses its progress and result", async () => {
  const built = await smallScenario();
  const started = deferred<AbortSignal>();
  const controller = createRunController({
    initGpu: noGpu,
    simulate: async (_built, { signal }) => {
      started.resolve(signal!);
      return new Promise((_resolve, reject) =>
        signal!.addEventListener("abort", () => reject(signal!.reason), { once: true }));
    },
  });
  const loading = controller.load(async () => built, false);
  const signal = await started.promise;
  controller.cancel();
  expect(signal.aborted).toBe(true);
  await loading;
  expect(controller.getState()).toMatchObject({
    phase: "cancelled", download: undefined, error: undefined, result: undefined,
  });
});

it("supersedes a run and ignores its late progress and GPU result", async () => {
  const built = await smallScenario();
  const cpuResult = await simulate(built, { backend: "cpu", snapshotIntervalS: 60 });
  const started = deferred<AbortSignal>();
  const stale = deferred<RunResult>();
  const destroy = vi.fn();
  const device = new EventTarget() as GPUDevice;
  const controller = createRunController({
    initGpu: vi.fn<() => Promise<GpuInitResult>>()
      .mockResolvedValueOnce({ ok: true, device, adapterInfo: device.adapterInfo, limits: device.limits })
      .mockImplementation(noGpu),
    simulate: vi.fn<typeof simulate>().mockImplementationOnce(async (_built, options) => {
      started.resolve(options.signal!);
      const result = await stale.promise;
      options.onProgress?.(0, 1);
      return result;
    }).mockResolvedValue(cpuResult),
  });
  const first = controller.load(async () => built, true);
  const signal = await started.promise;
  await controller.load(async () => built, false);
  expect(signal.aborted).toBe(true);
  const latest = controller.getState();
  expect(latest).toMatchObject({ phase: "done", demo: false, result: cpuResult });
  stale.resolve({ ...cpuResult, backend: "gpu", gpuDepth: { device, frames: [fakeBuffer(destroy)] } });
  await first;
  expect(controller.getState()).toBe(latest);
  expect(destroy).toHaveBeenCalledTimes(1);
});

it("releases stored GPU frames exactly once on replacement and disposal", async () => {
  const built = await smallScenario();
  const cpuResult = await simulate(built, { backend: "cpu", snapshotIntervalS: 60 });
  const device = new EventTarget() as GPUDevice;
  const old = vi.fn(), current = vi.fn();
  const controller = createRunController({
    initGpu: async () => ({ ok: true, device, adapterInfo: device.adapterInfo, limits: device.limits }),
    simulate: vi.fn<typeof simulate>()
      .mockResolvedValueOnce({ ...cpuResult, backend: "gpu", gpuDepth: { device, frames: [fakeBuffer(old)] } })
      .mockResolvedValueOnce({ ...cpuResult, backend: "gpu", gpuDepth: { device, frames: [fakeBuffer(current)] } }),
  });
  await controller.load(async () => built, false);
  expect(controller.getState()).toMatchObject({ phase: "done", backend: "GPU" });
  expect(old).not.toHaveBeenCalled();
  await controller.load(async () => built, true);
  expect(old).toHaveBeenCalledTimes(1);
  expect(current).not.toHaveBeenCalled();
  controller.dispose();
  controller.dispose();
  expect(current).toHaveBeenCalledTimes(1);
  expect(controller.getState().result).toBeUndefined();
  const factory = vi.fn(async () => built);
  await controller.load(factory, false);
  expect(factory).not.toHaveBeenCalled();
});

describe("error codes", () => {
  it.each([
    ["glo-missing-proxy", "glo30: requires options.demProvider", "load"],
    ["scenario-invalid", "expected one scenario JSON file, got 0", "files"],
    ["gpu-failed", "GPU init threw", "gpu"],
    ["run-failed", "solver threw", "simulate"],
    ["unknown", "unexpected rejection", "unknown"],
  ] as const)("maps %s and provides a message in Spanish and English", async (code, detail, stage) => {
    const failure = async () => { throw new Error(detail); };
    const controller = createRunController({
      initGpu: stage === "gpu" ? failure : noGpu,
      ...(stage === "simulate" ? { simulate: failure } : {}),
    });
    await controller.load(() => {
      if (stage === "files") return loadScenarioFiles([]);
      if (stage === "load") return failure();
      if (stage === "unknown") return Promise.reject(detail);
      return smallScenario();
    }, false);
    expect(controller.getState()).toMatchObject({
      phase: "error", error: { code, detail }, result: undefined, download: undefined,
    });
    for (const language of ["es", "en"] as const) {
      expect(viewerStrings[language]).toHaveProperty(`error_${code}`, expect.stringMatching(/\S/));
    }
  });

  it("reports an AbortError thrown by a factory as cancellation", async () => {
    const controller = createRunController();
    await controller.load(async () => { throw new DOMException("aborted", "AbortError"); }, false);
    expect(controller.getState()).toMatchObject({ phase: "cancelled", error: undefined, result: undefined });
  });
});
