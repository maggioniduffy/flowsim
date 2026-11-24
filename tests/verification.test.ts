import { describe, expect, it } from "vitest";
import { mergeVerificationReports, runVerification } from "../verification/engine";
import { caseIds } from "../verification/types";

const provenance = {
  commitSha: "0123456789abcdef0123456789abcdef01234567",
  date: "2026-11-24T00:00:00.000Z",
};

describe("verification runner", () => {
  it("reports the fast CPU metrics and convergence for both solver orders", async () => {
    const runs = await Promise.all(
      ([1, 2] as const).map((order) =>
        runVerification({ backend: "cpu", order, mode: "fast", ...provenance }),
      ),
    );
    const report = mergeVerificationReports(runs);
    expect(report).toMatchObject({ ...provenance, mode: "fast", gatePassed: false });
    expect(report.results).toHaveLength(18);
    for (const [i, run] of runs.entries()) {
      expect(new Set(run.results.map((result) => result.case))).toEqual(new Set(caseIds));
      expect(run.results.every((result) => result.backend === "cpu" && result.order === i + 1)).toBe(true);
      expect(run.results.every((result) => !result.error && result.profile !== null)).toBe(true);
      expect(run.results.filter((result) => result.acceptanceResolution)).toHaveLength(5);
      const waves = run.results.filter((result) => result.case === "ritter");
      expect(waves.map(({ resolution }) => resolution.nx)).toEqual([64, 128, 256]);
      expect(waves[0].convergenceRate).toBeNull();
      for (const [j, result] of waves.entries()) {
        if (j > 0) {
          const coarse = waves[j - 1].metrics[0].value;
          const fine = result.metrics[0].value;
          expect(coarse).toBeGreaterThan(0);
          expect(fine).toBeGreaterThan(0);
          expect(result.convergenceRate).toBeCloseTo(Math.log2(coarse! / fine!));
        }
      }
    }
    expect(JSON.parse(JSON.stringify(report))).toMatchObject({
      ...provenance,
      schemaVersion: 1,
      gatePassed: false,
    });
  });

  it("records an unavailable GPU as a failed run with no accuracy measurements", async () => {
    const report = await runVerification({
      backend: "gpu",
      order: 2,
      mode: "full",
      cases: ["rain"],
      ...provenance,
    });
    expect(report).toMatchObject({ pass: false, gatePassed: false });
    expect(report.results).toEqual([
      expect.objectContaining({
        case: "rain",
        backend: "gpu",
        metrics: [],
        profile: null,
        pass: false,
        error: "WebGPU device unavailable",
      }),
    ]);
  });
});
