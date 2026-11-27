import { describe, expect, it, vi } from "vitest";
import { glo30Tiles, readGlo30, type Glo30Options } from "../src/terrain/glo30";

describe("GLO-30", () => {
  it("selects lower-left tiles without empty integer-edge cells", () => {
    expect(glo30Tiles({ west: 1.1, south: 2.1, east: 1.9, north: 2.9 })).toEqual(["N02_00_E001_00"]);
    expect(glo30Tiles({ west: -0.5, south: -0.5, east: 0.5, north: 0.5 })).toEqual(["S01_00_W001_00", "S01_00_E000_00", "N00_00_W001_00", "N00_00_E000_00"]);
    expect(glo30Tiles({ west: -1, south: -1, east: 0, north: 0 })).toEqual(["S01_00_W001_00"]);
  });
  it("mosaics windows and flags missing ocean tiles", async () => {
    const fetchHead = vi.fn(async (url: string) => new Response(null, { status: url.includes("E001") ? 404 : 200 }));
    const open = vi.fn(async () => ({ getImage: async () => image }));
    const image = { getSamplesPerPixel: () => 1, getWidth: () => 4, getHeight: () => 4,
      getFileDirectory: () => ({ getValue: (key: string) => key === "ModelPixelScale" ? [0.25, 0.25, 0] : key === "ModelTiepoint" ? [0, 0, 0, 0, 1, 0] : undefined }),
      getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 2 }), getGDALNoData: () => null,
      readRasters: async ({ window }: { window: number[] }) => new Float32Array((window[2]-window[0])*(window[3]-window[1])).fill(7) };
    const dem = await readGlo30({ west: 0.5, south: 0.25, east: 1.5, north: 0.75 }, "https://proxy", { open: open as unknown as Glo30Options["open"], fetchHead });
    expect(dem.missingTiles).toEqual(["N00_00_E001_00"]);
    expect(Array.from(dem.elevation)).toContain(7);
    expect(Array.from(dem.elevation)).toContain(0);
    for (let row = 1; row < dem.height - 1; row++)
      expect(Array.from(dem.elevation.slice(row * dem.width + 1, (row + 1) * dem.width - 1))).not.toContain(NaN);
    expect(open).toHaveBeenCalledOnce();
  });
  it("honours abort", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(readGlo30({ west: 0, south: 0, east: 1, north: 1 }, "https://proxy", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });
});

it("reports a proxy rejection instead of treating it as ocean", async () => {
  await expect(readGlo30({ west: 0, south: 0, east: 0.001, north: 0.001 }, "https://proxy",
    { fetchHead: async () => new Response("Invalid tile path", { status: 400 }) })).rejects.toThrow("GLO-30 tile N00_00_E000_00: HTTP 400");
});
