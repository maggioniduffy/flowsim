import {
  alternatingBlockStorm, DesignStormRangeError, estimateTimeOfConcentration, GeometryImportError, HYDRO_RUN_LIMITS,
  importGeometry, measureBasin, measureChannel, rationalPeakDischargeM3s,
  type BasinMorphometry, type ChannelMorphometry, type ConcentrationInputs, type DesignStormErrorCode,
  type GeometryErrorCode, type GeometryFeature, type Position,
} from "../hydro";
import { maxFileBytes } from "../hydro/geometry/shared";
import type { Dem } from "../terrain/dem";
import type { Bbox } from "../terrain/glo30";

type InputErrorCode = "STORM_BLOCK_LIMIT" | "IDF_PERIOD_REQUIRED" | "GEOMETRY_FILE" | "DEM_UNAVAILABLE"
  | "DEM_WINDOW" | "DEM_OUTLET";
export type ToolIssueCode = InputErrorCode | DesignStormErrorCode | GeometryErrorCode;
export type ToolIssue = { issue: ToolIssueCode; detail?: string };
export const MAX_GEOMETRY_BYTES = maxFileBytes;
export const MAX_STORM_BLOCKS = HYDRO_RUN_LIMITS.maxSteps;

export class HydroToolError extends Error {
  constructor(readonly code: InputErrorCode) { super(code); }
}

export function toolIssue(error: unknown, fallback: ToolIssueCode): ToolIssue {
  if (error instanceof GeometryImportError) {
    const detail = error.code === "unsupported-crs" ? error.message.split(": ").slice(1).join(": ") : undefined;
    return { issue: error.code, detail };
  }
  if (error instanceof DesignStormRangeError || error instanceof HydroToolError) return { issue: error.code };
  return { issue: fallback };
}

export function hydroNumber(value: string | undefined): number {
  const text = value?.trim() ?? "";
  return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text)
    ? Number(text.replace(",", ".")) : NaN;
}

export interface StormDraft {
  durations: string;
  years: string;
  intensities: string;
  source: string;
  period: string;
  block: string;
  total: string;
  returnPeriod: string;
}

export function buildDesignStorm(draft: StormDraft) {
  const list = (text: string) => text.trim().split(/\s+/).filter(Boolean).map(hydroNumber);
  const block = hydroNumber(draft.block);
  const total = hydroNumber(draft.total);
  if (!draft.period.trim()) throw new HydroToolError("IDF_PERIOD_REQUIRED");
  const durationsMinutes = list(draft.durations);
  // The editor and run both use the simulation step budget. Reject large allocations before calling the solver.
  if (block >= durationsMinutes[0] && total <= durationsMinutes.at(-1)! && Math.round(total / block) > MAX_STORM_BLOCKS) {
    throw new HydroToolError("STORM_BLOCK_LIMIT");
  }
  return alternatingBlockStorm({
    durationsMinutes, returnPeriodsYears: list(draft.years),
    intensitiesMmH: draft.intensities.trim().split(/\r?\n/).map(list),
    source: draft.source, period: draft.period,
  }, block, total, hydroNumber(draft.returnPeriod));
}

export type ConcentrationField = "kirpichLength" | "kirpichSlope" | "californiaLength" | "californiaRelief"
  | "temezLength" | "temezSlope" | "giandottiLength" | "basinAreaKm2" | "meanElevationAboveOutletM"
  | "flowPathLengthM" | "meanBasinSlopeMPerM" | "curveNumber";
const metresPerFoot = 0.3048;

export type ConcentrationDraft = Partial<Record<ConcentrationField, string>>;

export function calculateConcentration(draft: ConcentrationDraft) {
  const read = (field: ConcentrationField, metresPerUnit = 1) =>
    draft[field]?.trim() ? hydroNumber(draft[field]) * metresPerUnit : undefined;
  const inputs: ConcentrationInputs = {
    mainChannelLengthM: read("kirpichLength"), channelSlopeMPerM: read("kirpichSlope"),
    longestWatercourseLengthM: read("californiaLength", 1609.344),
    basinReliefToOutletM: read("californiaRelief", metresPerFoot),
    flowPathLengthM: read("flowPathLengthM"), meanBasinSlopeMPerM: read("meanBasinSlopeMPerM"), curveNumber: read("curveNumber"),
  };
  return {
    ...estimateTimeOfConcentration(inputs),
    temez: estimateTimeOfConcentration({
      mainChannelLengthM: read("temezLength"), channelSlopeMPerM: read("temezSlope"),
    }).temez,
    giandotti: estimateTimeOfConcentration({
      mainChannelLengthM: read("giandottiLength"), basinAreaKm2: read("basinAreaKm2"),
      meanElevationAboveOutletM: read("meanElevationAboveOutletM"),
    }).giandotti,
  };
}

