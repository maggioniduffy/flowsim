export type GpuFailureReason =
  "no-api" | "no-adapter" | "no-device" | "device-lost" | "error";
export type GpuInitResult =
  | {
      ok: true;
      device: GPUDevice;
      adapterInfo: GPUAdapterInfo;
      limits: GPUSupportedLimits;
    }
  | { ok: false; reason: GpuFailureReason; detail: unknown };

export async function initGpu(
  gpu: GPU | undefined = typeof navigator === "undefined"
    ? undefined
    : navigator.gpu,
): Promise<GpuInitResult> {
  if (!gpu)
    return { ok: false, reason: "no-api", detail: "navigator.gpu unavailable" };
  let adapter: GPUAdapter | null;
  try {
    adapter = await gpu.requestAdapter();
  } catch (detail) {
    return { ok: false, reason: "error", detail };
  }
  if (!adapter)
    return { ok: false, reason: "no-adapter", detail: "No adapter available" };
  try {
    const device = await adapter.requestDevice();
    if (!device)
      return { ok: false, reason: "no-device", detail: "No device available" };
    return {
      ok: true,
      device,
      adapterInfo: adapter.info,
      limits: device.limits,
    };
  } catch (detail) {
    return { ok: false, reason: "no-device", detail };
  }
}

export async function deviceLoss(
  device: GPUDevice,
): Promise<Extract<GpuInitResult, { ok: false }>> {
  const detail = await device.lost;
  return { ok: false, reason: "device-lost", detail };
}
