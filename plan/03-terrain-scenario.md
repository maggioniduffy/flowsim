# Phase 3 — Terrain and scenario

State: **pendiente** — blocked until phase 2 passes.

## Tasks

1. **DEM input**: GeoTIFF reader in the browser (library choice and its
   licence checked at the start of the phase). Copernicus DEM GLO-30 tiles
   as the default global source; licence and attribution text: **sin
   verificar** until checked against the Copernicus licence page.
2. **Catchment clip**: user polygon (GeoJSON) or outlet point + derived
   catchment; reprojection to a metric CRS (UTM zone of the area) and
   resampling to the solver grid. Cells outside the catchment are walls or
   inactive.
3. **Manning map**: constant, or raster/land-cover lookup table. Every
   default `n` value carries its literature source; otherwise "sin
   verificar".
4. **Design storm input**: hyetograph JSON (`[{t_s, intensity_mm_h}]`,
   plus metadata: source, return period, duration). clima-ideas IDF curves
   and TR-55 distributions are later inputs, not this phase.
5. **Scenario JSON** v0 (draft, finalized in phase 5): grid, DEM source,
   Manning, storm, BCs, output times.

## Exit criteria

- A scenario built from a GLO-30 tile runs end to end on CPU and GPU.
- Every input displayed with source and period; site results carry the
  "sin verificar para sitios reales" notice.
