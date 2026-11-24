import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createServer } from "vite";

const help = `Usage: npm run verify -- [options]

  --mode fast|full          Benchmark resolution (default: fast)
  --backend cpu|gpu|both    Solver backend (default: cpu)
  --order 1|2|both          Solver order (default: both)
  --case CASE              Run a case instead of the full suite (repeatable)
  --out PATH               Write the report to PATH
  --software-gpu           Run the WebGPU backend through Chromium SwiftShader
  --chromium PATH          Use a custom Chromium executable for GPU runs
  --ci                     Check the complete fast CPU regression suite
  --merge PATH             Merge existing JSON reports instead of running cases
                           (repeatable; cannot be combined with run options)
  --help                   Show this help

Cases: lake, ritter, stoker, thacker, rain`;

function getOptions() {
  const { values } = parseArgs({
    options: {
      mode: { type: "string", default: "fast" },
      backend: { type: "string", default: "cpu" },
      order: { type: "string", default: "both" },
      case: { type: "string", multiple: true },
      out: { type: "string" },
      "software-gpu": { type: "boolean" },
      chromium: { type: "string" },
      ci: { type: "boolean" },
      merge: { type: "string", multiple: true },
      help: { type: "boolean" },
    },
  });
  if (values.help) return null;
  for (const [key, choices] of [
    ["mode", ["fast", "full"]],
    ["backend", ["cpu", "gpu", "both"]],
    ["order", ["1", "2", "both"]],
  ]) {
    if (!choices.includes(values[key]))
      throw new Error(`--${key} must be one of ${choices.join(", ")}`);
  }
  if (
    values.merge &&
    (values.mode !== "fast" || values.backend !== "cpu" || values.order !== "both" ||
      values.case || values.ci || values["software-gpu"] || values.chromium)
  )
    throw new Error(
      "--merge cannot be combined with --mode, --backend, --order, --case, --ci, --software-gpu, or --chromium",
    );
  if (
    values.ci &&
    (values.mode !== "fast" || values.backend !== "cpu" || values.order !== "both" || values.case)
  )
    throw new Error("--ci requires the complete fast CPU suite for both orders");

  return values;
}

async function runGpu(server, launches, options) {
  const { chromium } = await import("@playwright/test");
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Could not determine the verification server port");
  const url = `http://127.0.0.1:${address.port}/verification-runner`;
  const browser = await chromium.launch({
    executablePath: options.chromium,
    args: [
      "--enable-unsafe-webgpu",
      ...(options["software-gpu"]
        ? [
            "--enable-features=Vulkan",
            "--use-angle=swiftshader",
            "--use-webgpu-adapter=swiftshader",
          ]
        : []),
    ],
  });
  try {
    const page = await browser.newPage();
    await page.route(url, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>Hydraulic verification</title>",
      }),
    );
    await page.goto(url);
    const { reports, warning } = await page.evaluate(async (launches) => {
      const { runVerification } = await import("/verification/engine.ts");
      const { initGpu } = await import("/src/gpu/device.ts");
      const gpu = await initGpu();
      const reports = [];
      try {
        for (const launch of launches) {
          reports.push(await runVerification({ ...launch, device: gpu.device }));
        }
      } finally {
        gpu.device?.destroy();
      }
      return {
        reports,
        warning: gpu.ok ? null : `${gpu.reason}: ${String(gpu.detail)}`,
      };
    }, launches);
    if (warning) console.error(`WebGPU acquisition failed (${warning})`);
    return reports;
  } finally {
    await browser.close();
  }
}

function fastCpuRegressionPass(report) {
  // The 32 × 32 Thacker mesh only exercises the moving shoreline in CI.
  // Both relative errors must beat a predictor of zero depth and velocity.
  return report.results.every((result) => {
    if (result.profile === null || result.metrics.length === 0 ||
        result.metrics.some(({ value }) => value === null || value < 0))
      return false;
    if (!result.acceptanceResolution) return true;
    if (result.case !== "thacker") return result.pass;
    return ["depth-l1", "velocity-l1"].every((id) =>
      result.metrics.some((metric) => metric.id === id && metric.value < 1),
    );
  });
}

