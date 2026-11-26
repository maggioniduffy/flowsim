import { afterEach, expect, it, vi } from "vitest";
import worker from "../worker/dem-proxy/src/index";
const path = "/Copernicus_DSM_COG_10_N00_00_E001_00_DEM/Copernicus_DSM_COG_10_N00_00_E001_00_DEM.tif";
const env = { ALLOWED_ORIGINS: "https://example.com" };
afterEach(() => vi.unstubAllGlobals());
it("restricts the target and forwards range with CORS", async () => {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => { expect(url).toContain("copernicus-dem-30m.s3.amazonaws.com"); expect(init.method).toBe("GET"); return new Response("tile", { status: 206 }); }); vi.stubGlobal("fetch", fetcher);
  const res = await worker.fetch(new Request(`https://proxy${path}`, { headers: { Origin: "https://example.com", Range: "bytes=0-9" } }), env);
  expect(res.status).toBe(206); expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://example.com");
  expect(res.headers.get("Access-Control-Expose-Headers")).toContain("Content-Range");
  expect(fetcher.mock.calls[0][0]).toBe(`https://copernicus-dem-30m.s3.amazonaws.com${path}`);
  expect(new Headers(fetcher.mock.calls[0][1].headers).get("Range")).toBe("bytes=0-9");
  expect((await worker.fetch(new Request("https://proxy/https://evil.test/x"), env)).status).toBe(404);
  expect(fetcher).toHaveBeenCalledOnce();
});
it("handles preflight and rejects POST", async () => {
  expect((await worker.fetch(new Request(`https://proxy${path}`, { method: "OPTIONS", headers: { Origin: "https://example.com" } }), env)).status).toBe(204);
  expect((await worker.fetch(new Request(`https://proxy${path}`, { method: "POST" }), env)).status).toBe(405);
});