export function basinConcentrationInputs(basin: BasinMorphometry): ConcentrationDraft {
  return {
    basinAreaKm2: String(basin.basinAreaKm2),
    ...(basin.basinReliefToOutletM !== undefined && { californiaRelief: String(basin.basinReliefToOutletM / metresPerFoot) }),
    ...(basin.meanElevationAboveOutletM !== undefined && { meanElevationAboveOutletM: String(basin.meanElevationAboveOutletM) }),
    ...(basin.meanBasinSlopeMPerM !== undefined && { meanBasinSlopeMPerM: String(basin.meanBasinSlopeMPerM) }),
  };
}

export type MainChannelMethod = "kirpich" | "temez" | "giandotti";

export type ConcentrationGeometryGroup = "basin" | MainChannelMethod;

const geometryFields: Record<ConcentrationGeometryGroup, readonly ConcentrationField[]> = {
  basin: ["basinAreaKm2", "californiaRelief", "meanElevationAboveOutletM", "meanBasinSlopeMPerM"],
  kirpich: ["kirpichLength", "kirpichSlope"],
  temez: ["temezLength", "temezSlope"],
  giandotti: ["giandottiLength"],
};

export function replaceConcentrationGeometry(draft: ConcentrationDraft, group: ConcentrationGeometryGroup,
  inputs: ConcentrationDraft): ConcentrationField[] {
  const copied: ConcentrationField[] = [];
  for (const field of geometryFields[group]) {
    if (inputs[field] === undefined) delete draft[field];
    else {
      draft[field] = inputs[field];
      copied.push(field);
    }
  }
  return copied;
}

export function channelConcentrationInputs(channel: ChannelMorphometry, method: MainChannelMethod): ConcentrationDraft {
  const slope = channel.channelSlopeMPerM?.toString();
  const length = String(channel.mainChannelLengthM);
  if (method === "kirpich") return { kirpichLength: length, ...(slope !== undefined && { kirpichSlope: slope }) };
  if (method === "temez") return { temezLength: length, ...(slope !== undefined && { temezSlope: slope }) };
  return { giandottiLength: length };
}

export interface RationalDraft { coefficient: string; intensity: string; area: string }

export function calculateRational(draft: RationalDraft) {
  const coefficient = hydroNumber(draft.coefficient), intensity = hydroNumber(draft.intensity), area = hydroNumber(draft.area);
  return { coefficient, intensity, area, peak: rationalPeakDischargeM3s(coefficient, intensity, area) };
}

type Geometry = GeometryFeature["geometry"];
export type GeometryTask =
  | { kind: "import"; bytes: ArrayBuffer; name: string }
  | { kind: "measure"; geometry: Geometry; elevation?: { outlet?: Position } };

export type GeometryMeasurement =
  | { kind: "basin"; values: BasinMorphometry }
  | { kind: "channel"; values: ChannelMorphometry };

type GeometryResult = { kind: "features"; features: GeometryFeature[] }
  | { kind: "measurement"; measurement: GeometryMeasurement };
export type GeometryReply = ToolIssue | GeometryResult;
type SolveGeometry = (task: GeometryTask, signal: AbortSignal) => Promise<GeometryReply>;
export interface GeometryWorkerInput { task: GeometryTask; dem?: Dem }

export function morphometryDemWindow(geometry: Geometry, outlet?: Position): Bbox {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  const ranges = (coordinates: Position[] | Position[][] | Position[][][]): void => {
    for (const point of coordinates) {
      if (typeof point[0] !== "number") ranges(point as Position[] | Position[][]);
      else include(point as Position);
    }
  };
  function include([lon, lat]: Position): void {
    west = Math.min(west, lon); south = Math.min(south, lat);
    east = Math.max(east, lon); north = Math.max(north, lat);
  }
  ranges(geometry.coordinates);
  if (outlet) include(outlet);
  // Leave a raster-cell margin even for a horizontal or vertical line.
  const padding = 1 / 3600;
  west = Math.max(-180, west - padding); east = Math.min(180, east + padding);
  south = Math.max(-90, south - padding); north = Math.min(90, north + padding);
  const tiles = (Math.ceil(east) - Math.floor(west)) * (Math.ceil(north) - Math.floor(south));
  if (tiles > 16 || east - west > 180) throw new HydroToolError("DEM_WINDOW");
  return { west, south, east, north };
}

