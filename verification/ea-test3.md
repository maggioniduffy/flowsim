# Environment Agency Test 3

This supplementary CPU benchmark exercises flow over a small obstruction. The
May 2010 Environment Agency and Heriot-Watt University specification expects
some of the inflow to pass over the obstruction and settle in the downstream
depression. It provides a qualitative comparison and sits outside the
synthetic verification gate.

## Run

From the repository root with dependencies installed, run the Float64 CPU
reference solver at both orders:

```sh
node verification/ea-test3.mjs > ea-test3-results.json
```

The JSON contains 451 samples per order at 2 s intervals, including water level,
depth and speed at the two specified gauges. Gauge values use bilinear
interpolation of bed elevation, water depth and unit-width discharge. Speed is
the magnitude of the interpolated discharge divided by the interpolated depth.
Water level and speed are null at or below the solver's 1 µm dry threshold.
The report records the runtime, CPU, RAM, adaptive step range and local Git
HEAD. Run from a clean checkout to associate that commit with the solver and
fixture under test.

## Data and setup

The test uses the Environment Agency's public model data archive. Inside
`Benchmarking_Model_Data.zip`, open
`Test3_dataset_2010.zip`, then `Test3 dataset 2010/` for `test3DEM.asc`,
`Test3BC.csv` and the test specification `EA2DTest3 - May2010.pdf`.
Publication and archive checked 2026-11-24. The GOV.UK publication identifies
Open Government Licence v3.0 terms except where otherwise stated. No separate
licence or third-party rights notice was identified for these Test 3 numerical
inputs. The checked-in fixture contains only derived bed elevations and the
discharge knots. [GOV.UK publication](https://www.gov.uk/flood-and-coastal-erosion-risk-management-research-reports/2d-benchmarking-evaluating-the-latest-generation-of-the-hydraulic-models-for-fcrm)
· [Model data archive](https://assets.publishing.service.gov.uk/media/6033a9bbd3bf7f72182e99ca/Benchmarking_Model_Data.zip)

Contains Environment Agency information licensed under the Open Government
Licence v3.0. [Licence](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/)

All 71 rows of the 2 m raster are identical. Its lower-left corner is
(−50, −20), so the first column centre is x = −49 m. To reproduce each stored
5 m sample, use x = 2.5 + 5i for columns i = 0…59 and take the linear
interpolation of the source row at fractional zero-based column (x + 49)/2.
Repeat these elevations over all 20 model rows.

The dry 300 m × 100 m domain uses 5 m cells, Manning n = 0.01, CFL 0.4, and
wall boundaries on three sides. The left-edge discharge is distributed across
the full 100 m width. The benchmark specification prescribes linear
interpolation of discharge. The solver interface represents each linear ramp
with 0.25 s constant intervals using the exact interval mean. This preserves
the prescribed inflow volume of 1,310 m³, while approximating the timing of
discharge and its associated momentum flux within each interval. The solver
uses its standard prescribed-flux inlet and advances to 900 s.

## Observed comparison

| CPU order | First sampled wet at (250, 50) | Final depth at (250, 50) | Final volume beyond x = 200 m |
| --- | ---: | ---: | ---: |
| 1 | 144 s | 0.05431 m | 102.39 m³ |
| 2 | 126 s | 0.06921 m | 139.90 m³ |

Both orders transported water beyond the crest and retained water in the
downstream depression through 900 s, consistent with the specification's
expected behavior. The benchmark has no quantitative acceptance threshold.
