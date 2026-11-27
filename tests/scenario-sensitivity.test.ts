import { describe, expect, it } from "vitest";
import { closedBasinReport, outflowProbeInput, outflowProbeReport, runOutflowProbeCpu, runCpu, sensitivityEnsemble, volumeComparisons } from "../scenarios/run";
import { createState } from "../src/core/grid";

const grid = { nx: 3, ny: 1, dx: 10, dy: 10 };

describe("scenario sensitivity", () => {
  it("preserves the default CPU result shape", () => {
    const result = runCpu({ grid, state: createState(grid), options: {},
      outputTimes: [0, 1] });
    expect(Object.keys(result)).toEqual(["snapshots", "dts", "states"]);
    expect(Object.keys(result.snapshots[0])).toEqual(["time", "volume",
      "rainVolume", "maxDepth", "minDepth", "wetCells", "finite"]);
  });

  it("compares perturbations against the unperturbed drainage", () => {
    const state = createState(grid);
    state.h.set([0.1, 0.2, 0.3]);
    const input = { grid, state, options: { boundaries: {
      right: { type: "outflow" as const } } }, outputTimes: [0, 1, 2] };
    const cpu = runCpu(input);
    const result = sensitivityEnsemble(input, cpu.states, 1, [0, 1e-7, 1e-6, 1e-5]);
    expect(result.map((r) => r.epsilon)).toEqual([0, 1e-7, 1e-6, 1e-5]);
    expect(result[0].comparisons[0].maxAbsH).toBe(0);
    expect(result[0].comparisons[0].relativeL1H).toBe(0);
    expect(result[0].addedVolume).toBe(0);
    expect(result[0].volumes).toHaveLength(3);
    expect(result[0].volumes.every((v) => v.deltaVolume === 0)).toBe(true);
    expect(result[1].addedVolume).toBeCloseTo(3 * 100 * 1e-7);
    expect(result[1].volumes[1].deltaVolume).toBeCloseTo(result[1].addedVolume);
    expect(result[1].volumes[1].relativeToRain).toBeNull();
    for (let i = 1; i < result.length; i++) {
      expect(result[i].comparisons[0].maxAbsH)
        .toBeGreaterThan(result[i - 1].comparisons[0].maxAbsH);
      expect(result[i].comparisons[0].relativeL1H)
        .toBeGreaterThan(result[i - 1].comparisons[0].relativeL1H);
    }
  });

  it("reports closed-basin mass conservation at every output", () => {
    const input = { grid, state: createState(grid), options: {
      boundaries: {}, rain: { series: [{ time: 0, value: 0.001 }] } },
      outputTimes: [0, 1, 2, 3] };
    const cpu = runCpu(input);
    const closed = closedBasinReport(cpu.snapshots, cpu.snapshots);
    expect(closed.cpu).toHaveLength(4);
    expect(closed.gpu).toHaveLength(4);
    for (const entry of closed.cpu) {
      expect(entry).toHaveProperty("volume");
      expect(entry).toHaveProperty("rainVolume");
      expect(entry).toHaveProperty("residual");
      expect(entry).toHaveProperty("relativeToRain");
      if (entry.relativeToRain !== null)
        expect(Math.abs(entry.relativeToRain)).toBeLessThanOrEqual(1e-10);
    }
    expect(closed.gpu?.every((entry) => entry.deltaVolume === 0)).toBe(true);
  });

  it("probes outflow from the same rain-free restart", () => {
    const state = createState(grid);
    state.h.set([0.2, 0.2, 0.2]);
    const input = { grid, state, options: { boundaries: {
      right: { type: "outflow" as const } }, rain: {
      series: [{ time: 0, value: 0.01 }], factors: new Float64Array([1, 2, 1]) } },
      outputTimes: [0, 1] };
    const restart = runCpu(input, 0).states[0];
    const open = outflowProbeInput(input, restart, false);
    const closed = outflowProbeInput(input, restart, true);
    expect(open.options.rain?.series.every((p) => p.value === 0)).toBe(true);
    expect(open.options.rain?.factors).toEqual(input.options.rain.factors);
    expect(open.state.h).not.toBe(restart.h);
    const openCpu = runOutflowProbeCpu(open);
    const closedCpu = runOutflowProbeCpu(closed, openCpu.dts);
    const report = outflowProbeReport(openCpu.snapshots, closedCpu.snapshots,
      openCpu.snapshots, closedCpu.snapshots);
    expect(report.map((r) => r.steps)).toEqual([0, 1, 10, 100]);
    for (const entry of report) {
      expect(Math.abs(entry.gpuClosedResidual!) / closedCpu.snapshots[0].volume)
        .toBeLessThanOrEqual(1e-10);
      expect(entry.cpuOutflow).toBeGreaterThanOrEqual(0);
      expect(entry.outflowDifference).toBe(0);
      expect(entry.relativeDifference).toBe(entry.cpuOutflow === 0 ? null : 0);
    }
  });

  it("reports zero volume differences for identical snapshots", () => {
    const cpu = runCpu({ grid, state: createState(grid), options: {},
      outputTimes: [0, 1] });
    expect(volumeComparisons(cpu.snapshots, cpu.snapshots)).toEqual(
      cpu.snapshots.map((s) => ({ time: s.time, volume: s.volume,
        deltaVolume: 0, relativeToRain: null })));
    const reference = { ...cpu.snapshots[1], volume: 10, rainVolume: 20 };
    expect(volumeComparisons([reference], [{ ...reference, volume: 8 }]))
      .toEqual([{ time: 1, volume: 8, deltaVolume: -2, relativeToRain: -0.1 }]);
  });
});
