# Perfiles 1D de flujo permanente en canales

Calculá las cotas de agua y energía a lo largo de un canal abierto para uno
o más caudales constantes. En la página de perfiles 1D, cargá la geometría
y los bordes en el editor de casos, revisá el gráfico y la tabla de
resultados y descargá el CSV. La planilla de paso directo sirve para
calcular distancias entre tirantes en un tramo prismático.

## Ejemplo de un canal rectangular

Este **caso sintético** usa un tramo de pendiente constante y una cota de
agua impuesta aguas abajo. Las cotas de fondo y de agua comparten el mismo
datum. Podés guardar este JSON y cargarlo en el editor de casos.

```json
{
  "kind": "channel-profile",
  "version": 1,
  "name": "Canal rectangular de pendiente constante",
  "geometry": {
    "kind": "prismatic",
    "shape": "rectangular",
    "baseWidth": 5,
    "wallHeight": 3,
    "n": 0.025
  },
  "bed": {
    "kind": "reaches",
    "upstreamInvert": 100,
    "reaches": [{ "length": 60, "slope": 0.001 }]
  },
  "spacing": 20,
  "discharges": [5],
  "regime": "subcritical",
  "boundaries": { "downstream": { "kind": "stage", "stage": 101.2 } },
  "solver": {
    "frictionMethod": "arithmetic",
    "contractionCoefficient": 0,
    "expansionCoefficient": 0
  },
  "provenance": "Caso sintético, sin período de observación."
}
```

El cálculo arranca en el borde de aguas abajo y avanza hacia aguas arriba.
La tabla se presenta en orden creciente de progresiva. Estos valores se
obtuvieron con `runChannelCase` y se muestran con el redondeo del CSV.

| Progresiva (m) | Cota de fondo (m) | Cota de agua (m) | Cota crítica (m) | Cota de energía (m) | Bandera |
|---:|---:|---:|---:|---:|---|
| 0,000 | 100,000 | 101,229 | 100,467 | 101,263 | `solved` |
| 20,000 | 99,980 | 101,219 | 100,447 | 101,253 | `solved` |
| 40,000 | 99,960 | 101,210 | 100,427 | 101,242 | `solved` |
| 60,000 | 99,940 | 101,200 | 100,407 | 101,232 | `boundary` |

## Formato del caso JSON

Ingresá distancias, cotas y tirantes en metros, caudales en m³/s y
pendientes en m/m. La progresiva crece hacia aguas abajo. Cada caudal de
`discharges` se calcula por separado con la misma configuración.

| Campo | Qué ingresar |
|---|---|
| `kind`, `version` | `"channel-profile"` y `1`. |
| `name`, `provenance` | Nombre del caso y texto con el origen y período de los datos, o la identificación de caso sintético. Marcá como **sin verificar** los datos cuya procedencia o período todavía no comprobaste. |
| `geometry`, `bed` | Geometría transversal y perfil de fondo, según las variantes indicadas abajo. |
| `spacing` | Separación máxima solicitada entre secciones de cálculo. La subdivisión es uniforme dentro de cada tramo y conserva sus extremos. |
| `discharges` | Lista de caudales positivos. |
| `regime`, `boundaries` | Régimen y condiciones de borde según la dirección del cálculo. |
| `solver` | Objeto opcional con `frictionMethod` y los coeficientes no negativos `contractionCoefficient` y `expansionCoefficient`. |

Para un canal prismático, asigná `"prismatic"` a `geometry.kind` con
`shape` igual a `"rectangular"` o `"trapezoidal"`. Indicá el ancho de
solera `baseWidth`, la altura `wallHeight` y la rugosidad `n`.
En un trapecio también indicá `leftSlope` y `rightSlope` en distancia
horizontal por unidad vertical.

Para un levantamiento, asigná `"surveyed"` a `geometry.kind` y cargá
`sections` en orden de aguas arriba a aguas abajo.

- Ubicá las secciones con `chainage` creciente en todas ellas o con
  `length` desde la anterior. En esta segunda modalidad, omití `length`
  en la primera sección o ingresá cero.
- Definí los puntos `points` con coordenadas transversales `s` y cotas
  `z`, ordenados por `s` de izquierda a derecha. Marcá los límites del
  cauce con `leftBank` y `rightBank` en esa misma coordenada transversal.
- Cargá `roughness` como intervalos contiguos, con `start`, `end` y
  `n`, que cubran toda la sección. Mantené el mismo número y orden de
  puntos e intervalos correspondientes en las secciones vecinas.

| Variante de `bed.kind` | Campos |
|---|---|
| `"reaches"` | Cota inicial `upstreamInvert` y lista `reaches` con `length` y `slope` por tramo. Una pendiente positiva hace bajar el fondo hacia aguas abajo. En un levantamiento, cada longitud debe coincidir con la separación entre las secciones. |
| `"sectionElevations"` | Una cota de fondo por sección en `elevations`. Para un prisma, también cargá `downstreamLengths` con una longitud por intervalo. En un levantamiento podés omitir las cotas de fondo para conservar las cotas de los puntos. Si las ingresás, la sección se desplaza verticalmente hasta que su mínimo coincida con la cota indicada. |

