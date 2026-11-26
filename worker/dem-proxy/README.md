# GLO-30 DEM proxy

This Worker forwards GET and HEAD requests, including Range headers, for the
allow-listed Copernicus GLO-30 tile paths to the public AWS bucket and adds CORS.

Deploy manually to your own Cloudflare account: run `npx wrangler deploy` from
this directory. Configure `ALLOWED_ORIGINS` as a comma-separated list of allowed
browser origins, or `*` to allow all origins.

When displaying or distributing the DEM, observe the attribution, modified-data
notice and liability obligations documented in the constants in
[`src/terrain/dem.ts`](../../src/terrain/dem.ts).
