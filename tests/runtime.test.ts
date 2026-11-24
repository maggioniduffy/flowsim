import { afterEach, describe, expect, it, vi } from "vitest";
import { createState, totalVolume } from "../src/core/grid";
import { ReferenceSolver } from "../src/cpu/reference-solver";
import { axpy } from "../src/cpu/axpy";
import { deviceLoss, initGpu } from "../src/gpu/device";
import { dictionaries, initialLanguage } from "../src/ui/i18n";

describe("reference solver", () => {
  it("allocates independent fields and integrates volume", () => {
    const grid = { nx: 2, ny: 2, dx: 3, dy: 4 };
    const state = createState(grid);
    state.h.set([1, 2, 3, 4]);
    expect(state.z).toEqual(new Float64Array(4));
    expect(state.hu).toEqual(new Float64Array(4));
    expect(state.hv).toEqual(new Float64Array(4));
    expect(totalVolume(state, grid)).toBe(120);
    expect(() => createState({ nx: 0, ny: 1, dx: 1, dy: 1 })).toThrow();
  });
  it("only advances time", () => {
    const grid = { nx: 1, ny: 1, dx: 1, dy: 1 };
    const state = createState(grid);
    state.h[0] = 2;
    const solver = new ReferenceSolver(grid, state);
    solver.step(0.5);
    expect(solver.time).toBe(0.5);
    expect(solver.state()).toBe(state);
    expect(state.h[0]).toBe(2);
    expect(() => solver.step(-1)).toThrow();
  });
  it("computes axpy", () => {
    expect([
      ...axpy(2, new Float64Array([1, -2]), new Float64Array([3, 4])),
    ]).toEqual([5, 0]);
    expect(() => axpy(1, new Float64Array(1), new Float64Array(2))).toThrow();
  });
});
describe("device detection", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("reports no API", async () =>
    expect(await initGpu(undefined)).toMatchObject({
      ok: false,
      reason: "no-api",
    }));
  it("reports no adapter", async () =>
    expect(
      await initGpu({ requestAdapter: async () => null } as unknown as GPU),
    ).toMatchObject({ ok: false, reason: "no-adapter" }));
  it("reports no device", async () =>
    expect(
      await initGpu({
        requestAdapter: async () => ({ requestDevice: async () => null }),
      } as unknown as GPU),
    ).toMatchObject({ ok: false, reason: "no-device" }));
  it("reports a rejected device request", async () => {
    vi.stubGlobal("navigator", {
      gpu: {
        requestAdapter: async () => ({
          requestDevice: async () => {
            throw new Error("device failure");
          },
        }),
      },
    });
    expect(await initGpu()).toMatchObject({ ok: false, reason: "no-device" });
  });
  it("reports device loss", async () => {
    const device = {
      lost: Promise.resolve({ reason: "unknown", message: "lost" }),
    } as unknown as GPUDevice;
    expect(await deviceLoss(device)).toMatchObject({
      ok: false,
      reason: "device-lost",
      detail: { message: "lost" },
    });
  });
  it("reports errors", async () =>
    expect(
      await initGpu({
        requestAdapter: async () => {
          throw new Error("failure");
        },
      } as unknown as GPU),
    ).toMatchObject({ ok: false, reason: "error" }));
});
it("has matching translations and Spanish default", () => {
  expect(Object.keys(dictionaries.es).sort()).toEqual(
    Object.keys(dictionaries.en).sort(),
  );
  expect(initialLanguage("")).toBe("es");
  expect(initialLanguage("?lang=en")).toBe("en");
});
