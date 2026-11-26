import { expect, test } from "@playwright/test";

test("demo time of maximum depth agrees between CPU and GPU", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runDemoTimeOfMaxComparison();
  });
  if (result.skipReason) test.skip(true, `WebGPU acquisition unavailable: ${result.skipReason}`);
  console.log(`Demo time of maximum: ${JSON.stringify(result)}`);
  expect(result.count).toBeGreaterThan(0);
  expect(result.maxDelta).toBeLessThanOrEqual(60);
});

test("second-order GPU lake remains at rest", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runLakeRegression();
  });
  console.log(`Lake: ${JSON.stringify(result)}`);
  expect(result.discharge).toBeLessThanOrEqual(1e-6);
  expect(result.surfaceError).toBeLessThanOrEqual(1e-6);
});

test("second-order GPU retains small surface changes at elevated beds", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runElevatedRainRegression();
  });
  console.log(`Elevated rain: ${JSON.stringify(result)}`);
  expect(result.cpuDischarge).toBeGreaterThan(1e-7);
  expect(Math.abs(result.gpuDischarge - result.cpuDischarge)).toBeLessThan(1e-7);
});

test("GPU agrees with the CPU solver and CFL reduction", async ({ page }) => {
  test.setTimeout(120_000);
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning")
      console.log(`Browser ${message.type()}: ${message.text()}`);
  });
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runSolverComparison();
  });
  if (result.skipReason) {
    console.log(`WebGPU acquisition unavailable: ${result.skipReason}`);
    test.skip(true, `WebGPU acquisition unavailable: ${result.skipReason}`);
  }
  for (const scenario of result.scenarios) {
    console.log(
      `${scenario.name}: ${JSON.stringify(scenario.errors)}, CFL CPU=${scenario.cpuDt}, GPU=${scenario.gpuDt}`,
    );
    for (const field of ["h", "hu", "hv"] as const) {
      expect(
        scenario.errors[field].max,
        `${scenario.name} ${field} max error`,
      ).toBeLessThanOrEqual(1e-4);
      // Depth uses the phase target for relative L1. Momentum is checked by
      // max absolute error (m²/s): relative error is unstable for still water.
      if (field === "h")
        expect(scenario.errors.h.relativeL1).toBeLessThanOrEqual(1e-4);
    }
    expect(scenario.initialGpuDt).toBeCloseTo(scenario.initialCpuDt, 5);
    expect(scenario.gpuDt).toBeCloseTo(scenario.cpuDt, 5);
  }
  console.log(
    `Smooth case order differences: ${JSON.stringify(result.orderDifference)}`,
  );
  expect(result.orderDifference.cpu).toBeGreaterThan(1e-6);
  expect(result.orderDifference.gpu).toBeGreaterThan(1e-6);
  console.log(`Closed wet/dry volume: ${JSON.stringify(result.wetDry)}`);
  expect(result.wetDry.cpuMin).toBeGreaterThanOrEqual(0);
  expect(result.wetDry.gpuMin).toBeGreaterThanOrEqual(0);
  expect(result.wetDry.cpu).toBeCloseTo(result.wetDry.before, 7);
  expect(result.wetDry.gpu).toBeCloseTo(result.wetDry.before, 5);
  console.log(`Dry inlet advance: ${JSON.stringify(result.advance)}`);
  expect(result.advance.time).toBeCloseTo(0.1, 12);
  expect(result.advance.volume).toBeCloseTo(0.8 * 0.05 + 0.4 * 0.05, 6);
  expect(result.advance.minDepth).toBeGreaterThanOrEqual(0);
});

test("GPU is independent of a synthetic elevation datum", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runDatumRegressions();
  });
  if (result.skipReason) test.skip(true, `WebGPU acquisition unavailable: ${result.skipReason}`);
  console.log(`Datum regressions: ${JSON.stringify(result)}`);
  for (const lake of result.lakes) {
    expect(lake.discharge, `${lake.name} order ${lake.order} discharge`).toBeLessThanOrEqual(1e-6);
    expect(lake.depthError, `${lake.name} order ${lake.order} depth`).toBeLessThanOrEqual(1e-6);
    expect(lake.bedError, `${lake.name} order ${lake.order} bed readback`).toBe(0);
  }
  for (const comparison of result.comparisons) {
    for (const field of ["h", "hu", "hv"] as const)
      expect(comparison[field], `order ${comparison.order} ${field}`).toBeLessThanOrEqual(1e-4);
    expect(comparison.relativeL1).toBeLessThanOrEqual(1e-4);
  }
});

test("GPU agrees with CPU for variable Manning fields", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runManningComparison();
  });
  if (result.skipReason)
    test.skip(true, `WebGPU acquisition unavailable: ${result.skipReason}`);
  for (const comparison of result.comparisons) {
    for (const field of ["h", "hu", "hv"] as const)
      expect(comparison[field]).toBeLessThanOrEqual(1e-4);
    expect(comparison.relativeL1).toBeLessThanOrEqual(1e-4);
  }
});

test("GPU envelope agrees with the CPU solver", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runEnvelopeComparison();
  });
  if (result.skipReason) test.skip(true, `WebGPU acquisition unavailable: ${result.skipReason}`);
  console.log(`Envelope comparison: ${JSON.stringify(result)}`);
  expect(result.maxH).toBeLessThanOrEqual(1e-4);
  expect(result.maxUnitQ).toBeLessThanOrEqual(1e-4);
  expect(Number.isFinite(result.maxSpeed)).toBe(true);
  expect(result.maxSpeed).toBeLessThanOrEqual(1e-3);
});

test("GPU depth frame matches the CPU copy from the same run", async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const path = "/e2e/solver-browser.ts";
    const helper = await import(/* @vite-ignore */ path);
    return helper.runDepthFrameComparison();
  });
  if (result.skipReason) test.skip(true, `WebGPU acquisition unavailable: ${result.skipReason}`);
  expect(result.maxDelta).toBeLessThanOrEqual(1e-6);
});
