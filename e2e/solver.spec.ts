import { expect, test } from "@playwright/test";
import {
  ADVANCE_TIME_DECIMAL_PLACES,
  ADVANCE_VOLUME_DECIMAL_PLACES,
  CFL_TIME_DECIMAL_PLACES,
  CPU_WET_DRY_VOLUME_DECIMAL_PLACES,
  DEMO_TIME_OF_MAX_ERROR_S,
  DEPTH_FRAME_READBACK_ERROR_M,
  DEPTH_RELATIVE_L1_ERROR,
  ELEVATED_RAIN_MIN_CPU_UNIT_DISCHARGE_M2_S,
  ELEVATED_RAIN_UNIT_DISCHARGE_ERROR_M2_S,
  ENVELOPE_MAX_DEPTH_ERROR_M,
  ENVELOPE_MAX_SPEED_ERROR_M_S,
  ENVELOPE_MAX_UNIT_DISCHARGE_ERROR_M2_S,
  FIELD_MAX_ABSOLUTE_ERROR,
  GPU_WET_DRY_VOLUME_DECIMAL_PLACES,
  LAKE_AT_REST_HEIGHT_ERROR_M,
  LAKE_AT_REST_UNIT_DISCHARGE_M2_S,
  MIN_ORDER_DEPTH_DIFFERENCE_M,
} from "./tolerances";

function skipIfWebGpuUnavailable(detail: string | undefined): void {
  if (detail === undefined) return;
  const reason = `WebGPU acquisition unavailable: ${detail}`;
  if (process.env.FLOWSIM_REQUIRE_WEBGPU === "1")
    throw new Error(`FLOWSIM_REQUIRE_WEBGPU=1: ${reason}`);
  test.skip(true, reason);
}

// Keep the Vite origin for module imports without starting the viewer's demo.
// Its solver would share the replay hooks and its overlay would use the GPU.
test.beforeEach(async ({ page }) => {
  const path = "/e2e/solver.html";
  await page.route(path, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
  );
  await page.goto(path);
});

test("demo time of maximum depth agrees between CPU and GPU", async ({ page }) => {
  test.setTimeout(300_000);
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runDemoTimeOfMaxComparison();
  });
  skipIfWebGpuUnavailable(result.skipReason);
  console.log(`Demo time of maximum: ${JSON.stringify(result)}`);
  expect(result.count).toBeGreaterThan(0);
  expect(result.maxDelta).toBeLessThanOrEqual(DEMO_TIME_OF_MAX_ERROR_S);
});

test("second-order GPU lake remains at rest", async ({ page }) => {
  test.setTimeout(120_000);
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runLakeRegression();
  });
  console.log(`Lake: ${JSON.stringify(result)}`);
  expect(result.discharge).toBeLessThanOrEqual(LAKE_AT_REST_UNIT_DISCHARGE_M2_S);
  expect(result.surfaceError).toBeLessThanOrEqual(LAKE_AT_REST_HEIGHT_ERROR_M);
});

test("second-order GPU retains small surface changes at elevated beds", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runElevatedRainRegression();
  });
  console.log(`Elevated rain: ${JSON.stringify(result)}`);
  expect(result.cpuDischarge).toBeGreaterThan(ELEVATED_RAIN_MIN_CPU_UNIT_DISCHARGE_M2_S);
  expect(Math.abs(result.gpuDischarge - result.cpuDischarge)).toBeLessThan(ELEVATED_RAIN_UNIT_DISCHARGE_ERROR_M2_S);
});

