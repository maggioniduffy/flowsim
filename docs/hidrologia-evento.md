# Hidrología de eventos

Usá `/hydrology` para calcular cómo una lluvia se transforma en caudal y
cómo ese caudal llega a la salida. Armá una red de subcuencas, tramos y
confluencias con una única salida. Cada subcuenca tiene su propia lluvia.
El cálculo cubre un evento y su recesión.

[English guide](event-hydrology.md) · [Caso JSON para cargar](examples/event-hydrology.json)

## Ejemplo para ingresar en la página

Este **caso sintético** usa datos inventados y carece de un período de
observación. Podés cargar el JSON con **Cargar JSON** y pasar a la corrida,
o armar el caso con los valores de abajo.

1. Completá **Caso y control de simulación**. Ingresá inicio y fin con
   zona horaria. La duración debe ser un múltiplo entero del paso.
2. Abrí **Tormenta de diseño** desde **Lluvia**. En los campos de IDF,
   escribí las duraciones y los períodos separados por espacios. Escribí
   una fila de intensidades por duración, en el mismo orden que la tabla.
   Calculá la tormenta y elegí **Agregar tormenta a las lluvias**.
3. Agregá una salida llamada `Salida`, un tramo `Tramo` que descargue
   en ella y una subcuenca `Cuenca` que descargue en el tramo. Asigná a
   la subcuenca la lluvia `Tormenta de diseño`.
4. Cargá las **pérdidas inicial y constante**, la transformación **Clark**
   y el flujo base **Constante**. Abrí la herramienta de tiempo de
   concentración, ingresá el par de Kirpich y elegí **Kirpich** en
   **Método para aplicar**. Aplicá el tiempo a `Cuenca · Caso base`.
   Al aplicarlo, el formulario recibe el valor con toda su precisión.
5. En `Tramo`, elegí **Muskingum** y seleccioná la unidad de K. Creá el
   escenario `Mayores pérdidas` y agregá una modificación para `Cuenca`.
   Reemplazá el bloque de pérdidas con **Pérdida inicial y constante** y
   los valores del escenario. Incluí ese escenario en **Comparación** y
   pulsá **Ejecutar**.
6. Abrí **Chequeo racional** al lado de los resultados. Ingresá el área,
   el coeficiente y la intensidad de la tabla de resultados de diseño.
   La intensidad se obtuvo de la IDF a la duración calculada por Kirpich
   y se redondeó para ingresarla en el chequeo.

<!-- example-inputs:start -->
| Parámetro del ejemplo | Valor |
|---|---:|
| Nombre del caso | Evento de ejemplo |
| Procedencia | caso sintético, sin período observado |
| Inicio | 2026-01-01T00:00:00Z |
| Fin | 2026-01-01T04:00:00Z |
| Paso de tiempo (min) | 5 |
| Fuente de la IDF | IDF sintética |
| Período de la IDF | Sin período observado |
| Período de retorno de la tormenta (años) | 25 |
| Duración del bloque (min) | 5 |
| Duración de la tormenta (min) | 15 |
| Longitud del cauce principal de Kirpich (m) | 800 |
| Pendiente de ese cauce (m/m) | 0,04 |
| Área de la subcuenca (km²) | 2 |
| Pérdida inicial del caso base (mm) | 4 |
| Tasa constante del caso base (mm/h) | 5 |
| Coeficiente de almacenamiento de Clark (min) | 18 |
| Caudal base constante (m³/s) | 0,2 |
| K de Muskingum (min) | 10 |
| X de Muskingum (adimensional) | 0,2 |
| Número de subtramos (cantidad) | 1 |
| Pérdida inicial del escenario (mm) | 8 |
| Tasa constante del escenario (mm/h) | 9 |
| Coeficiente de escorrentía del chequeo racional (adimensional) | 0,6 |
<!-- example-inputs:end -->

<!-- example-idf:start -->
| Duración (min) | 10 años (mm/h) | 25 años (mm/h) |
|---:|---:|---:|
| 5 | 60 | 72 |
| 10 | 48 | 60 |
| 15 | 40 | 50 |
<!-- example-idf:end -->

### Resultados del ejemplo

