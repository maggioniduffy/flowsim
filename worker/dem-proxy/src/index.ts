interface Env { ALLOWED_ORIGINS?: string }
const pathPattern = /^\/(Copernicus_DSM_COG_10_([NS]\d{2}_00_[EW]\d{3}_00)_DEM)\/\1\.tif$/;
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!pathPattern.test(url.pathname) || url.search) return new Response("Invalid tile path or query", { status: 400 });
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) return new Response(null, { status: 405 });
    const headers = new Headers({ "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, ETag", Vary: "Origin" });
    const origin = request.headers.get("Origin");
    const allowed = (env.ALLOWED_ORIGINS ?? "").split(",").map((value) => value.trim());
    if (allowed.includes("*")) headers.set("Access-Control-Allow-Origin", "*");
    else if (origin && allowed.includes(origin)) headers.set("Access-Control-Allow-Origin", origin);
    if (request.method === "OPTIONS") {
      headers.set("Access-Control-Allow-Methods", "GET, HEAD");
      headers.set("Access-Control-Allow-Headers", "Range");
      return new Response(null, { status: 204, headers });
    }
    const upstreamHeaders = new Headers();
    const range = request.headers.get("Range");
    if (range) upstreamHeaders.set("Range", range);
    const upstream = await fetch(`https://copernicus-dem-30m.s3.amazonaws.com${url.pathname}`, { method: request.method, headers: upstreamHeaders, signal: request.signal });
    const resultHeaders = new Headers();
    for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Cache-Control"]) {
      const value = upstream.headers.get(name);
      if (value !== null) resultHeaders.set(name, value);
    }
    headers.forEach((value, key) => resultHeaders.set(key, value));
    return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: resultHeaders });
  },
};
