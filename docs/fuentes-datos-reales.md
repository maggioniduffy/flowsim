# Dónde conseguir JSON + rásters reales para probar flowsim

Notas sobre el formato que exige el cargador y las fuentes públicas de datos
reales (DEM, cobertura del suelo, cuencas, lluvia) para armar escenarios.

---

## Primero: qué pide exactamente el cargador

Lo que acepta el botón **“Cargar escenario (JSON + rásters)”** está en
`src/terrain/dem.ts`, `src/terrain/clip.ts`, `src/terrain/manning.ts` y
`src/scenario/schema.ts`:

| Requisito | Detalle |
|---|---|
| Formato ráster | **GeoTIFF / COG** (`.tif`, `.tiff`). No `.asc`, `.gpkg`, `.hgt` directo |
| Bandas | **1 sola banda** |
| CRS | **EPSG:4326 obligatorio** (geográfico, grados). Un DEM en UTM/POSGAR falla con `DEM must use EPSG:4326` |
| Georreferencia | `ModelPixelScale`+`ModelTiepoint` o `ModelTransformation`; **sin rotación** y norte arriba |
| Tamaño | máx. 3600×3600 celdas de DEM y **4.000.000 celdas de grilla** (podés recortar con `terrain.dem.window`) |
| Polígono | `coordinates` lon/lat estilo GeoJSON, anillo cerrado, ≥4 puntos |
| Manning por clases | Ráster también **EPSG:4326**, y la tabla debe cubrir **todas** las clases presentes en la cuenca (si falta una o hay nodata adentro, aborta) |
| Archivos | Se emparejan por **nombre base**: el `uri` del JSON puede ser una URL larga, solo importa el último segmento |
| `verified` | Booleano; poné `true` solo si la atribución/período están chequeados, si no la app lo muestra “sin verificar” |

Los JSON de escenario no existen “en internet”: hay que escribirlos. Lo que sí
se consiguen son los rásters reales y el polígono. El ejemplo que ya funciona es
`scenarios/neuquen-glo30-test.json`.

---

## 1. DEM real (el insumo principal)

| Fuente | Resolución | CRS nativo | Acceso | Nota |
|---|---|---|---|---|
| **Copernicus DEM GLO-30** | 30 m | **EPSG:4326** ✅ | S3 público, sin clave | Es lo que ya usa el repo; es un **DSM** (incluye vegetación/techos) |
| **Copernicus DEM GLO-90** | 90 m | EPSG:4326 ✅ | S3 público | Ideal para cuencas grandes |
| **SRTM 1″ (SRTMGL1)** | 30 m | EPSG:4326 ✅ | Earthdata / OpenTopography | Vacíos en zonas montañosas; más “bare-earth” que GLO-30 |
| **NASADEM** | 30 m | EPSG:4326 ✅ | Earthdata | Mejor que SRTM en vacíos |
| **ALOS AW3D30** | 30 m | EPSG:4326 ✅ | JAXA (registro) | DSM |
| **OpenTopography API** | variable | EPSG:4326 ✅ | API key gratuita | Descarga recortada por bbox, ya en GeoTIFF |
| **USGS 3DEP / LiDAR** | 1–10 m | EPSG:4269/UTM ❌ | USGS | Solo EE.UU.; hay que reproyectar |
| **EU-DEM v1.1** | 25 m | EPSG:3035 ❌ | Copernicus Land | Europa; reproyectar |
| **IGN Argentina MDE-Ar** | 30 m | POSGAR 2007 / GK ❌ | IGN | Argentina; reproyectar |
| **IGN España MDT** | 5/25 m | EPSG:25830 ❌ | CNIG | España; reproyectar |

**Lo más rápido para probar hoy** (misma tile que ya usa el repo, sin login):

```bash
curl -O https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S39_00_W069_00_DEM/Copernicus_DSM_COG_10_S39_00_W069_00_DEM.tif
```

El nombre codifica la esquina: `S39_00_W069_00` = 1°×1° que cubre 39–38°S,
69–68°O. Cambiás `S39/W069` por la tile de tu sitio. Para GLO-90 el bucket es
`copernicus-dem-90m.s3.amazonaws.com`.

**Cuidado hidráulico:** GLO-30 es DSM, no bare-earth. Para modelar una crecida
real en zona con bosque/ciudad conviene SRTM/NASADEM o LiDAR nacional. La app no
corrige esto; el aviso “sin verificar para sitios reales” aplica.

---

## 2. Ráster de clases para Manning (`manning.kind = "classes"`)

| Fuente | Resolución | CRS | Uso |
|---|---|---|---|
| **ESA WorldCover 2021 v200** | 10 m | **EPSG:4326** ✅ | La mejor opción: tiles de 3°×3°, `Uint8`, clases 10/20/30/40/50/60/70/80/90/95/100 |
| **Copernicus Global Land LC100** | 100 m | EPSG:4326 ✅ | Tiles de 20°×20° |
| **Cobertura del Suelo Argentina (IGN)** | 1:250k | POSGAR ❌ | Reproyectar |
| **NLCD (EE.UU.)** | 30 m | EPSG:5070 ❌ | Reproyectar |
| **CORINE (Europa)** | 100 m | EPSG:3035 ❌ | Reproyectar |

