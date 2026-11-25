import { writeArrayBuffer } from "geotiff";
import { buildScenario, type BuiltScenario, type Loader } from "../scenario/build";
import { parseScenario } from "../scenario/schema";

/** Synthetic terrain at real coordinates; elevations are not observations. */
export function demoDem(): ArrayBuffer {
  const size = 60;
  const elevation = new Float32Array(size * size);
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      elevation[row * size + col] = 100 + Math.abs(col - 29.5) * 1.5 + (size - row) * 1.5;
    }
  }
  return writeArrayBuffer(elevation, {
    width: size, height: size, GeographicTypeGeoKey: 4326,
    ModelPixelScale: [0.0003, 0.0003, 0],
    ModelTiepoint: [0, 0, 0, -68.14, -38.90, 0], GTRasterTypeGeoKey: 1,
  });
}

/** All inputs describe a synthetic case, not measured site conditions. */
export const DEMO_SCENARIO = parseScenario({
  version: 0, name: "Demo sintética / Synthetic demo",
  terrain: {
    dem: { uri: "demo-dem.tif", source: {
      name: "Terreno sintético (caso sintético)", attribution: "flowsim",
      period: "caso sintético", verified: false,
    } },
    catchment: { type: "Polygon", coordinates: [[
      [-68.1385, -38.9165], [-68.1235, -38.9165],
      [-68.1235, -38.9015], [-68.1385, -38.9015],
      [-68.1385, -38.9165],
    ]] },
    catchmentSource: "Polígono sintético (caso sintético)", cellSize: 30,
  },
  manning: { kind: "constant", n: 0.035, source: "sin verificar" },
  storm: { version: 0, source: "caso sintético", period: "caso sintético",
    verified: false, durationS: 600, series: [{ t_s: 0, intensity_mm_h: 30 }] },
  solver: { order: 2 },
  output: { times_s: Array.from({ length: 31 }, (_, i) => i * 60) },
});

export const demoLoader: Loader = async (uri) => {
  if (uri !== "demo-dem.tif") throw new Error(`unknown demo URI: ${uri}`);
  return demoDem();
};

export async function buildDemo(): Promise<BuiltScenario> {
  const built = await buildScenario(DEMO_SCENARIO, demoLoader);
  // The general builder has no period field for catchment or Manning inputs.
  built.provenance = built.provenance.map((entry) => ({
    ...entry, period: entry.period || "caso sintético", verified: false,
  }));
  built.manning.provenance = built.manning.provenance.map((entry) => ({
    ...entry, verified: false,
  }));
  return built;
}
