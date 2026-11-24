import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { VerificationReport, VerificationResult } from "../verification/types";
import { caseMetadata } from "../verification/types";

const cli = resolve(__dirname, "../verification/cli.mjs");
const root = resolve(__dirname, "..");
const sha = "0123456789abcdef0123456789abcdef01234567";

function result(backend: "cpu" | "gpu", order: 1 | 2): VerificationResult {
  return {
    case: "lake",
    backend,
    order,
    resolution: { nx: 8, ny: 8, dx: 1, dy: 1 },
    times: [1],
    metrics: [{ id: "depth-linf", value: 0.001, tolerance: 0.05, unit: "-", pass: true }],
    profile: {
      axis: "x",
      quantity: "h",
      unit: "m",
      x: [0, 1],
      numeric: [1, 1],
      analytic: [1, 1],
    },
    convergenceRate: null,
    acceptanceResolution: true,
    pass: true,
  } as VerificationResult;
}

function report(
  backend: "cpu" | "gpu",
  order: 1 | 2,
  commitSha = sha,
  date = "2026-11-24T00:00:00.000Z",
): VerificationReport {
  return {
    schemaVersion: 1,
    commitSha,
    date,
    mode: "fast",
    sources: caseMetadata,
    results: [result(backend, order)],
    pass: true,
    gatePassed: false,
  };
}

function run(...args: string[]) {
  return spawnSync("node", [cli, ...args], { cwd: root, encoding: "utf8" });
}

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "flowsim-cli-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("verification CLI --merge", () => {
  it("merges reports without running cases", () => {
    const a = join(dir, "a.json");
    const b = join(dir, "b.json");
    const out = join(dir, "merged.json");
    writeFileSync(a, JSON.stringify(report("cpu", 1)));
    writeFileSync(b, JSON.stringify(report("gpu", 2, sha, "2026-11-25T00:00:00.000Z")));
    const { stdout, status } = run("--merge", a, "--merge", b, "--out", out);
    expect(status).toBe(0);
    expect(stdout).toContain("PASS cpu order 1 lake 8×8");
    expect(stdout).toContain("PASS gpu order 2 lake 8×8");
    expect(stdout).toContain(`Report written to ${out}`);
    expect(stdout).toContain("Full verification gate: pending");
    expect(stdout).not.toContain("Running");
    const merged = JSON.parse(readFileSync(out, "utf8")) as VerificationReport;
    expect(merged).toMatchObject({
      schemaVersion: 1,
      commitSha: sha,
      mode: "fast",
      date: "2026-11-25T00:00:00.000Z",
      pass: true,
      gatePassed: false,
    });
    expect(merged.results.map((r) => `${r.backend}-${r.order}`)).toEqual(["cpu-1", "gpu-2"]);
  });

  it("exits 1 when the merged report does not pass", () => {
    const a = join(dir, "fail.json");
    const failing = report("cpu", 1);
    failing.results[0].pass = false;
    writeFileSync(a, JSON.stringify(failing));
    const out = join(dir, "failed.json");
    const { stdout, status } = run("--merge", a, "--out", out);
    expect(status).toBe(1);
    expect(stdout).toContain("FAIL cpu order 1 lake");
    expect(readFileSync(out, "utf8")).toContain('"pass": false');
  });

  it("rejects reports from different commits", () => {
    const a = join(dir, "c1.json");
    const b = join(dir, "c2.json");
    writeFileSync(a, JSON.stringify(report("cpu", 1)));
    writeFileSync(b, JSON.stringify(report("cpu", 2, "f".repeat(40))));
    const { stderr, status } = run("--merge", a, "--merge", b, "--out", join(dir, "x.json"));
    expect(status).not.toBe(0);
    expect(stderr).toContain("same mode and commit");
  });

  it("rejects --merge combined with run options", () => {
    const a = join(dir, "ci.json");
    writeFileSync(a, JSON.stringify(report("cpu", 1)));
    const { stderr, status } = run("--merge", a, "--ci");
    expect(status).not.toBe(0);
    expect(stderr).toContain("--merge cannot be combined");
  });
});

describe("verification CLI help", () => {
  it("still prints usage and exits 0", () => {
    const { stdout, status } = run("--help");
    expect(status).toBe(0);
    expect(stdout).toContain("Usage: npm run verify");
    expect(stdout).toContain("--software-gpu");
    expect(stdout).toContain("--merge PATH");
  });
});