WorldCover desde S3 público:

```bash
curl -O https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_S39W069_Map.tif
```

Tabla de Manning típica (valores de literatura, no “verificados”):

```json
"table": {
  "10": { "n": 0.12, "source": "bosque denso (Chow 1959)" },
  "20": { "n": 0.07, "source": "matorral" },
  "30": { "n": 0.035, "source": "pastizal" },
  "40": { "n": 0.035, "source": "cultivo" },
  "50": { "n": 0.015, "source": "urbano" },
  "60": { "n": 0.03, "source": "suelo desnudo" },
  "80": { "n": 0.03, "source": "agua permanente" },
  "90": { "n": 0.05, "source": "humedal" }
}
```

Truco: recortá el ráster de clases al bbox de la cuenca con GDAL y verificá que
no quede **nodata adentro**, porque `classManning` cuenta esas celdas como “sin
clase” y falla.

### Catálogo UNC para tres tramos de Córdoba

El [catálogo de Manning](../src/terrain/manning-catalog.ts) reúne los controles
del Río Suquía en el Centro Cívico, el Río Cosquín y el Río San Antonio.
Conserva el coeficiente, la incertidumbre reportada, la configuración y
la tabla de cada control, junto con la comparación de la Tabla 9 cuando
corresponde. Los datos provienen de Grosso Ribero, Olivieri, Viotti (2026),
informe UNC, no publicado. Los valores quedan **sin verificar fuera de los
tramos del informe**.

La Tabla 9 no indica a qué configuración corresponde; se asocia a la
configuración cuyos valores de BaRatinAGE coinciden (Tablas 3, 5 y 6).
Esa asociación es una inferencia, **sin verificar**.

Son controles de curvas de gasto 1D con valores promediados por sección.
Sirven como rango inicial para asignar rugosidad a las celdas 2D de cauce y
margen, cuya calibración requiere observaciones propias. Con
`uncManningClassTable`, cada código del ráster se vincula explícitamente a
una clave del catálogo, como `t2-c1` para el control 1 de la Tabla 2.
En la salida de `classManning`, `verified` indica la presencia de una fuente.

Para el control 1 del Río San Antonio, el valor de BaRatinAGE es `0.05` en
la Tabla 6 y `0.005` en la Tabla 9. La discrepancia sigue sin resolverse.
El catálogo conserva ambos valores y la función de asignación usa el de
la Tabla 6.

---

## 3. Polígono de cuenca real

- **HydroBASINS** (HydroSHEDS): niveles 8–10, cuencas delimitadas reales →
  shapefile. Convertís a GeoJSON con `ogr2ogr` y pegás `coordinates`.
- **Delineación propia**: QGIS (`r.watershed`, SAGA), WhiteboxTools o `pysheds`
  sobre el DEM. Es lo correcto si querés que la cuenca cierre en el punto de
  salida.
- **A mano / rápido**: geojson.io o QGIS dibujando un polígono, para una prueba
  de humo.

Formato exacto que espera el schema (anillo cerrado, lon/lat):

```json
"catchment": {
  "type": "Polygon",
  "coordinates": [[[-68.140,-38.920],[-68.120,-38.920],[-68.120,-38.900],[-68.140,-38.900],[-68.140,-38.920]]]
}
```

Opcional: `terrain.outlet: {lon, lat}` define dónde se abre la salida; si no, se
elige por el borde más cercano al punto más bajo.

---

## 4. Lluvia / hidrograma real

El formato es simple (`storm.series` con `t_s` e `intensity_mm_h`), así que
cualquier serie sirve:

- **SMN Argentina** – descarga de datos observados: <https://www.smn.gob.ar/descarga-de-datos>
- **AIC** (cuencas Neuquén/Comahue): <https://www.aic.gob.ar/>
- **NOAA GHCN-Daily** (estaciones globales, lluvia diaria/horaria)
- **NASA GPM IMERG** (0,1°, 30 min) – para eventos convectivos
- **ERA5-Land** vía Copernicus CDS (lluvia horaria, grillada)
- Curvas IDF locales de reglamentos provinciales, si querés una tormenta de diseño

Recordá que la lluvia se aplica **solo dentro del polígono activo**
(`rainFactors`), así que la cuenca define dónde llueve.

---

## 5. Datos reales ya publicados para validar (no solo “probar”)

- **Environment Agency Test 3** — ya está integrado en el repo
  (`verification/ea-test3.md`). El ZIP público trae `test3DEM.asc` +
  `Test3BC.csv`: DEM real y caudalímetro real, ideal para convertir `.asc → .tif`
  y armar un escenario.
