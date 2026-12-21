import { createState, type Grid, type State } from "../core/grid";
import { hyetographToRain } from "../core/hyetograph";
import { normalizeOptions, type Edge, type SolverOptions } from "../core/scenario";
import { demToGrid, type ClippedTerrain } from "../terrain/clip";
import { readDem, type Dem } from "../terrain/dem";
import type { Bbox } from "../terrain/glo30";
import {
  classManning, constantManning, type ManningMap,
} from "../terrain/manning";
import { openOutlet, type Outlet } from "../terrain/outlet";
import { parseScenario, type ScenarioV1 } from "./schema";

/** Load bytes for an input URI. */
export type Loader = (uri: string) => Promise<ArrayBuffer>;
/** Attribution for one scenario input. */
export interface ProvenanceEntry {
  input: "terrain" | "catchment" | "manning" | "storm" | "boundary";
  label: string;
  source: string;
  period: string;
  verified: boolean;
  missingTiles?: string[];
}
/** Solver-ready scenario and its input provenance. */
export interface BuiltScenario {
  scenario: ScenarioV1;
  grid: Grid;
  state: State;
  options: SolverOptions;
  terrain: ClippedTerrain;
  outlet: Outlet;
  manning: ManningMap;
  provenance: ProvenanceEntry[];
  notice: "sin verificar para sitios reales";
  outputTimes: number[];
}
/** Load and assemble a validated scenario without performing I/O itself. */
export async function buildScenario(
  json: unknown, load: Loader,
  options: { maxDemCells?: number; maxGridCells?: number;
    demProvider?: (spec: ScenarioV1["terrain"]["dem"], bbox: Bbox) => Promise<Dem> } = {},
): Promise<BuiltScenario> {
  const scenario = parseScenario(json);
  const t = scenario.terrain;
  let dem: Dem;
  if (t.dem.uri.startsWith("glo30:")) {
    if (!options.demProvider) throw new Error("glo30: requires options.demProvider");
    const polygons = t.catchment.type === "Polygon"
      ? [t.catchment.coordinates as number[][][]] : t.catchment.coordinates as number[][][][];
    const bbox = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
    for (const polygon of polygons) for (const ring of polygon) for (const [lon, lat] of ring) {
      bbox.west = Math.min(bbox.west, lon); bbox.east = Math.max(bbox.east, lon);
      bbox.south = Math.min(bbox.south, lat); bbox.north = Math.max(bbox.north, lat);
    }
    dem = await options.demProvider(t.dem, bbox);
  } else {
    dem = await readDem(await load(t.dem.uri), t.dem.source, {
      window: t.dem.window, maxCells: options.maxDemCells,
    });
  }
  const terrain = demToGrid(dem, t.catchment, { cellSize: t.cellSize,
    zone: t.zone, wallHeight: t.wallHeight, maxCells: options.maxGridCells });
  const outlet = openOutlet(terrain, t.outlet, t.outletCondition);
  if (scenario.boundaries?.[outlet.edge]) {
    throw Object.assign(new RangeError(
      `boundaries.${outlet.edge} conflicts with the catchment outlet on that edge`),
      { code: "OUTLET_EDGE_CONFLICT" });
  }
  let manning: ManningMap;
  if (scenario.manning.kind === "constant") {
    manning = constantManning(terrain, scenario.manning);
  } else {
    const m = scenario.manning;
    const raster = await readDem(await load(m.raster.uri), {
      name: "land cover", attribution: m.raster.source, period: m.period,
      verified: false,
    }, { maxCells: options.maxDemCells });
    manning = classManning(terrain, { width: raster.width,
      height: raster.height, classes: raster.elevation, crs: raster.crs,
      geotransform: raster.geotransform }, m.table);
  }
  if (manning.field[outlet.index] === 0) {
    if (t.outletCondition?.kind === "normalDepth") {
      throw Object.assign(new RangeError(
        `${outlet.edge} normalDepth requires positive Manning n`),
        { code: "OUTLET_ZERO_MANNING" });
    }
    if (!t.outletCondition) {
      outlet.condition = "criticalDepth";
      outlet.conditionFallback = "zero-manning";
    }
  }
  for (const index of outlet.path)
    manning.field[index] = manning.field[outlet.index];
  const grid = terrain.grid;
  const state = createState(grid);
  state.z.set(terrain.z);
  const terminal = outlet.path.at(-1) ?? outlet.index;
  const start = outlet.edge === "left" || outlet.edge === "right"
    ? Math.floor(terminal / grid.nx) : terminal % grid.nx;
  const segment = { start, end: start + 1 };
  const boundaries: NonNullable<SolverOptions["boundaries"]> = {
    [outlet.edge]: outlet.condition === "normalDepth"
      ? { type: "normalDepth", ...segment, slope: outlet.slope }
      : { type: outlet.condition === "zeroGradient" ? "outflow" : "criticalDepth", ...segment },
  };
  const boundaryProvenance: ProvenanceEntry[] = [];
  for (const edge of Object.keys(scenario.boundaries ?? {}) as Edge[]) {
    const boundary = scenario.boundaries?.[edge];
    if (!boundary) continue;
    if (boundary.type === "inflow") {
      const { source, period, ...solverBoundary } = boundary;
      boundaries[edge] = solverBoundary;
      boundaryProvenance.push({ input: "boundary", label: edge, source, period,
        verified: false });
    } else {
      boundaries[edge] = boundary;
    }
  }
  const solverOptions: SolverOptions = { ...scenario.solver,
    manning: manning.field,
    rain: hyetographToRain(scenario.storm, terrain.rainFactors),
    boundaries,
  };
  normalizeOptions(grid, state, solverOptions);
  const provenance: ProvenanceEntry[] = [
    { input: "terrain", label: dem.source.name,
      source: dem.source.attribution, period: dem.source.period,
      verified: dem.source.verified, ...(dem.missingTiles?.length ? { missingTiles: dem.missingTiles } : {}) },
    { input: "catchment", label: t.catchmentSource, source: t.catchmentSource,
      period: t.catchmentPeriod, verified: false },
    ...manning.provenance.map((p): ProvenanceEntry => ({ input: "manning",
      label: p.key, source: p.source, period: scenario.manning.period, verified: p.verified })),
    { input: "storm", label: scenario.storm.source,
      source: scenario.storm.source, period: scenario.storm.period,
      verified: scenario.storm.verified },
    ...boundaryProvenance,
  ];
  return { scenario, grid, state, options: solverOptions, terrain, outlet,
    manning, provenance, notice: "sin verificar para sitios reales",
    outputTimes: [...scenario.output.times_s] };
}