export function outletPosition(lon: string, lat: string): Position | undefined {
  if (!lon.trim() && !lat.trim()) return;
  const result: Position = [hydroNumber(lon), hydroNumber(lat)];
  if (!result.every(Number.isFinite) || Math.abs(result[0]) > 180 || Math.abs(result[1]) > 90) {
    throw new HydroToolError("DEM_OUTLET");
  }
  return result;
}

export async function geometryTask(task: GeometryTask, dem?: Dem): Promise<GeometryResult> {
  if (task.kind === "import") return { kind: "features", features: await importGeometry(task.bytes, task.name) };
  const { geometry, elevation } = task;
  // Missing tiles in the viewer mosaic are filled with sea level rather than measured.
  if (elevation && (!dem || dem.missingTiles?.length)) throw new HydroToolError("DEM_UNAVAILABLE");
  const measurement: GeometryMeasurement = geometry.type === "Polygon" || geometry.type === "MultiPolygon"
    ? { kind: "basin", values: measureBasin(geometry, { dem, outlet: elevation?.outlet }) }
    : { kind: "channel", values: measureChannel(geometry, dem) };
  return { kind: "measurement", measurement };
}

type GeometryFile = Pick<File, "name" | "size" | "arrayBuffer">;
interface MorphometryState {
  fileName: string;
  features: readonly GeometryFeature[];
  index?: number;
  measurement?: GeometryMeasurement;
  pending?: "import" | "measure" | "elevation";
  cancelled?: boolean;
  issue?: ToolIssueCode;
  detail?: string;
}

export function createMorphometryController(solve: SolveGeometry) {
  let state: MorphometryState = { fileName: "", features: [] };
  let active: AbortController | undefined;
  const listeners = new Set<() => void>();

  function publish(update: Partial<MorphometryState>): void {
    state = { ...state, ...update };
    listeners.forEach(listener => listener());
  }

  function stop(): void {
    active?.abort();
    active = undefined;
  }

  async function run(pending: NonNullable<MorphometryState["pending"]>, task: (signal: AbortSignal) => Promise<GeometryReply>) {
    stop();
    const request = new AbortController();
    active = request;
    publish({ pending, cancelled: false, issue: undefined, detail: undefined });
    try {
      const result = await task(request.signal);
      if (active !== request) return;
      if ("issue" in result) publish({ pending: undefined, ...result });
      else if (result.kind === "features") {
        publish({ pending: undefined, features: result.features });
        if (result.features.length === 1) await select(0);
      } else publish({ pending: undefined, measurement: result.measurement });
    } catch (error) {
      if (active === request) publish({ pending: undefined, ...toolIssue(error, pending === "elevation" ? "DEM_UNAVAILABLE" : "GEOMETRY_FILE") });
    } finally {
      if (active === request) active = undefined;
    }
  }

  function select(index?: number): Promise<void> {
    stop();
    const feature = index === undefined ? undefined : state.features[index];
    publish({ index: feature ? index : undefined, measurement: undefined, pending: undefined, cancelled: false, issue: undefined, detail: undefined });
    return feature ? run("measure", signal => solve({ kind: "measure", geometry: feature.geometry }, signal)) : Promise.resolve();
  }

  return {
    get state() { return state; },
    subscribe(listener: () => void) { listeners.add(listener); },
    async load(file: GeometryFile) {
      stop();
      publish({ fileName: file.name, features: [], index: undefined, measurement: undefined, pending: undefined, cancelled: false, issue: undefined, detail: undefined });
      if (file.size > MAX_GEOMETRY_BYTES) {
        publish({ issue: "size-limit", detail: undefined });
        return;
      }
      await run("import", async signal => {
        const bytes = await file.arrayBuffer();
        signal.throwIfAborted();
        if (bytes.byteLength > MAX_GEOMETRY_BYTES) return { issue: "size-limit" };
        return solve({ kind: "import", bytes, name: file.name }, signal);
      });
    },
    select,
    async elevation(outlet?: Position) {
      const feature = state.index === undefined ? undefined : state.features[state.index];
      if (feature) await run("elevation", signal => solve({ kind: "measure", geometry: feature.geometry, elevation: { outlet } }, signal));
    },
    resetElevation() {
      if (state.measurement?.values.source || state.pending === "elevation" || state.issue) void select(state.index);
    },
    cancel() { stop(); publish({ pending: undefined, cancelled: true }); },
  };
}
