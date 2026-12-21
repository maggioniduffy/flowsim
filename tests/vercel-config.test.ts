import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readGlo30 } from "../src/terrain/glo30";

const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8")) as {
  buildCommand?: string;
  rewrites: { source: string; destination: string }[];
};

function resolve(path: string): string | undefined {
  for (const { source, destination } of config.rewrites) {
    const match = new RegExp(`^${source}$`).exec(path);
    if (match) return destination.replace(/\$(\d)/g, (_, group: string) => match[Number(group)]);
  }
}

it("sends the tile addresses the reader requests to the GLO-30 bucket", async () => {
  const base = /VITE_DEM_PROXY_URL:-([^}]+)\}/.exec(config.buildCommand ?? "")?.[1];
  const requested: string[] = [];
  await readGlo30({ west: -68.2, south: -39.1, east: -67.9, north: -38.9 }, base ?? "", {
    maxCells: 5e6,
    fetchHead: async url => { requested.push(url); return new Response(null, { status: 404 }); },
  });
  expect(requested).toHaveLength(4);
  for (const url of requested) {
    const name = url.split("/")[2];
    expect(resolve(url)).toBe(`https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`);
  }
});

it.each([
  "/", "/hydrology", "/dem", "/dem/", "/dem/readme.html", "/dem/tileList.txt",
  "/dem/Copernicus_DSM_COG_10_S39_00_W069_00_DEM/AUXFILES/file.kml",
  "/dem/Copernicus_DSM_COG_10_S39_00_W069_00_DEM/../secret.tif",
])("keeps %s on the site", path => {
  expect(resolve(path)).toBe("/index.html");
});
