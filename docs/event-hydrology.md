# Event hydrology

Use `/hydrology` to calculate how rainfall becomes flow and how that flow
reaches the outlet. Build a network of subbasins, reaches and junctions
with a single outlet. Each subbasin has its own rainfall series. The
simulation covers one event and its recession.

[Guía en español](hidrologia-evento.md) · [Loadable example JSON](examples/event-hydrology.json)

## Example to enter on the page

This **synthetic case** (*caso sintético*) uses invented data without an
observation period. You can use **Load JSON** and go straight to the run,
or build the case with the values below.

1. Complete **Case and simulation control**. Enter the start and end
   with a time zone. The duration must be a whole multiple of the step.
2. Open **Design storm** from **Rainfall**. Enter the IDF durations and
   return periods separated by spaces. Enter one row of intensities per
   duration, in the order shown. Calculate the storm and select **Add
   storm to rainfall**.
3. Add an outlet called `Salida`, a reach called `Tramo` that drains
   to it, and a subbasin called `Cuenca` that drains to the reach.
   Assign the `Tormenta de diseño` rainfall to the subbasin. The English
   interface names a newly generated series `Design storm`. Rename it
   to match the example.
4. Enter **Initial and constant loss**, the **Clark** transform and
   **Constant** baseflow. Open the time-of-concentration tool, enter the
   Kirpich channel pair, and select **Kirpich** under **Method to apply**.
   Apply the time to `Cuenca · Base case`. Applying the result transfers
   the time at full precision.
5. Choose **Muskingum** for `Tramo` and select the unit for K. Add the
   `Mayores pérdidas` scenario and an override for `Cuenca`. Replace the
   loss block with **Initial and constant loss** and the scenario values.
   Include that scenario in **Comparison** and select **Run**.
6. Open **Rational check** beside the results. Enter the area, coefficient
   and intensity shown in the design results. The intensity was
   interpolated from the IDF at the Kirpich time and rounded before
   entry in the check.

<!-- example-inputs:start -->
| Example parameter | Value |
|---|---:|
| Case name | Evento de ejemplo |
| Provenance | caso sintético, sin período observado |
| Start | 2026-01-01T00:00:00Z |
| End | 2026-01-01T04:00:00Z |
| Time step (min) | 5 |
| IDF source | IDF sintética |
| IDF period | Sin período observado |
| Storm return period (years) | 25 |
| Block duration (min) | 5 |
| Storm duration (min) | 15 |
| Kirpich main-channel length (m) | 800 |
| Mean slope of that channel (m/m) | 0.04 |
| Subbasin area (km²) | 2 |
| Base case initial loss (mm) | 4 |
| Base case constant loss rate (mm/h) | 5 |
| Clark storage coefficient (min) | 18 |
| Constant baseflow discharge (m³/s) | 0.2 |
| Muskingum K (min) | 10 |
| Muskingum X (dimensionless) | 0.2 |
| Subreaches (count) | 1 |
| Scenario initial loss (mm) | 8 |
| Scenario constant loss rate (mm/h) | 9 |
| Rational runoff coefficient (dimensionless) | 0.6 |
<!-- example-inputs:end -->

<!-- example-idf:start -->
| Duration (min) | 10 years (mm/h) | 25 years (mm/h) |
|---:|---:|---:|
| 5 | 60 | 72 |
| 10 | 48 | 60 |
| 15 | 40 | 50 |
<!-- example-idf:end -->

### Example results

The design table uses the same rounding as the page. Depths are shown
in the order in which the blocks occur.

<!-- example-design:start -->
| Design result | Value |
|---|---:|
| First block depth (mm) | 2.5 |
| Central block depth (mm) | 6 |
| Final block depth (mm) | 4 |
| Kirpich time of concentration (min) | 11.56 |
| Intensity for the rational check (mm/h) | 56.21 |
| Rational peak (m³/s) | 18.74 |
<!-- example-design:end -->

The scenario increases losses and decreases the outlet peak and volume.
Select `Salida` in the network schematic to compare the hydrographs.
The legend identifies each run by name, colour and line pattern. The
axis starts at zero so you can see the baseflow step.

<!-- example-outlet:start -->
| Run | Outlet peak (m³/s) | Time to peak (min from start) | Outflow volume (m³) | Subbasin losses (mm) |
|---|---:|---:|---:|---:|
| Base case | 7.389 | 30 | 18,422 | 4.729 |
| Mayores pérdidas | 3.609 | 35 | 10,255 | 8.813 |
<!-- example-outlet:end -->

## Methods and units

