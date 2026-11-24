export const dictionaries = {
  es: {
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