La tabla de diseño redondea los resultados como la página. Las láminas
figuran en el orden en que ocurren los bloques.

<!-- example-design:start -->
| Resultado de diseño | Valor |
|---|---:|
| Lámina del bloque inicial (mm) | 2,5 |
| Lámina del bloque central (mm) | 6 |
| Lámina del bloque final (mm) | 4 |
| Tiempo de concentración de Kirpich (min) | 11,56 |
| Intensidad para el chequeo racional (mm/h) | 56,21 |
| Pico racional (m³/s) | 18,74 |
<!-- example-design:end -->

El escenario aumenta las pérdidas y reduce el pico y el volumen en la
salida. Elegí `Salida` en el esquema para comparar los hidrogramas.
La leyenda identifica las corridas por nombre, color y trazo. El eje
parte de cero para que se vea el escalón del caudal base.

<!-- example-outlet:start -->
| Corrida | Pico en la salida (m³/s) | Tiempo al pico (min desde el inicio) | Volumen de salida (m³) | Pérdidas en la cuenca (mm) |
|---|---:|---:|---:|---:|
| Caso base | 7,389 | 30 | 18.422 | 4,729 |
| Mayores pérdidas | 3,609 | 35 | 10.255 | 8,813 |
<!-- example-outlet:end -->

## Métodos y unidades

| Método | Qué ingresás y cuándo usarlo |
|---|---|
| Lluvia por bloques | Inicio de cada bloque en s desde el inicio y lámina en mm o intensidad en mm/h. Cada bloque tiene intensidad constante hasta el siguiente inicio o hasta el fin de la lluvia. |
| Tormenta de diseño | Duraciones crecientes en min, períodos de retorno en años e intensidades en mm/h, con fuente y período. La interpolación en duración es logarítmica en ambos ejes. Elegí un período de la tabla y duraciones dentro de ella. El total debe ser múltiplo del bloque y la lámina acumulada no puede disminuir. |
| Número de curva SCS | Número de curva entre 0 y 100, con 0 excluido, y relación de abstracción inicial. Ambos son adimensionales. Las pérdidas dependen de la lluvia acumulada. |
| Pérdida inicial y constante | Lámina inicial en mm y tasa en mm/h. La tasa se aplica a partir de que la pérdida inicial se satisface. |
| Hidrograma unitario SCS | Tiempo de concentración en min y relación de retardo adimensional. Elegí un paso que pueda resolver el ascenso del hidrograma. |
| Clark | Tiempo de concentración y coeficiente de almacenamiento en min. El primero controla el traslado y el segundo la atenuación. |
| Flujo base | Elegí **Sin flujo base** o ingresá un caudal constante en m³/s, que se suma durante toda la corrida. |
| Tránsito por retardo o Muskingum | Para retardo, ingresá el desplazamiento en min. Muskingum pide K en min o h, X entre 0 y 0,5 (adimensional) y una cantidad entera positiva de subtramos. Revisá el intervalo de estabilidad que informa la página. |
| Chequeo racional | Área en km², intensidad en mm/h para la duración del tiempo de concentración y el período elegido, y coeficiente adimensional mayor que 0 y hasta 1. Es un chequeo de pico para cuencas pequeñas y lluvia uniforme sobre el área. |

Las herramientas explican la aplicabilidad y muestran las fuentes
consultadas para cada tiempo de concentración. Elegí el método según
los datos que tengas y su definición de longitud.

| Tiempo de concentración | Datos y aplicabilidad |
|---|---|
| Kirpich | Longitud del cauce principal (m) y pendiente media de ese cauce (m/m). La referencia describe su uso para flujo en cauces con cárcavas u obras de conducción. |
| California Culverts Practice | Curso de agua más largo (mi) y desnivel entre el punto más alto y la salida (ft). Desarrollado para cuencas montañosas pequeñas. |
| Témez | Longitud (m) y pendiente media (m/m) del mismo cauce o recorrido. Para cuencas principales, compará recorridos y elegí el par de mayor tiempo. La referencia recomienda otro procedimiento si el tiempo es de 15 min o menos. |
| Giandotti | Cauce principal (m), área de cuenca (km²) y altura media sobre la salida (m). La fuente describe su origen en cuencas italianas de más de 170 km². |
| Retardo NRCS | Recorrido de flujo más largo desde la divisoria a la salida (m), pendiente media del terreno (m/m) y número de curva adimensional. El manual recomienda números de curva de 50 a 95. |

