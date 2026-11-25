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

Evidence: synthetic cases (sin verificar para sitios reales); GPU measurements
use Chromium SwiftShader, not hardware. Values below are maxima after 100 steps,
shown as discharge (m²/s), depth error (m), and bed readback error (m):

| Case | Order | RED | GREEN |
| --- | --- | --- | --- |
| +1,000 m lake | 1 | 9.9774e-6, 2.6024e-5, 2.6342e-5 | 2.8436e-7, 2.5729e-8, 0 |
| +1,000 m lake | 2 | 5.6402e-7, 2.5729e-8, 2.6342e-5 | 3.1386e-7, 2.5729e-8, 0 |
| +3,500 m lake | 1 | 5.9626e-5, 1.2235e-4, 1.1904e-4 | 2.8436e-7, 2.5729e-8, 0 |
| +3,500 m lake | 2 | 5.6135e-7, 2.5729e-8, 1.1904e-4 | 3.1386e-7, 2.5729e-8, 0 |
| 200 m relief valley | 1 | 0, 3.8925e-8, 4.7333e-5 | 0, 3.8925e-8, 0 |
| 200 m relief valley | 2 | 6.1035e-6, 3.8925e-8, 4.7333e-5 | 0, 3.8925e-8, 0 |

For the shifted moving-water CPU/GPU comparison, RED maximum errors in
(h, hu, hv) were (2.1061e-5, 2.0904e-5, 1.8086e-5) for order 1 and
(1.5403e-6, 1.1233e-6, 7.4680e-7) for order 2; depth relative L1 errors
were 5.5416e-6 and 2.4818e-7. GREEN maxima were (2.4984e-7, 1.4762e-7,
1.1892e-7) and (3.4482e-7, 2.1173e-7, 2.2564e-7), with depth relative L1
errors 7.2067e-8 and 9.9248e-8, respectively. These satisfy the existing
comparison tolerances before and after the change. The CPU datum test passed
before the change with maximum (h, hu, hv) differences of (6.7057e-14,
5.1292e-14, 0) and (2.3426e-13, 3.8947e-13, 0) for orders 1 and 2.

Gate re-run after the datum change: full protocol, both orders, CPU and GPU
(SwiftShader), [run 45534222569](https://github.com/maggioniduffy/flowsim/actions/runs/45534222569),
commit `5b8cdf9`. All 20 acceptance results pass. Only four GPU metrics moved
from the phase 2 report: lake surface error, both orders, 2.98e-8 → 2.57e-8 m
(readback now returns the exact input bed); Thacker order 2 depth L1
0.0011146 → 0.0011127 and velocity L1 0.0021699 → 0.0021687 (its minimum
cell bed is not zero, so the datum is nonzero). `public/verification-report.json`
is not replaced.
