export const dictionaries = {
  es: {
    viewer: "Visor",
    verification: "Verificación",
    darkTheme: "Tema oscuro",
    lightTheme: "Tema claro",
    title: "flowsim",
    language: "English",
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
  es: { timeline: "Línea de tiempo", previous: "Paso anterior", next: "Paso siguiente", play: "Reproducir", pause: "Pausar", simulationTime: "Tiempo de la simulación", quantity: "Cantidad", speed: "Velocidad (m/s)", maxDepth: "Calado máximo (m)", maxSpeed: "Velocidad máxima (m/s)", maxUnitQ: "Máx. h·|u| (m²/s)", envelope: "envolvente", notice: "Modelo verificado con casos de referencia; sin verificar para sitios reales", scenario: "Escenario", demo: "Ejecutar demo", load: "Cargar escenario (JSON + rásters)", run: "Ejecución", cpu: "CPU (WebGPU no disponible)", cancel: "Cancelar", running: "Ejecutando…", done: "Ejecución completada", cancelled: "Ejecución cancelada", provenance: "Fuentes y período", missing: "período sin indicar", unverified: "sin verificar", verified: "verificado", synthetic: "caso sintético", outletAuto: "Salida seleccionada automáticamente", outletGiven: "Salida indicada", grid: "Tamaño de grilla", cell: "Tamaño de celda", backend: "Motor", source: "Fuente", depth: "Calado (m)", background: "Fondo: sombreado del MDE del escenario", interval: "Intervalo efectivo", terrain: "Terreno", catchment: "Cuenca", manning: "Manning", storm: "Tormenta" },
  en: { timeline: "Timeline", previous: "Previous step", next: "Next step", play: "Play", pause: "Pause", simulationTime: "Simulation time", quantity: "Quantity", speed: "Velocity (m/s)", maxDepth: "Max depth (m)", maxSpeed: "Max velocity (m/s)", maxUnitQ: "Max h·|u| (m²/s)", envelope: "envelope", notice: "Model verified against reference cases; unverified for real sites", scenario: "Scenario", demo: "Run demo", load: "Load scenario (JSON + rasters)", run: "Run", cpu: "CPU (WebGPU unavailable)", cancel: "Cancel", running: "Running…", done: "Run complete", cancelled: "Run cancelled", provenance: "Sources and period", missing: "period not stated", unverified: "unverified", verified: "verified", synthetic: "synthetic case", outletAuto: "Automatically selected outlet", outletGiven: "Specified outlet", grid: "Grid size", cell: "Cell size", backend: "Backend", source: "Source", depth: "Depth (m)", background: "Background: hillshade of the scenario DEM", interval: "Effective interval", terrain: "Terrain", catchment: "Catchment", manning: "Manning", storm: "Storm" },
} as const;
