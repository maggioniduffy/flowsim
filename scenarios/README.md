# Neuquén GLO-30 test

This example uses a test polygon, not a delineated catchment, and a synthetic
storm. Results are **sin verificar para sitios reales**. The GLO-30 tile is not
committed; the scenario workflow downloads it in CI, runs CPU and SwiftShader,
and uploads the report and summary.

Use `--sensitivity` with `--backend both` to add a diagnostic to the JSON
report and Markdown summary. At the first output at or after storm end, it
restarts three CPU runs and adds ε = 1e-7, 1e-6 or 1e-5 m to each cell
with positive depth. Before that restart their volumes equal the baseline;
if no output reaches storm end, no ensemble is produced.

For every output time the report shows the unperturbed CPU and GPU stored
water volumes and cumulative rain volume, in m³. It also shows each ensemble
member's stored volume, the signed difference from CPU (GPU or member minus
CPU) in m³, and that difference divided by cumulative rain volume. The ratio
is dimensionless and is `null` in JSON (— in the summary) when rain volume
is zero. Each member reports the volume added at restart, ε times the area
of cells with positive depth, in m³. After restart, the report compares each
member's maximum absolute depth difference (m) and relative L1 depth difference
(sum of absolute depth differences divided by sum of absolute CPU depths)
alongside the GPU comparison. It lists the five largest GPU–CPU depth
differences at the last output with cell index, x/y grid coordinates, CPU
and GPU depth, bed elevation and absolute difference (depths and bed in m).

The diagnostic also runs the same scenario with all boundary edges set to
walls, on CPU and GPU using the closed CPU time steps. For each output it
reports stored volume, cumulative rain, their residual (volume minus rain),
the residual divided by rain, and GPU minus CPU volume. The ratio is `null`
when cumulative rain is zero. With walls and initially dry conditions, any
residual indicates non-conservation inside the scheme; comparing this result
with the open run separates outflow-boundary effects.

The outflow probe restarts the CPU and GPU from the same CPU state at the
first output at or after storm end, disables rain, and compares open and
closed runs using identical CPU time steps. A relative outflow difference near
f32 noise (about 1e-6 or below) suggests no boundary defect; a much larger
difference suggests the GPU outflow boundary differs from the CPU for identical
starting states. The closed GPU residual helps identify conservation drift.

The sensitivity diagnostic makes no tolerance decision. The existing general
report checks, including GPU agreement, remain separate. Outflow is not
accounted for, so volume differences mix storage and outflow and are not a
mass balance.

For a runnable scenario built on a real delineated catchment, see
[`neuquen-basin/`](neuquen-basin/README.md). It commits only the cropped DEM
(96 KB) and the scenario JSON; the source tile is not committed.

Licence notices for adapted or modified data and distribution:

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus
> Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European
> Union and ESA; all rights reserved

> The organisations in charge of the Copernicus programme by law or by
> delegation do not incur any liability for any use of the Copernicus
> WorldDEM-30