En `boundaries`, el régimen `"subcritical"` requiere `downstream` y
`"supercritical"` requiere `upstream`. En ambos casos, si cargás el otro
borde, se usa para comparar la cota calculada. El régimen `"mixed"`
requiere ambos bordes. Cada borde admite tres variantes.

| `kind` | Campo adicional |
|---|---|
| `"stage"` | `stage`, la cota de agua impuesta, por encima del fondo y hasta el borde superior más bajo de la sección. |
| `"normal"` | `slope`, la pendiente positiva usada para el cálculo del tirante normal. |
| `"critical"` | Se calcula la cota crítica para el caudal ingresado. |

## Método hidráulico

El **paso estándar** resuelve en cada intervalo el balance de energía
`H₁ − H₂ = Δx · Sf̄ + C · |Δhv|`, con 1 aguas arriba y 2 aguas abajo.
`H = z + hv`, donde `z` es la cota del agua, `hv = αV²/(2g)` la carga
de velocidad y `V = Q/A` la velocidad media de la sección total. El solver
suma las capacidades de conducción de Manning de las subdivisiones para
obtener `K` y calcula `Sf = (Q/K)²`. La distribución de caudal por zona
determina los coeficientes de corrección de energía `α` y de cantidad de
movimiento `β`.

| `frictionMethod` | Cómo calcula `Sf̄` |
|---|---|
| `"arithmetic"` | Media aritmética de las pendientes de fricción de los extremos. Es el método predeterminado. |
| `"geometric"` | Media geométrica de esas pendientes. |
| `"meanConveyance"` | Calcula la pendiente de fricción usando la media aritmética de las capacidades `K` de los extremos. |

Para las pérdidas locales, `C` es el coeficiente de contracción cuando
la carga de velocidad aumenta aguas abajo y el de expansión cuando
disminuye. El solver usa 0,1 para contracción y 0,3 para expansión si
omitís los coeficientes. Las pérdidas se suman a la pérdida por fricción
del tramo.

El **tirante crítico** se obtiene del mínimo de la energía específica.
En secciones compuestas puede haber más de un mínimo y la cota crítica de
la tabla corresponde al mínimo global encontrado. El **tirante normal**
se obtiene al igualar la pendiente de fricción con la pendiente de fondo
indicada. Si hay varias raíces normales, el solver señala la ambigüedad.

En **régimen mixto**, el solver puede detectar un control crítico interior
en un quiebre de pendiente suave a fuerte cuando el tirante normal de
aguas arriba queda por encima del crítico y el de aguas abajo por
debajo. Si resuelve ese control, calcula la rama subcrítica aguas arriba
y la supercrítica aguas abajo desde la cota crítica y compara los
extremos con los bordes especificados.

Si no detecta ese control, calcula las ramas supercrítica y subcrítica
desde sus bordes respectivos y busca un **resalto hidráulico
estacionario** donde coincida la fuerza específica de ambas. Esta
fuerza suma el primer momento del área mojada respecto de la
superficie y el término `βQ²/(gA)`. El resalto debe pasar de supercrítico
a subcrítico y perder energía. Si no se obtiene una unión admisible y
única, el resultado conserva ambas ramas para diagnóstico.

## CSV y planilla de paso directo

El CSV del perfil corresponde a un caudal. Empieza con registros de
metadatos `# Case`, `# Provenance`, `# Solver`,
`# Jump` o `# Control`, y `# Notice`. Registran el caso, la procedencia,
la configuración del cálculo, el diagnóstico de resalto o control y el
aviso «datos ingresados por el usuario». Los valores usan punto decimal y
las columnas se separan con comas.

Después de los metadatos, las columnas son progresiva (m), caudal (m³/s),
cota mínima del cauce (m), cota del agua (m), cota crítica (m), cota de
energía (m), pendiente de fricción (m/m), velocidad del cauce (m/s), área
mojada (m²), ancho superficial (m), Froude del cauce, régimen y banderas
separadas por `|`. El área y el ancho corresponden a toda la sección,
mientras que la velocidad y el Froude del cauce corresponden a la zona
entre márgenes.

Un resalto resuelto tiene dos filas en la misma progresiva, una por lado.
Si el resultado mixto queda sin resolver, el CSV entrega primero las filas
de la rama supercrítica y después las de la subcrítica. La línea
`# Jump` incluye el motivo del diagnóstico.

La **planilla de paso directo** toma una sección prismática, un caudal,
una pendiente de fondo, dos tirantes distintos y el número de intervalos
entre ellos. Divide el rango en incrementos de tirante iguales y calcula
`Δx = ΔE/(S₀ − Sf̄)` con energía específica `E` y media aritmética de la
fricción. La distancia es positiva aguas abajo y negativa aguas arriba.
Elegí los tirantes dentro de la sección, sin cruzar el crítico ni
alcanzar o cruzar el normal.

