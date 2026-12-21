import type { BuiltScenario } from "../scenario/build";
import type { OutputPoint } from "../scenario/schema";
import { cellCentre } from "./geo";
import { pointSeries } from "./sample";
import type { RunResult } from "./simulate";

type Units = "m" | "m/s" | "m2/s" | "s";
type Shape = readonly [ny: number, nx: number];

export interface SideFileRef<U extends Units = Units> {
  path: string;
  dtype: "float32";
  byteOrder: "little";
  shape: Shape;
  units: U;
}

export type VerificationReportRef = { schemaVersion: 1; commitSha: string };

export interface ExportedOutlet extends Pick<BuiltScenario["outlet"],
  "edge" | "condition" | "conditionFallback" | "slope" | "slopeSource" | "undrainedComponents" | "snap"> {
  lon: number;
  lat: number;
  drainCells: number;
}

export interface ResultExportMetadata {
  solverVersion: string;
  commit: string;
  verificationReport: VerificationReportRef;
  createdAt?: string;
  points?: OutputPoint[];
  synthetic?: boolean;
}

const dateTime = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const syntheticCase = "caso sintético";
const unverified = "sin verificar";
const bytesPerValue = Float32Array.BYTES_PER_ELEMENT;

function requireText(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a nonempty string`);
  }
}

function validateMetadata(meta: ResultExportMetadata): void {
  if (!meta || typeof meta !== "object") throw new TypeError("Result metadata is required");
  requireText(meta.solverVersion, "solverVersion");
  requireText(meta.commit, "commit");

  const report = meta.verificationReport;
  if (!report || typeof report !== "object") throw new TypeError("verificationReport is required");
  if (report.schemaVersion !== 1) throw new RangeError("verificationReport.schemaVersion must be 1");
  requireText(report.commitSha, "verificationReport.commitSha");

  if (meta.createdAt !== undefined) {
    const stamp = meta.createdAt;
    if (typeof stamp !== "string" || !dateTime.test(stamp) || !Number.isFinite(Date.parse(stamp))) {
      throw new RangeError("createdAt must be an ISO date-time");
    }
    const date = stamp.slice(0, 10);
    if (new Date(date).toISOString().slice(0, 10) !== date) {
      throw new RangeError("createdAt must be an ISO date-time");
    }
  }

  if (meta.synthetic !== undefined && typeof meta.synthetic !== "boolean") {
    throw new TypeError("synthetic must be a boolean");
  }
  if (meta.points !== undefined) {
    if (!Array.isArray(meta.points)) throw new TypeError("points must be an array");
    for (const point of meta.points) {
      if (!point || typeof point !== "object") throw new TypeError("points must contain objects");
      requireText(point.id, "points.id");
      if (!Number.isFinite(point.lon) || Math.abs(point.lon) > 180 ||
          !Number.isFinite(point.lat) || Math.abs(point.lat) > 90) {
        throw new RangeError("points must have valid longitude and latitude");
      }
    }
  }
}

function summarizeSources(provenance: BuiltScenario["provenance"], key: "source" | "period"): string {
  return [...new Set(provenance.map(entry => entry[key].trim() || unverified))].join("; ") || unverified;
}

/** Export the result metadata and row-major Float32 side files without performing I/O. */
export function exportResult(built: BuiltScenario, run: RunResult, meta: ResultExportMetadata) {
  validateMetadata(meta);
  const { nx, ny, dx, dy } = built.grid;
  const { crs, origin } = built.terrain;
  const scenario: { name: string; version: number; sourceVersion?: number } = built.scenario;
  const files = new Map<string, ArrayBuffer>();
  const writeSideFile = <U extends Units>(path: string, values: Float32Array, units: U): SideFileRef<U> => {
    if (values.length !== nx * ny) throw new RangeError(`${path} does not match the grid shape`);
    const buffer = new ArrayBuffer(values.length * bytesPerValue);
    const view = new DataView(buffer);
    for (let i = 0; i < values.length; i++) view.setFloat32(i * bytesPerValue, values[i], true);
    files.set(path, buffer);
    return { path, dtype: "float32", byteOrder: "little", shape: [ny, nx], units };
  };

  const points = (meta.points ?? built.scenario.output.points).map(({ id, lon, lat }) => {
    const sample = pointSeries(run, built, lon, lat);
    const series = sample?.times.map((time_s, i) => ({ time_s, depth_m: sample.depth[i] })) ?? [];
    return { id, lon, lat, series };
  });
  const { maxH, maxSpeed, maxUnitQ, tMaxH } = run.envelope;
  const { schemaVersion, commitSha } = meta.verificationReport;
  const provenance = built.provenance.map(({ input, label, source, period, verified, missingTiles }) => ({
    input, label,
    source: source.trim() ? source : unverified,
    period: period.trim() ? period : unverified,
    verified,
    ...(missingTiles === undefined ? {} : { missingTiles: [...missingTiles] }),
  }));
  const synthetic = meta.synthetic ?? (provenance.length > 0 && provenance.every(entry => entry.period === syntheticCase));

  const { index, edge, path, condition, conditionFallback, slope, slopeSource,
    undrainedComponents, snap } = built.outlet;
  const [lon, lat] = cellCentre(built.terrain, index % nx, Math.floor(index / nx));
  const outlet: ExportedOutlet = {
    lon, lat, edge, drainCells: path.length, condition, slope, slopeSource,
    ...(conditionFallback && { conditionFallback }),
    undrainedComponents, ...(snap && { snap: { ...snap } }),
  };
  const json = {
    schemaVersion: 1 as const,
    metadata: {
      solverVersion: meta.solverVersion,
      backend: run.backend,
      commit: meta.commit,
      createdAt: meta.createdAt ?? new Date().toISOString(),
      verificationReport: { schemaVersion, commitSha },
      snapshotIntervalS: run.snapshotIntervalS,
      steps: run.steps,
      intervalGrown: run.intervalGrown,
    },
    scenario: { name: scenario.name, sourceVersion: scenario.sourceVersion ?? scenario.version },
    outlet,
    provenance,
    grid: { nx, ny, dx, dy, crs: { ...crs }, origin: { ...origin } },
    envelopes: {
      maxH: writeSideFile("envelopes/maxH.f32", maxH, "m"),
      maxSpeed: writeSideFile("envelopes/maxSpeed.f32", maxSpeed, "m/s"),
      maxUnitQ: writeSideFile("envelopes/maxUnitQ.f32", maxUnitQ, "m2/s"),
      tMaxH: writeSideFile("envelopes/tMaxH.f32", tMaxH, "s"),
    },
    snapshots: run.frames.map(({ h, hu, hv }, i) => {
      const dir = `snapshots/${String(i).padStart(4, "0")}`;
      return {
        time_s: run.times[i],
        h: writeSideFile(`${dir}/h.f32`, h, "m"),
        hu: writeSideFile(`${dir}/hu.f32`, hu, "m2/s"),
        hv: writeSideFile(`${dir}/hv.f32`, hv, "m2/s"),
      };
    }),
    points,
    verificationStatus: built.notice,
    sources: {
      source: synthetic ? syntheticCase : summarizeSources(provenance, "source"),
      period: synthetic ? syntheticCase : summarizeSources(provenance, "period"),
    },
  };
  return { json, files };
}

/** Decode a side file with the declared shape, independently of host byte order. */
export function readSideFile(ref: SideFileRef, buffer: ArrayBuffer): Float32Array {
  const [ny, nx] = ref.shape;
  if (ref.shape.length !== 2 || !Number.isSafeInteger(ny) || !Number.isSafeInteger(nx) || ny <= 0 || nx <= 0) {
    throw new RangeError("Invalid side-file shape");
  }
  const size = ny * nx;
  if (buffer.byteLength !== size * bytesPerValue) {
    throw new RangeError(`${ref.path} byte length does not match its shape`);
  }
  const values = new Float32Array(size);
  const view = new DataView(buffer);
  for (let i = 0; i < size; i++) values[i] = view.getFloat32(i * bytesPerValue, true);
  return values;
}
