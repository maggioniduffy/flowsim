# Neuquén GLO-30 test

This example uses a test polygon, not a delineated catchment, and a synthetic
storm. Results are **sin verificar para sitios reales**. The GLO-30 tile is not
committed; the scenario workflow downloads it in CI, runs CPU and SwiftShader,
and uploads the report and summary.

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