En el caso sintético, con los mismos datos de sección, caudal y pendiente,
el paso directo entre tirantes de 1,250 m y 1,260 m en dos intervalos da
19,132 m de distancia acumulada aguas abajo. La planilla y su CSV incluyen
tirante, área, radio hidráulico, velocidad, energía específica, pendiente
de fricción local y media, incremento de distancia y distancia acumulada.

## Cómo leer las banderas

| Bandera | Significado |
|---|---|
| `boundary` | Estación donde empieza el cálculo de una rama, en un borde o en un control crítico. |
| `solved` | El paso obtuvo una solución en la rama solicitada. |
| `subdivided` | Se resolvió el paso dividiendo internamente el intervalo. |
| `unresolvedBranch` | No se pudo confirmar una solución en esa rama. |
| `criticalFallback` | El paso sin solución reporta la cota crítica como valor de respaldo. |
| `afterCriticalFallback` | Fila calculada a partir de una rama que ya pasó por un valor de respaldo. |
| `multipleCriticalMinima` | Hay varios mínimos de energía específica en la sección. |
| `unresolvedCritical` | La búsqueda de la cota crítica quedó indeterminada. |
| `criticalAtSectionLimit` | El mínimo crítico encontrado está en un límite de la sección. |
| `ambiguousNormalBoundary` | El borde normal tiene más de una raíz posible. |

En resultados mixtos, `noOverlap` indica que las ramas no se superponen
con filas aptas para comparar. `noCrossing` indica que no se encontró un
cruce en el sentido de un resalto. `multipleCrossings` y
`nonUniqueCrossing` indican más de un cruce candidato o más de una
estación compatible dentro del cruce. `refinementFailed` indica que
falló el refinamiento de la posición, e `inadmissibleJump` que el empalme
no pasa las comprobaciones físicas. `multipleCriticalControls` y
`criticalControlUnresolved` indican, respectivamente, varios controles
interiores detectados o una rama indeterminada al calcular desde el control.

## Catálogo de Manning

El catálogo de Córdoba transcribe controles de rugosidad con su
incertidumbre reportada para el río Suquía en Centro Cívico, el río Cosquín
y el río San Antonio. La cita es **Grosso Ribero, Olivieri, Viotti (2026),
informe UNC, no publicado**. Consultá la tabla y el control de cada entrada
al registrar la procedencia del caso.

Las tablas 2 a 8 identifican los controles. El catálogo conserva por
separado la comparación de la tabla 9. La asociación de esa comparación
con las configuraciones queda **sin verificar**, y la discrepancia del
primer control del San Antonio queda sin resolver.

Son valores medios de sección en una representación 1D. La asignación a
zonas de un caso requiere justificar su correspondencia con los controles
del informe. Fuera de los tramos del informe quedan **sin verificar**.

## Verificación y límites

Las tolerancias de aceptación se fijaron para casos sintéticos. La fase
está en curso y la aplicación a sitios reales queda **sin verificar**.
[Criterios de la fase 6](../plan/06-channel-profiles.md#exit-criteria-frozen-before-running).

| Comprobación | Criterio |
|---|---|
| Geometría, capacidad de conducción `K`, `α` y `β` frente a soluciones de forma cerrada | Error relativo ≤ 10⁻¹⁰. |
| Tirante normal en sección rectangular finita con tirante de referencia construido | Error ≤ 2 × 10⁻⁶ m. |
| Tirante crítico en secciones rectangular y triangular simétrica | Error ≤ 2 × 10⁻⁶ m frente a la solución de forma cerrada. |
| Mínimos en secciones compuestas | Error ≤ 10⁻⁴ m frente a un barrido denso de cotas. |
| Perfiles M1, M2, M3 y S | Error ≤ 1 cm frente a una ecuación diferencial ordinaria de referencia resuelta con un método adaptativo independiente. El error debe bajar al reducir a la mitad la separación. |
| Resalto estacionario de Bélanger | Posición dentro de una separación de cálculo, error relativo ≤ 1 % en el cociente de tirantes conjugados, pérdida de carga positiva y desajuste normalizado de fuerza ≤ 10⁻⁵. |

El criterio de la fase también requiere lint, chequeo de tipos, Vitest y
una prueba de Playwright en CI.

El modelo supone flujo permanente con caudal constante a lo largo del
tramo, distribución hidrostática de presión y variaciones graduales fuera
del resalto. El resalto se representa como una discontinuidad localizada.
La interpolación exige igual topología en las secciones contiguas. El
modelo excluye estructuras hidráulicas y la simulación 1D no permanente.

## Referencias

- Chow, V. T. (1959). *Open-channel Hydraulics*. McGraw-Hill. [Edición de 1959](https://books.google.com/books/about/Open_channel_Hydraulics.html?id=OwZSAAAAMAAJ).
- Henderson, F. M. (1966). *Open Channel Flow*. Macmillan. [Edición de 1966](https://libcat.canterbury.ac.nz/Record/284849).
- Sturm, T. W. (2001). *Open Channel Hydraulics*. McGraw-Hill. [Edición de 2001](https://books.google.com/books/about/Open_channel_hydraulics.html?id=QWIYAQAAIAAJ).