## Balance, avisos y límites

La lámina de exceso es la lluvia menos las pérdidas. El volumen de
exceso más el de flujo base debe cerrar con el volumen de salida, lo que
queda en las transformaciones y el cambio de almacenamiento en los
tramos. El volumen de salida incluye el flujo base. Se integra el
hidrograma con trapecios entre muestras. En la tabla, cada término se
redondea por separado.

<!-- example-balance:start -->
| Corrida | Exceso (m³) | Flujo base (m³) | Salida (m³) | En transformación (m³) | Cambio en tramos (m³) | Error relativo (%) |
|---|---:|---:|---:|---:|---:|---:|
| Caso base | 15.541,667 | 2880,000 | 18.421,543 | 0,062 | 0,061 | 0,000 |
| Mayores pérdidas | 7375,000 | 2880,000 | 10.254,935 | 0,033 | 0,033 | 0,000 |
<!-- example-balance:end -->

| Aviso | Qué cambiar |
|---|---|
| Hidrograma unitario SCS poco resuelto | Reducí el paso de tiempo según el límite indicado en el aviso. |
| Inestabilidad de Muskingum | Ajustá el paso, K, X o el número de subtramos hasta que el paso caiga en el intervalo indicado. Revisá la tabla del hidrograma si aparecen caudales negativos. La tabla y el CSV conservan esos valores aunque queden debajo del eje del gráfico. |
| Error de balance superior al 0,5 % | Revisá el paso y los parámetros del tránsito. |
| Evento aún en recesión | Extendé el fin de la corrida. El aviso aparece si queda más del 1 % del volumen de entrada. |

Cada corrida admite hasta 20.160 pasos y 600.000 unidades de trabajo.
Una unidad es un paso por elemento, contando cada subtramo de Muskingum
como un elemento. Si alcanzás el límite, acortá el período, usá un paso
mayor compatible con los métodos, o simplificá la red. Podés comparar
hasta cuatro corridas incluida la base.

## Morfometría y exportación

- Cargá GeoJSON (`.geojson` o `.json`), KML, KMZ o un shapefile ZIP
  con `.shp`, `.dbf` y `.prj`. GeoJSON, KML y KMZ usan WGS84
  geográfico. El shapefile también puede usar UTM sobre WGS84. El límite
  por archivo es 32 MiB. Elegí una entidad cuando el archivo tenga varias.
- El área (km²), el perímetro (m) y la longitud (m) se calculan en Mercator
  transversa local centrada en la geometría. Los atributos se muestran
  tal como vienen en el archivo. Para usar un área o un dato de
  concentración en el caso tenés que aplicarlo explícitamente.
- Consultá GLO-30 si la instalación tiene configurado el proxy. Sin DEM
  disponible solo se muestran medidas planimétricas. Si el DEM tiene
  huecos o no cubre la entidad, revisá el aviso antes de usar las cotas.
  Para alturas respecto de la salida necesitás ingresar su longitud y
  latitud en grados.
- Descargá el **CSV de hidrogramas** de una corrida para obtener el
  tiempo (min), la fecha y hora con zona y el caudal por elemento (m³/s).
  El **CSV de resumen** incluye las corridas comparadas, con una fila por
  elemento y corrida. Ambos usan coma como separador, punto decimal y
  registran procedencia y período. El resumen del ejemplo incluye esta
  fila para la salida del caso base.

<!-- example-csv:start -->
```csv
Caso base,Salida,7.389,30.000,18421.543,2.000,,,,,
```
<!-- example-csv:end -->

## Qué sigue sin verificar

Los resultados para sitios reales y las publicaciones originales de las
fórmulas históricas están **sin verificar**. Las publicaciones originales
quedaron sin consultar. Se consultaron las fuentes
citadas en la página. Las áreas del curso tampoco se pudieron contrastar
porque sus archivos no están disponibles. El ejemplo y esta guía no
incluyen datos del curso.