function printReport(report, out) {
  for (const result of report.results.filter((result) => result.acceptanceResolution)) {
    const { nx, ny } = result.resolution;
    const values = result.error ?? result.metrics.map(
      (metric) => `${metric.id}=${metric.value ?? "missing"} (limit ${metric.tolerance} ${metric.unit})`,
    ).join(", ");
    console.log(`${result.pass ? "PASS" : "FAIL"} ${result.backend} order ${result.order} ${result.case} ${nx}×${ny} ${values}`);
  }
  console.log(`Report written to ${out}`);
  console.log(`Full verification gate: ${report.gatePassed ? "passed" : "pending"}`);
}

function coversFullSuite(report, caseIds) {
  return report.mode === "full" && ["cpu", "gpu"].every((backend) =>
    [1, 2].every((order) =>
      caseIds.every((id) =>
        report.results.some((result) =>
          result.backend === backend && result.order === order && result.case === id),
      ),
    ),
  );
}

async function main() {
  const options = getOptions();
  if (!options) {
    console.log(help);
    return;
  }

  if (options.merge) {
    const server = await createServer({
      configFile: false,
      server: { host: "127.0.0.1", port: 0, watch: null },
      logLevel: "silent",
    });
    try {
      const { mergeVerificationReports } = await server.ssrLoadModule("/verification/engine.ts");
      const { caseIds } = await server.ssrLoadModule("/verification/types.ts");
      const inputs = await Promise.all(
        options.merge.map(async (path) => JSON.parse(await readFile(resolve(path), "utf8"))),
      );
      const report = mergeVerificationReports(inputs);
      const out = resolve(options.out ?? (
        coversFullSuite(report, caseIds)
          ? "public/verification-report.json"
          : `verification/report-${report.mode}.json`
      ));
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
      printReport(report, out);
      if (!report.pass) process.exitCode = 1;
    } finally {
      await server.close();
    }
    return;
  }

  const { mode } = options;
  const commitSha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const out = resolve(options.out ?? (
    mode === "full" && options.backend === "both" && options.order === "both" && !options.case
      ? "public/verification-report.json"
      : `verification/report-${mode}.json`
  ));
  const server = await createServer({
    configFile: false,
    server: { host: "127.0.0.1", port: 0, watch: null },
  });
  try {
    const { mergeVerificationReports, runVerification } = await server.ssrLoadModule("/verification/engine.ts");
    const { caseIds } = await server.ssrLoadModule("/verification/types.ts");
    for (const id of options.case ?? []) {
      if (!caseIds.includes(id)) throw new Error(`Unknown verification case: ${id}`);
    }

    const reports = [];
    const orders = options.order === "both" ? [1, 2] : [Number(options.order)];
    const launches = orders.map((order) => ({
      order,
      mode,
      commitSha,
      cases: options.case,
    }));
    if (options.backend !== "gpu") {
      for (const launch of launches) {
        console.log(`Running ${mode} CPU order ${launch.order}`);
        reports.push(await runVerification({ ...launch, backend: "cpu" }));
      }
    }
    if (options.backend !== "cpu") {
      console.log(`Running ${mode} WebGPU orders ${orders.join(", ")}`);
      reports.push(...await runGpu(server, launches.map((launch) => ({
        ...launch,
        backend: "gpu",
      })), options));
    }

    const report = mergeVerificationReports(reports);
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, `${JSON.stringify(report, null, 2)}\n`);
    printReport(report, out);
    const pass = options.ci ? fastCpuRegressionPass(report) : report.pass;
    if (options.ci) console.log(`Fast CPU regression check: ${pass ? "passed" : "failed"}`);
    if (!pass) process.exitCode = 1;
  } finally {
    await server.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