- **Suite de benchmarking 2D de la Environment Agency** (Tests 1–8): DEMs y
  condiciones de borde reales.
- **Proyectos de ejemplo de HEC-RAS** (Muncie, Bald Eagle): terreno + hidrogramas
  reales, útiles como referencia cualitativa.
- **Proyectos SWMM/TUFLOW** con terrenos LiDAR y lluvia observada.

Ninguno viene en formato flowsim: hay que convertirlos, pero son los únicos que
te dan una comparación con resultados publicados.

---

## 6. Receta GDAL (conversión + reproyección + recorte)

```bash
# 1) Ver qué trae el archivo (CRS, bandas, nodata)
gdalinfo dem.tif | head -40

# 2) Reproyectar a EPSG:4326 si hace falta (UTM, POSGAR, 3035, 5070...)
gdalwarp -t_srs EPSG:4326 -r bilinear -dstnodata -9999 -of COG in.tif dem_4326.tif

# 3) Recortar a la cuenca (por bbox o por polígono)
gdal_translate -projwin -68.15 -38.89 -68.11 -38.93 -of COG dem_4326.tif dem_clip.tif
# o, mejor, con el polígono exacto:
gdalwarp -cutline cuenca.geojson -crop_to_cutline -of COG dem_4326.tif dem_clip.tif

# 4) Unir varias tiles
gdalbuildvrt mosaico.vrt tile1.tif tile2.tif && gdal_translate -of COG mosaico.vrt dem.tif

# 5) Shapefile de cuenca → GeoJSON
ogr2ogr -f GeoJSON cuenca.geojson hydrobasins.shp
```

Verificación rápida de que va a cargar:

```bash
gdalinfo dem_clip.tif | grep -E "EPSG|Band|Origin|Pixel Size|NoData"
# Esperado: 1 banda, AUTHORITY["EPSG","4326"], Pixel Size positivo/negativo norte-arriba
```

---

## 7. Escenario mínimo para un sitio real

> Ejemplo ya armado y ejecutable en el repo: `scenarios/neuquen-basin/`
> (DEM GLO-30 recortado + cuenca delineada con GRASS + Manning constante +
> tormenta sintética). Ver su `README.md` para la procedencia y las
> advertencias.

```json
{
  "version": 0,
  "name": "Mi cuenca real",
  "terrain": {
    "dem": {
      "uri": "dem_clip.tif",
      "source": {
        "name": "Copernicus DEM GLO-30",
        "attribution": "© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved",
        "period": "TanDEM-X acquisition 2011-2015",
        "url": "https://dataspace.copernicus.eu/",
        "verticalDatum": "EGM2008 (EPSG:3855)",
        "verified": true
      }
    },
    "catchment": { "type": "Polygon", "coordinates": [[[-68.14,-38.92],[-68.12,-38.92],[-68.12,-38.90],[-68.14,-38.90],[-68.14,-38.92]]] },
    "catchmentSource": "HydroBASINS nivel 9",
    "cellSize": 30,
    "wallHeight": 100,
    "outlet": { "lon": -68.13, "lat": -38.905 }
  },
  "manning": { "kind": "constant", "n": 0.035, "source": "estimado, sin verificar" },
  "storm": {
    "version": 0,
    "source": "SMN estación ...",
    "period": "evento 2024-06-15",
    "durationS": 3600,
    "series": [
      { "t_s": 0, "intensity_mm_h": 20 },
      { "t_s": 900, "intensity_mm_h": 60 },
      { "t_s": 1800, "intensity_mm_h": 25 }
    ],
    "verified": false
  },
  "solver": { "order": 2, "cfl": 0.45 },
  "output": { "times_s": [0, 600, 1200, 1800, 3600] }
}
```

Probarlo sin navegador (CPU, con reporte y resumen):

```bash
npm run scenario -- --scenario scenarios/mi-sitio.json \
  --backend cpu --out out/mi-sitio.json --summary out/mi-sitio.md
```

Y en la app: seleccioná **el JSON + los .tif juntos** en el file picker (tiene
`multiple`), con nombres que coincidan con los `uri`.

---

## Errores típicos y su causa

| Error | Causa |
|---|---|
| `DEM must use EPSG:4326` | DEM en UTM/POSGAR → `gdalwarp -t_srs EPSG:4326` |
| `DEM must have exactly one sample per pixel` | GeoTIFF multibanda (RGB, paleta) |
| `Missing georeferencing` | TIFF sin geotags (exportaste imagen, no ráster) |
| `Rotated or sheared ModelTransformation` | Ráster rotado; reproyectar/regenerar |
| `N active cells have nodata or lie outside the DEM` | Polígono más grande que el recorte, o huecos del DEM |
| `N active cells have no Manning class` | Clase sin entrada en `table`, o nodata del land cover dentro de la cuenca |
| `Grid exceeds maxCells` | `cellSize` muy chico para el área → subir `cellSize` o recortar |
| `missing file: X.tif` | El `uri` no coincide con el nombre base del archivo subido |