test("GPU agrees with the CPU solver and CFL reduction", async ({ page }) => {
  test.setTimeout(120_000);
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning")
      console.log(`Browser ${message.type()}: ${message.text()}`);
  });
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runSolverComparison();
  });
  skipIfWebGpuUnavailable(result.skipReason);
  for (const scenario of result.scenarios) {
    if (/^(normalDepth|criticalDepth) /.test(scenario.name)) {
      expect(scenario.minGpuDepth).toBeGreaterThanOrEqual(0);
      expect(scenario.minGpuDepth).toBeLessThan(0.1 - FIELD_MAX_ABSOLUTE_ERROR);
    }
    console.log(
      `${scenario.name}: ${JSON.stringify(scenario.errors)}, CFL CPU=${scenario.cpuDt}, GPU=${scenario.gpuDt}`,
    );
    for (const field of ["h", "hu", "hv"] as const) {
      expect(
        scenario.errors[field].max,
        `${scenario.name} ${field} max error`,
      ).toBeLessThanOrEqual(FIELD_MAX_ABSOLUTE_ERROR);
      // Depth uses the phase target for relative L1. Momentum is checked by
      // max absolute error (m²/s): relative error is unstable for still water.
      if (field === "h")
        expect(scenario.errors.h.relativeL1).toBeLessThanOrEqual(DEPTH_RELATIVE_L1_ERROR);
    }
    expect(scenario.initialGpuDt).toBeCloseTo(scenario.initialCpuDt, CFL_TIME_DECIMAL_PLACES);
    expect(scenario.gpuDt).toBeCloseTo(scenario.cpuDt, CFL_TIME_DECIMAL_PLACES);
  }
  console.log(
    `Smooth case order differences: ${JSON.stringify(result.orderDifference)}`,
  );
  expect(result.orderDifference.cpu).toBeGreaterThan(MIN_ORDER_DEPTH_DIFFERENCE_M);
  expect(result.orderDifference.gpu).toBeGreaterThan(MIN_ORDER_DEPTH_DIFFERENCE_M);
  console.log(`Closed wet/dry volume: ${JSON.stringify(result.wetDry)}`);
  expect(result.wetDry.cpuMin).toBeGreaterThanOrEqual(0);
  expect(result.wetDry.gpuMin).toBeGreaterThanOrEqual(0);
  expect(result.wetDry.cpu).toBeCloseTo(result.wetDry.before, CPU_WET_DRY_VOLUME_DECIMAL_PLACES);
  expect(result.wetDry.gpu).toBeCloseTo(result.wetDry.before, GPU_WET_DRY_VOLUME_DECIMAL_PLACES);
  console.log(`Dry inlet advance: ${JSON.stringify(result.advance)}`);
  expect(result.advance.time).toBeCloseTo(0.1, ADVANCE_TIME_DECIMAL_PLACES);
  expect(result.advance.volume).toBeCloseTo(0.8 * 0.05 + 0.4 * 0.05, ADVANCE_VOLUME_DECIMAL_PLACES);
  expect(result.advance.minDepth).toBeGreaterThanOrEqual(0);
});

test("GPU is independent of a synthetic elevation datum", async ({ page }) => {
  test.setTimeout(120_000);
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runDatumRegressions();
  });
  skipIfWebGpuUnavailable(result.skipReason);
  console.log(`Datum regressions: ${JSON.stringify(result)}`);
  for (const lake of result.lakes) {
    expect(lake.discharge, `${lake.name} order ${lake.order} discharge`).toBeLessThanOrEqual(LAKE_AT_REST_UNIT_DISCHARGE_M2_S);
    expect(lake.depthError, `${lake.name} order ${lake.order} depth`).toBeLessThanOrEqual(LAKE_AT_REST_HEIGHT_ERROR_M);
    expect(lake.bedError, `${lake.name} order ${lake.order} bed readback`).toBe(0);
  }
  for (const comparison of result.comparisons) {
    for (const field of ["h", "hu", "hv"] as const)
      expect(comparison[field], `order ${comparison.order} ${field}`).toBeLessThanOrEqual(FIELD_MAX_ABSOLUTE_ERROR);
    expect(comparison.relativeL1).toBeLessThanOrEqual(DEPTH_RELATIVE_L1_ERROR);
  }
});

test("GPU agrees with CPU for variable Manning fields", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runManningComparison();
  });
  skipIfWebGpuUnavailable(result.skipReason);
  for (const comparison of result.comparisons) {
    for (const field of ["h", "hu", "hv"] as const)
      expect(comparison[field]).toBeLessThanOrEqual(FIELD_MAX_ABSOLUTE_ERROR);
    expect(comparison.relativeL1).toBeLessThanOrEqual(DEPTH_RELATIVE_L1_ERROR);
  }
});

test("GPU envelope agrees with the CPU solver", async ({ page }) => {
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runEnvelopeComparison();
  });
  skipIfWebGpuUnavailable(result.skipReason);
  console.log(`Envelope comparison: ${JSON.stringify(result)}`);
  expect(result.maxH).toBeLessThanOrEqual(ENVELOPE_MAX_DEPTH_ERROR_M);
  expect(result.maxUnitQ).toBeLessThanOrEqual(ENVELOPE_MAX_UNIT_DISCHARGE_ERROR_M2_S);
  expect(Number.isFinite(result.maxSpeed)).toBe(true);
  expect(result.maxSpeed).toBeLessThanOrEqual(ENVELOPE_MAX_SPEED_ERROR_M_S);
});

test("GPU depth frame matches the CPU copy from the same run", async ({ page }) => {
  test.setTimeout(300_000);
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runDepthFrameComparison();
  });
  skipIfWebGpuUnavailable(result.skipReason);
  expect(result.maxDelta).toBeLessThanOrEqual(DEPTH_FRAME_READBACK_ERROR_M);
});
