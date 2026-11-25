# Phase 3 — Terrain and scenario

State: **en curso** (started 2026-11-24; phase 2 passed).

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

## Slice 1 — Float32 bed precision at real elevations

Real DEM elevations are hundreds to thousands of metres. The GPU solver packed
the absolute bed (`aux.x`) and the order-2 initial surface (`aux.w`) into
Float32; at 1,000 m one Float32 ulp is about 6e-5 m, far above the 1e-6 lake
tolerance. This slice adds lake-at-rest and CPU/GPU agreement checks on
synthetic beds raised to realistic elevations ("caso sintético"; the offsets
are test values, not site claims) and packs the GPU bed relative to a Float64
vertical datum. Phase 2 tolerances are unchanged.

Evidence: pending.
