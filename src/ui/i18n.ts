export const dictionaries = {
  es: {
    viewer: "Visor",
    verification: "Verificación",
    darkTheme: "Tema oscuro",
    lightTheme: "Tema claro",
    title: "flowsim",
    language: "English",
    gpuDiagnostic: "Diagnóstico WebGPU",
    checking: "Comprobando WebGPU…",
    available: "WebGPU disponible",
    fallback:
      "WebGPU no disponible: se usará el solver de referencia en CPU (más lento)",
    smokePassed: "Comprobación GPU correcta",
    error: "Error en la comprobación de WebGPU",
    adapter: "Adaptador",
    limits: "Límites",
    notice: "Simulador sin verificar para sitios reales.",
  },
  en: {
    viewer: "Viewer",
    verification: "Verification",
    darkTheme: "Dark theme",
    lightTheme: "Light theme",
    title: "flowsim",
    language: "Español",
    gpuDiagnostic: "WebGPU diagnostic",
    checking: "Checking WebGPU…",
    available: "WebGPU available",
    fallback:
      "WebGPU unavailable: the CPU reference solver will be used (slower)",
    smokePassed: "GPU check passed",
    error: "WebGPU check failed",
    adapter: "Adapter",
    limits: "Limits",
    notice: "Simulator not verified for real sites.",
  },
} as const;
export type Language = keyof typeof dictionaries;
export function initialLanguage(search: string): Language {
  return new URLSearchParams(search).get("lang") === "en" ? "en" : "es";
}

