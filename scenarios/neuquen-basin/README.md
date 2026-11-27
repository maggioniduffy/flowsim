# Subcuenca delineada, pre-cordillera de Neuquén

Escenario ejecutable armado con datos reales para probar el cargador
(JSON + ráster) de punta a punta. **Los resultados no están verificados para
sitios reales.**

- **DEM:** Copernicus DEM GLO-30, tile `S39_00_W069_00`, recortado a la cuenca
  (`dem.tif`, 221 × 110 px, EPSG:4326, 1 arcsec ≈ 30 m).
- **Cuenca:** delineada con GRASS 7.8 `r.watershed` (SFD, umbral 500 celdas)
  sobre el DEM reproyectado a EPSG:32719. 5.375 celdas activas (4,84 km²),
  polígono de 143 vértices, salida en
  `(-68.49811, -38.89835)`.
- **Manning:** constante `n = 0.035`, valor de literatura sin calibrar.
- **Tormenta:** sintética, 42,5 mm en 1 h (20 → 70 → 40 mm/h). No es un evento
  observado.

## Advertencias

- Copernicus GLO-30 es un **DSM** (superficie), no un modelo bare-earth: en
  zonas con vegetación o construcciones el terreno está elevado.
- La cuenca es una delineación automática del DEM, **no una cuenca aforada**
  ni un polígono oficial.
- Manning y tormenta no están calibrados ni verificados.
- El aviso "sin verificar para sitios reales" se muestra siempre en la app.

## Cómo se generó

```bash
# 1) Tile GLO-30 (36 MB, EPSG:4326)
curl -O https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S39_00_W069_00_DEM/Copernicus_DSM_COG_10_S39_00_W069_00_DEM.tif

# 2) Reproyectar la ventana de trabajo a UTM 19S para hidrología en metros
gdalwarp -t_srs EPSG:32719 -tr 30 30 -r bilinear -of GTiff win.tif win_utm.tif

# 3) Delimitar con GRASS (SFD)
r.watershed -s elevation=dem threshold=500 accumulation=acc drainage=dir
r.water.outlet input=dir coordinates=543521.88,5694383.31 output=basin

# 4) Polígono a EPSG:4326 y recorte del DEM original con margen
r.to.vect input=basin output=basin type=area -s
v.out.ogr input=basin output=basin_utm.geojson format=GeoJSON
ogr2ogr -f GeoJSON -t_srs EPSG:4326 basin_4326.geojson basin_utm.geojson -simplify 0.00005
gdal_translate -projwin -68.552096 -38.873911 -68.490611 -38.904494 -of GTiff \
  Copernicus_DSM_COG_10_S39_00_W069_00_DEM.tif dem.tif
```

## Correr

En la app: **Cargar escenario** y seleccionar `scenario.json` + `dem.tif`
juntos.

Sin navegador:

```bash
npm run scenario -- --scenario scenarios/neuquen-basin/scenario.json \
  --backend cpu --out /tmp/neuquen-basin.json --summary /tmp/neuquen-basin.md
```

Referencia de la corrida CPU (orden 2, CFL 0,45): grilla 146 × 72, 5.375 celdas
activas; a 3600 s, 170.463 m³ en el dominio, 2,43 m de calado máximo y 2.164
celdas mojadas. `volumeWithinInput: true`, todo finito y no negativo.

## Licencia de los datos

> produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus
> Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European
> Union and ESA; all rights reserved

> The organisations in charge of the Copernicus programme by law or by
> delegation do not incur any liability for any use of the Copernicus
> WorldDEM-30
