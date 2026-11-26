import { createState, type Grid, type State } from "../core/grid";
import { hyetographToRain } from "../core/hyetograph";
import { normalizeOptions, type SolverOptions } from "../core/scenario";
import { demToGrid, type ClippedTerrain } from "../terrain/clip";
import { readDem } from "../terrain/dem";
import {
  classManning, constantManning, type ManningMap,
} from "../terrain/manning";
import { openOutlet, type Outlet } from "../terrain/outlet";
import { parseScenario, type ScenarioV0 } from "./schema";

/** Load bytes for an input URI. */
export type Loader = (uri: string) => Promise<ArrayBuffer>;
/** Attribution for one scenario input. */
export interface ProvenanceEntry {
  input: "terrain" | "catchment" | "manning" | "storm";
  label: string;
  source: string;
  period: string;
  verified: boolean;
}
/** Solver-ready scenario and its input provenance. */
export interface BuiltScenario {
  scenario: ScenarioV0;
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
  options: { maxDemCells?: number; maxGridCells?: number } = {},
): Promise<BuiltScenario> {
  const scenario = parseScenario(json);
  const t = scenario.terrain;
  const dem = await readDem(await load(t.dem.uri), t.dem.source, {
    window: t.dem.window, maxCells: options.maxDemCells,
  });
  const terrain = demToGrid(dem, t.catchment, { cellSize: t.cellSize,
    zone: t.zone, wallHeight: t.wallHeight, maxCells: options.maxGridCells });
  const outlet = openOutlet(terrain, t.outlet);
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
  for (const index of outlet.path)
    manning.field[index] = manning.field[outlet.index];
  const grid = terrain.grid;
  const state = createState(grid);
  state.z.set(terrain.z);
  const solverOptions: SolverOptions = { ...scenario.solver,
    manning: manning.field,
    rain: hyetographToRain(scenario.storm, terrain.rainFactors),
    boundaries: { [outlet.edge]: { type: "outflow" } },
  };
  normalizeOptions(grid, state, solverOptions);
  const provenance: ProvenanceEntry[] = [
    { input: "terrain", label: dem.source.name,
      source: dem.source.attribution, period: dem.source.period,
      verified: dem.source.verified },
    { input: "catchment", label: t.catchmentSource, source: t.catchmentSource,
      period: t.catchmentPeriod, verified: false },
    ...manning.provenance.map((p): ProvenanceEntry => ({ input: "manning",
      label: p.key, source: p.source, period: scenario.manning.period, verified: p.verified })),
    { input: "storm", label: scenario.storm.source,
      source: scenario.storm.source, period: scenario.storm.period,
      verified: scenario.storm.verified },
  ];
  return { scenario, grid, state, options: solverOptions, terrain, outlet,
    manning, provenance, notice: "sin verificar para sitios reales",
    outputTimes: [...scenario.output.times_s] };
}
