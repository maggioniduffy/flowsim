import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { createServer } from "vite";

const help = `Usage: npm run scenario -- --scenario PATH [options]
  --scenario PATH       Scenario JSON v0 (uris resolve relative to it)
  --backend cpu|gpu|both  (default cpu)
  --sensitivity         CPU perturbation and volume diagnostics (both only)
  --software-gpu        Chromium SwiftShader
  --chromium PATH       Custom Chromium executable
  --until SECONDS       Simulated end time (default: last output time)
  --max-dem-cells N     Maximum DEM cells (default 3600 * 3600)
  --out PATH            Report JSON (required)
  --summary PATH        Also write a Markdown summary
  --help`;
const hash = (data) => createHash("sha256").update(data).digest("hex");
const seconds = (start) => (performance.now() - start) / 1000;
async function write(path, data) {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(resolve(path), data);
}
function summary(report) {
  const lines = [`# ${report.scenario.name}`, "", report.notice, "",
    "| Input | Label | Source | Period | Verified |",
    "| --- | --- | --- | --- | --- |"];
  const cell = (value) => String(value || "—").replaceAll("|", "\\|")
    .replaceAll("\n", " ");
  for (const p of report.provenance)
    lines.push(`| ${[p.input, p.label, p.source, p.period,
      p.verified ? "sí" : "sin verificar"].map(cell).join(" | ")} |`);
  for (const notice of report.licenceNotices) lines.push("", notice);
  const g = report.grid;
  lines.push("", `Grid: ${g.nx} × ${g.ny}, ${g.dx} m × ${g.dy} m; ` +
    `${g.activeCount} active cells; origin ${JSON.stringify(g.origin)}; ` +
    `CRS ${JSON.stringify(g.crs)}.`,
  `Outlet: ${JSON.stringify(g.outlet)}.`, "");
  for (const [name, backend] of Object.entries(report.backends)) {
    if (backend.skipped) {
      lines.push(`GPU skipped: ${backend.skipped}`, "");
      continue;
    }
    lines.push(`## ${name.toUpperCase()}`, "");
    if (name === "gpu") lines.push(backend.adapter === "SwiftShader" ?
      "GPU: SwiftShader (software), not hardware" : "GPU: hardware", "");
    lines.push("| Time (s) | Volume (m³) | Rain input (m³) | " +
      "Max depth (m) | Wet cells |", "| ---: | ---: | ---: | ---: | ---: |");
    for (const s of backend.snapshots)
      lines.push(`| ${s.time} | ${s.volume} | ${s.rainVolume} | ` +
        `${s.maxDepth} | ${s.wetCells} |`);
    if (backend.comparisons) {
      lines.push("", "Comparisons (depth and momentum):", "",
        "| Time (s) | Max Δh (m) | Max Δhu | Max Δhv | Relative L1 h |",
        "| ---: | ---: | ---: | ---: | ---: |");
      for (const c of backend.comparisons)
        lines.push(`| ${c.time} | ${c.maxAbsH} | ${c.maxAbsHu} | ` +
          `${c.maxAbsHv} | ${c.relativeL1H} |`);
    }
    lines.push("");
  }
  if (report.sensitivity) {
    lines.push("## Closed basin (all walls)", "",
      "Residual is volume minus cumulative rain; ratios are — when rain is zero.", "",
      "| Time (s) | Backend | Volume (m³) | Rain volume (m³) | Residual (m³) | Residual / rain | GPU − CPU volume (m³) |",
      "| ---: | --- | ---: | ---: | ---: | ---: | ---: |");
    for (const cpu of report.sensitivity.closed.cpu) {
      const gpu = report.sensitivity.closed.gpu?.find((v) => v.time === cpu.time);
      lines.push(`| ${cpu.time} | CPU | ${cpu.volume} | ${cpu.rainVolume} | ${cpu.residual} | ${cpu.relativeToRain ?? "—"} | — |`);
      if (gpu) lines.push(`| ${gpu.time} | GPU | ${gpu.volume} | ${gpu.rainVolume} | ${gpu.residual} | ${gpu.relativeToRain ?? "—"} | ${gpu.deltaVolume} |`);
    }
    if (report.sensitivity.closed.skipped)
      lines.push("", `Closed GPU skipped: ${report.sensitivity.closed.skipped}`);
    lines.push("", "## Outflow probe (restart at storm end, no rain)", "",
      "| Steps | Time (s) | CPU outflow (m³) | GPU outflow (m³) | GPU − CPU (m³) | Relative difference | GPU closed residual (m³) |",
      "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const row of report.sensitivity.outflowProbe.outputs)
      lines.push(`| ${row.steps} | ${row.time} | ${row.cpuOutflow} | ${row.gpuOutflow ?? "—"} | ${row.outflowDifference ?? "—"} | ${row.relativeDifference ?? "—"} | ${row.gpuClosedResidual ?? "—"} |`);
    if (report.sensitivity.outflowProbe.skipped)
      lines.push("", `Outflow probe skipped: ${report.sensitivity.outflowProbe.skipped}`);
    lines.push("", "## Sensitivity volumes", "",
      "Δvolume is relative to CPU; relative Δvolume is divided by cumulative rain (— when zero).", "",
      "| Time (s) | CPU volume (m³) | Rain volume (m³) | Run | Volume (m³) | Δvolume (m³) | Δvolume / rain | Added at restart (m³) |",
      "| ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |");
    for (const cpu of report.backends.cpu.snapshots) {
      const gpu = report.sensitivity.gpuVolumes?.find((v) => v.time === cpu.time);
      lines.push(`| ${cpu.time} | ${cpu.volume} | ${cpu.rainVolume} | GPU | ${gpu?.volume ?? "—"} | ${gpu?.deltaVolume ?? "—"} | ${gpu?.relativeToRain ?? "—"} | — |`);
      for (const member of report.sensitivity.ensemble) {
        const v = member.volumes.find((entry) => entry.time === cpu.time);
        if (v) lines.push(`| ${cpu.time} | ${cpu.volume} | ${cpu.rainVolume} | CPU ε=${member.epsilon} m | ${v.volume} | ${v.deltaVolume} | ${v.relativeToRain ?? "—"} | ${member.addedVolume} |`);
      }
    }
    lines.push("");
    lines.push("## Sensitivity", "", "| Time (s) | GPU max Δh (m) | GPU relative L1 h | CPU ε (m) | CPU max Δh (m) | CPU relative L1 h |",
      "| ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const member of report.sensitivity.ensemble) {
      for (const c of member.comparisons) {
        const gpu = report.backends.gpu?.comparisons?.find((g) => g.time === c.time);
        lines.push(`| ${c.time} | ${gpu?.maxAbsH ?? "—"} | ${gpu?.relativeL1H ?? "—"} | ${member.epsilon} | ${c.maxAbsH} | ${c.relativeL1H} |`);
      }
    }
    lines.push("", "Worst GPU–CPU cells at the last output:", "",
      "| Index | x | y | CPU h (m) | GPU h (m) | Bed (m) | Absolute Δh (m) |",
      "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const c of report.sensitivity.worstCells)
      lines.push(`| ${c.index} | ${c.x} | ${c.y} | ${c.cpuDepth} | ${c.gpuDepth} | ${c.bed} | ${c.absDifference} |`);
    lines.push("");
  }
  lines.push("## Checks", "", ...Object.entries(report.checks)
    .map(([key, value]) => `- ${key}: ${value}`), "");
  return lines.join("\n");
}
async function gpuRun(server, built, cpu, options) {
  const { chromium } = await import("@playwright/test");
  if (!server.httpServer?.listening) await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw Error("No server port");
  const url = `http://127.0.0.1:${address.port}/scenario-runner`;
  const browser = await chromium.launch({ executablePath: options.chromium,
    args: ["--enable-unsafe-webgpu", ...(options["software-gpu"] ? [
      "--enable-features=Vulkan", "--use-angle=swiftshader",
      "--use-webgpu-adapter=swiftshader",
    ] : [])] });
  try {
    const page = await browser.newPage();
    await page.route(url, (route) => route.fulfill({ contentType: "text/html",
      body: "<!doctype html><title>Scenario runner</title>" }));
    await page.goto(url);
    const input = { grid: built.grid,
      state: Object.fromEntries(Object.entries(built.state)
        .map(([k, v]) => [k, Array.from(v)])),
      options: { ...built.options, manning: Array.from(built.options.manning),
        rain: { ...built.options.rain,
          factors: Array.from(built.options.rain.factors) } },
      outputTimes: cpu.snapshots.map((s) => s.time), dts: cpu.dts };
    return await page.evaluate(async (data) => {
      const { initGpu } = await import("/src/gpu/device.ts");
      const { runGpu } = await import("/scenarios/run.ts");
      const gpu = await initGpu();
      if (!gpu.ok) return { skipped: `${gpu.reason}: ${String(gpu.detail)}` };
      try {
        const state = Object.fromEntries(Object.entries(data.state)
          .map(([k, v]) => [k, Float64Array.from(v)]));
        const options = { ...data.options,
          manning: Float64Array.from(data.options.manning),
          rain: { ...data.options.rain,
            factors: Float64Array.from(data.options.rain.factors) } };
        const result = await runGpu({ ...data, state, options }, data.dts,
          gpu.device, data.outputTimes);
        return { snapshots: result.snapshots,
          states: result.states.map((s) => ({ time: s.time,
            h: Array.from(s.h), hu: Array.from(s.hu),
            hv: Array.from(s.hv) })) };
      } finally { gpu.device.destroy(); }
    }, input);
  } finally { await browser.close(); }
}
async function main() {
  const { values: opts } = parseArgs({ options: {
    scenario: { type: "string" }, backend: { type: "string", default: "cpu" },
    sensitivity: { type: "boolean" },
    "software-gpu": { type: "boolean" }, chromium: { type: "string" },
    until: { type: "string" }, "max-dem-cells": { type: "string" },
    out: { type: "string" }, summary: { type: "string" },
    help: { type: "boolean" },
  } });
  if (opts.help) { console.log(help); return; }
  if (!opts.scenario || !opts.out) throw Error("--scenario and --out required");
  if (!["cpu", "gpu", "both"].includes(opts.backend))
    throw Error("--backend must be cpu, gpu, or both");
  if (opts.sensitivity && opts.backend !== "both")
    throw Error("--sensitivity requires --backend both");
  const until = opts.until === undefined ? undefined : Number(opts.until);
  if (opts.until !== undefined && (!opts.until.trim() ||
    !Number.isFinite(until) || until < 0))
    throw Error("--until must be finite and nonnegative");
  const maxCells = opts["max-dem-cells"] === undefined ? 3600 * 3600 :
    Number(opts["max-dem-cells"]);
  if (!Number.isSafeInteger(maxCells) || maxCells < 1)
    throw Error("--max-dem-cells must be a positive integer");
  const file = resolve(opts.scenario);
  const bytes = await readFile(file);
  const json = JSON.parse(bytes.toString("utf8"));
  const load = async (uri) => {
    const data = await readFile(resolve(dirname(file), uri));
    return data.buffer.slice(data.byteOffset,
      data.byteOffset + data.byteLength);
  };
  const server = await createServer({ configFile: false, logLevel: "silent",
    server: { host: "127.0.0.1", port: 0, watch: null } });
  try {
    const { buildScenario } =
      await server.ssrLoadModule("/src/scenario/build.ts");
    const { runCpu, compare, sensitivityEnsemble, volumeComparisons, closedBasinReport,
      outflowProbeInput, outflowProbeReport, runOutflowProbeCpu } =
      await server.ssrLoadModule("/scenarios/run.ts");
    const dem = await server.ssrLoadModule("/src/terrain/dem.ts");
    const built = await buildScenario(json, load, { maxDemCells: maxCells });
    const start = performance.now();
    const cpu = runCpu(built, until);
    const backends = { cpu: { snapshots: cpu.snapshots, steps: cpu.dts.length,
      wallSeconds: seconds(start) } };
    let resultStates;
    if (opts.backend !== "cpu") {
      const gpuStart = performance.now();
      try {
        const result = await gpuRun(server, built, cpu, opts);
        resultStates = result.states;
        backends.gpu = result.skipped ? result : {
          snapshots: result.snapshots, wallSeconds: seconds(gpuStart),
          adapter: opts["software-gpu"] ? "SwiftShader" : "hardware",
          comparisons: compare(cpu.states, result.states),
        };
      } catch (error) { backends.gpu = { skipped: String(error) }; }
    }
    let sensitivity;
    if (opts.sensitivity) {
      const stormEnd = built.scenario.storm.durationS;
      const ensemble = sensitivityEnsemble(built, cpu.states, stormEnd);
      const gpuStates = backends.gpu?.skipped ? null : resultStates;
      const lastCpu = cpu.states.at(-1);
      const lastGpu = gpuStates?.at(-1);
      const worstCells = lastCpu && lastGpu ? Array.from(lastCpu.h, (depth, i) => ({
        index: i, x: i % built.grid.nx, y: Math.floor(i / built.grid.nx),
        cpuDepth: depth, gpuDepth: lastGpu.h[i], bed: built.state.z[i],
        absDifference: Math.abs(depth - lastGpu.h[i]),
      })).sort((a, b) => b.absDifference - a.absDifference).slice(0, 5) : [];
      const gpuVolumes = backends.gpu?.snapshots ?
        volumeComparisons(cpu.snapshots, backends.gpu.snapshots) : null;
      const closedInput = { ...built, options: { ...built.options, boundaries: {} } };
      const closedCpu = runCpu(closedInput, until);
      let closedGpu;
      try { closedGpu = await gpuRun(server, closedInput, closedCpu, opts); }
      catch (error) { closedGpu = { skipped: String(error) }; }
      const closed = { ...closedBasinReport(closedCpu.snapshots,
        closedGpu.snapshots ?? null),
        ...(closedGpu.skipped ? { skipped: closedGpu.skipped } : {}) };
      const restart = cpu.states.find((state) => state.time >= stormEnd);
      let outflowProbe = { outputs: [], skipped: "No CPU output at or after storm end" };
      if (restart) {
        const openInput = outflowProbeInput(built, restart, false);
        const probeClosedInput = outflowProbeInput(built, restart, true);
        const openCpu = runOutflowProbeCpu(openInput);
        const probeClosedCpu = runOutflowProbeCpu(probeClosedInput, openCpu.dts);
        let openGpu, probeClosedGpu;
        try {
          openGpu = await gpuRun(server, openInput, openCpu, opts);
          probeClosedGpu = await gpuRun(server, probeClosedInput, openCpu, opts);
        } catch (error) { openGpu = { skipped: String(error) }; }
        const skipped = openGpu?.skipped ?? probeClosedGpu?.skipped;
        outflowProbe = { outputs: outflowProbeReport(openCpu.snapshots,
          probeClosedCpu.snapshots, openGpu?.snapshots ?? null,
          probeClosedGpu?.snapshots ?? null), ...(skipped ? { skipped } : {}) };
      }
      sensitivity = { gpuVolumes, ensemble, worstCells, closed, outflowProbe };
    }
    const snapshots = Object.values(backends).flatMap((b) => b.snapshots ?? []);
    const comparisons = backends.gpu?.comparisons;
    const checks = { finite: snapshots.every((s) => s.finite),
      nonnegative: snapshots.every((s) => s.minDepth >= 0),
      volumeWithinInput: snapshots.every((s) =>
        s.volume <= s.rainVolume * (1 + 1e-9)),
      gpuAgreement: comparisons ? comparisons.every((c) =>
        c.maxAbsH <= 1e-4 && c.relativeL1H <= 1e-4) : null };
    let commit = null;
    try { commit = execFileSync("git", ["rev-parse", "HEAD"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch { /* Git metadata is optional. */ }
    const demFile = resolve(dirname(file), built.scenario.terrain.dem.uri);
    const report = { reportVersion: 0, generatedAt: new Date().toISOString(),
      commit,
      scenario: { name: built.scenario.name, file, sha256: hash(bytes) },
      inputs: { demFile, demSha256: hash(await readFile(demFile)) },
      grid: { ...built.grid, origin: built.terrain.origin,
        crs: built.terrain.crs, activeCount: built.terrain.activeCount,
        outlet: built.outlet }, provenance: built.provenance,
      notice: built.notice, licenceNotices:
        built.scenario.terrain.dem.source.name
          .startsWith("Copernicus DEM GLO-30")
          ? [dem.COPERNICUS_GLO30_MODIFIED_NOTICE,
            dem.COPERNICUS_GLO30_LIABILITY]
          : [], backends, checks, ...(sensitivity ? { sensitivity } : {}) };
    await write(opts.out, `${JSON.stringify(report, null, 2)}\n`);
    if (opts.summary) await write(opts.summary, summary(report));
    if (checks.gpuAgreement === false) console.error("WARN: GPU disagreement");
    if (!checks.finite || !checks.nonnegative || !checks.volumeWithinInput ||
      backends.gpu?.skipped) process.exitCode = 1;
  } finally { await server.close(); }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