| Method | What to enter and when to use it |
|---|---|
| Rainfall blocks | Block start in s from the beginning and depth in mm or intensity in mm/h. Each block has constant intensity until the next start or the end of the rain. |
| Design storm | Increasing durations in min, return periods in years and intensities in mm/h, with source and period. Interpolation in duration uses logarithms on both axes. Choose a listed return period and durations inside the table. The total must be a multiple of the block duration and cumulative depth must not decrease. |
| SCS curve number | Curve number greater than 0 and at most 100, and an initial abstraction ratio. Both are dimensionless. Losses depend on accumulated rain. |
| Initial and constant loss | Enter the initial depth in mm and the rate in mm/h. The rate applies once the initial depth has been satisfied. |
| SCS unit hydrograph | Time of concentration in min and dimensionless lag ratio. Choose a step that resolves the rise of the hydrograph. |
| Clark | Time of concentration and storage coefficient in min. The former controls translation and the latter attenuation. |
| Baseflow | Choose **No baseflow** or enter a constant flow in m³/s that is added throughout the run. |
| Lag and Muskingum routing | Enter lag in min. Muskingum requires K in min or h, X between 0 and 0.5 (dimensionless), and a positive integer number of subreaches. Check the stability range reported on the page. |
| Rational check | Area in km², intensity in mm/h for the time of concentration and chosen return period, and a dimensionless coefficient greater than 0 and at most 1. This is a peak check for small basins with uniform rain over the area. |

The tools show applicability and cited sources for each time of
concentration. Choose according to the available data and the definition
of length the method uses.

| Time-of-concentration method | Inputs and applicability |
|---|---|
| Kirpich | Main-channel length (m) and mean slope of that channel (m/m). The reference describes its use for channel flow with gullying or constructed conveyances. |
| California Culverts Practice | Longest watercourse (mi) and relief between the highest point and the outlet (ft). Developed for small mountainous watersheds. |
| Témez | Length (m) and mean slope (m/m) of the same channel or route. For main catchments, compare routes and use the pair yielding the longest time. The reference recommends a different procedure for times of 15 min or less. |
| Giandotti | Main channel (m), basin area (km²) and mean elevation above outlet (m). The source describes its origin in Italian basins larger than 170 km². |
| NRCS lag | Longest flow path from divide to outlet (m), mean basin land slope (m/m), and dimensionless curve number. The handbook recommends curve numbers of 50 to 95. |

## Balance, warnings and limits

Excess depth is rainfall minus losses. The excess volume plus baseflow
volume should equal the outflow volume plus the water left in transforms
and the change in reach storage. Outflow includes baseflow. The run
integrates the hydrograph using trapezoids between samples. Each term in
the table is rounded separately.

<!-- example-balance:start -->
| Run | Excess (m³) | Baseflow (m³) | Outflow (m³) | In transform (m³) | Reach storage change (m³) | Relative error (%) |
|---|---:|---:|---:|---:|---:|---:|
| Base case | 15,541.667 | 2,880.000 | 18,421.543 | 0.062 | 0.061 | 0.000 |
| Mayores pérdidas | 7,375.000 | 2,880.000 | 10,254.935 | 0.033 | 0.033 | 0.000 |
<!-- example-balance:end -->

| Warning | What to change |
|---|---|
| SCS unit hydrograph under-resolved | Shorten the time step according to the bound in the warning. |
| Muskingum instability | Adjust the step, K, X or the number of subreaches until the step lies within the indicated interval. Inspect the hydrograph data table if any flow goes negative. The table and CSV retain values below the chart axis. |
| Balance error above 0.5% | Check the step and routing parameters. |
| Event still receding | Extend the simulation end. This warning appears when more than 1% of the input volume remains. |

Each run supports up to 20,160 time steps and 600,000 work units. One
unit is one step per element, with each Muskingum subreach counted as an
element. If you reach a limit, shorten the simulation, use a longer step
that suits the methods, or simplify the network. You can compare up to
four runs including the base case.

## Morphometry and export

- Load GeoJSON (`.geojson` or `.json`), KML, KMZ or a ZIP shapefile
  with `.shp`, `.dbf` and `.prj`. GeoJSON, KML and KMZ use
  geographic WGS84. Shapefiles can also use WGS84 UTM. The file limit is
  32 MiB. Choose one feature when the file contains several.
- Area (km²), perimeter (m) and length (m) are calculated in local
  transverse Mercator centred on the geometry. Attributes are displayed
  as supplied. Explicitly apply an area or copy concentration inputs to
  use them in the case.
- Fetch GLO-30 elevation if the installation has a configured proxy.
  When elevation data are unavailable, morphometry reports planimetric
  measurements. If the DEM has gaps or lacks coverage, check the
  warning before using elevations. For elevations relative to the
  outlet, enter its longitude and latitude in degrees.
- Download the **hydrographs CSV** for one run. It gives time (min),
  date and time with offset, and flow per element (m³/s). The
  **summary CSV** contains all compared runs, one row per element and
  run. Both use commas as column separators and decimal points and
  carry provenance and period. The example summary includes this row
  for the base-case outlet.

<!-- example-csv:start -->
```csv
Base case,Salida,7.389,30.000,18421.543,2.000,,,,,
```
<!-- example-csv:end -->

## What remains unverified

Results for real sites and the original publications of the historic
formulas are **unverified**. The original publications were not consulted.
The sources cited on the page were
consulted. The course areas could not be compared because the files
are unavailable. The example and this guide contain no course data.