export const viewerStrings = {
  es: {
    "error_glo-missing-proxy": "Para cargar GLO-30 configurá VITE_DEM_PROXY_URL.",
    "error_scenario-invalid": "No se pudo cargar el escenario.",
    "error_gpu-failed": "Falló la ejecución con WebGPU.",
    "error_run-failed": "No se pudo completar la simulación.",
    error_unknown: "Ocurrió un error inesperado.",
    errorDetails: "Detalles técnicos",
    intro: "Simula una tormenta sobre la cuenca y muestra dónde se acumula el agua y qué tan rápido corre.", sectionDepth: "Calado a lo largo de la sección (m)", hint_depth: "Profundidad del agua en el instante seleccionado.", hint_speed: "Rapidez del agua en el instante seleccionado.", hint_maxDepth: "Mayor profundidad del agua durante la simulación.", hint_maxSpeed: "Mayor rapidez del agua durante la simulación.", hint_maxUnitQ: "Máximo producto de profundidad y rapidez del agua durante la simulación.", hint_timeOfMax: "Momento en que se alcanza la profundidad máxima del agua.", gloProgress: "Descargando GLO-30", gloTiles: "teselas", gloMissingTiles: "teselas sin datos tratadas como mar (0 m)", timeOfMax: "Tiempo del calado máximo", timeOfMaxNote: "sólo celdas con calado máximo ≥ 1 cm", minutes: "min", view: "Vista", sourcesInPanel: "Fuentes y período en el panel", tool: "Herramienta", pan: "Navegar", point: "Punto", section: "Sección", outside: "Fuera de la cuenca", pointSeries: "Series en puntos", crossSection: "Sección transversal", remove: "Quitar", clearPoints: "Borrar puntos", timeMin: "Tiempo (min)", unitQ: "Caudal unitario h·|u| (m²/s)", distance: "Distancia (m)", elevation: "Elevación (m)", bed: "Lecho", surface: "Superficie del agua", maxSurface: "Superficie máxima", length: "Longitud", sampling: "celda más cercana cada", timeline: "Línea de tiempo", previous: "Paso anterior", next: "Paso siguiente", play: "Reproducir", pause: "Pausar", simulationTime: "Tiempo de la simulación", quantity: "Cantidad", speed: "Velocidad (m/s)", maxDepth: "Calado máximo (m)", maxSpeed: "Velocidad máxima (m/s)", maxUnitQ: "Máx. h·|u| (m²/s)", envelope: "envolvente", notice: "Modelo verificado con casos de referencia; sin verificar para sitios reales", scenario: "Escenario", demo: "Ejecutar demo", chooseFiles: "Elegir archivos", noFiles: "Sin archivos", filesChosen: "archivos", load: "Cargar escenario (JSON + rásters)", run: "Ejecución", cpu: "CPU (WebGPU no disponible)", cancel: "Cancelar", running: "Ejecutando…", done: "Ejecución completada", cancelled: "Ejecución cancelada", provenance: "Fuentes y período", missing: "período sin indicar", unverified: "sin verificar", verified: "verificado", synthetic: "caso sintético", outletAuto: "Salida seleccionada automáticamente", outletGiven: "Salida indicada", grid: "Tamaño de grilla", cell: "Tamaño de celda", backend: "Motor", source: "Fuente", depth: "Calado (m)", background: "Fondo: sombreado del MDE del escenario", interval: "Intervalo efectivo", terrain: "Terreno", catchment: "Cuenca", manning: "Manning", storm: "Tormenta", points: "Puntos", results: "Resultados", controls: "Controles", resizeResults: "Redimensionar mapa y resultados (flechas)", emptyPoints: "Seleccione la herramienta Punto y haga clic en el cauce.", emptySection: "Seleccione la herramienta Sección y marque dos puntos que crucen el cauce.", noRun: "Ejecute un escenario para ver resultados." },
  en: {
    "error_glo-missing-proxy": "Set VITE_DEM_PROXY_URL to load GLO-30.",
    "error_scenario-invalid": "Could not load the scenario.",
    "error_gpu-failed": "The WebGPU run failed.",
    "error_run-failed": "Could not complete the simulation.",
    error_unknown: "An unexpected error occurred.",
    errorDetails: "Technical details",
    intro: "Simulates a storm over the catchment and shows where water collects and how fast it flows.", sectionDepth: "Depth along the section (m)", hint_depth: "Water depth at the selected time.", hint_speed: "Water speed at the selected time.", hint_maxDepth: "Greatest water depth during the simulation.", hint_maxSpeed: "Greatest water speed during the simulation.", hint_maxUnitQ: "Maximum product of water depth and speed during the simulation.", hint_timeOfMax: "Time when maximum water depth is reached.", gloProgress: "Downloading GLO-30", gloTiles: "tiles", gloMissingTiles: "missing tiles treated as sea (0 m)", timeOfMax: "Time of maximum depth", timeOfMaxNote: "cells with maximum depth ≥ 1 cm only", minutes: "min", view: "View", sourcesInPanel: "Sources and period in the panel", tool: "Tool", pan: "Pan", point: "Point", section: "Section", outside: "Outside the catchment", pointSeries: "Point series", crossSection: "Cross-section", remove: "Remove", clearPoints: "Clear points", timeMin: "Time (min)", unitQ: "Unit discharge h·|u| (m²/s)", distance: "Distance (m)", elevation: "Elevation (m)", bed: "Bed", surface: "Water surface", maxSurface: "Maximum water surface", length: "Length", sampling: "nearest cell every", timeline: "Timeline", previous: "Previous step", next: "Next step", play: "Play", pause: "Pause", simulationTime: "Simulation time", quantity: "Quantity", speed: "Velocity (m/s)", maxDepth: "Max depth (m)", maxSpeed: "Max velocity (m/s)", maxUnitQ: "Max h·|u| (m²/s)", envelope: "envelope", notice: "Model verified against reference cases; unverified for real sites", scenario: "Scenario", demo: "Run demo", chooseFiles: "Choose files", noFiles: "No files", filesChosen: "files", load: "Load scenario (JSON + rasters)", run: "Run", cpu: "CPU (WebGPU unavailable)", cancel: "Cancel", running: "Running…", done: "Run complete", cancelled: "Run cancelled", provenance: "Sources and period", missing: "period not stated", unverified: "unverified", verified: "verified", synthetic: "synthetic case", outletAuto: "Automatically selected outlet", outletGiven: "Specified outlet", grid: "Grid size", cell: "Cell size", backend: "Backend", source: "Source", depth: "Depth (m)", background: "Background: hillshade of the scenario DEM", interval: "Effective interval", terrain: "Terrain", catchment: "Catchment", manning: "Manning", storm: "Storm", points: "Points", results: "Results", controls: "Controls", resizeResults: "Resize map and results (arrow keys)", emptyPoints: "Select the Point tool and click the channel.", emptySection: "Select the Section tool and mark two points across the channel.", noRun: "Run a scenario to see results." },
} as const;
