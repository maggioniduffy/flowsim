import { describe, expect, it } from "vitest";
import { hydrographCsv, hydroSummaryCsv, parseHydroCase, runHydroCase } from "../src/hydro";

const input = {
  kind: "event-hydrology", version: 0, name: '=Case, "quoted"\r\n=continued', provenance: "Field notes",
  control: { start: "2026-01-01T23:59-0330", end: "2026-01-02T04:29Z", timeStepMinutes: 60 },
  hyetographs: [
    { id: "dry", name: "Dry", data: { version: 0, source: "Dry gauge", period: "Year one", durationS: 3600,
      series: [{ t_s: 0, intensity_mm_h: 0 }] } },
    { id: "other", name: "Other", data: { version: 0, source: "=Wet gauge", period: "Year two", durationS: 3600,
      series: [{ t_s: 0, intensity_mm_h: 0 }] } },
  ],
  elements: [
    { kind: "subbasin", id: "basin", name: '+Basin, "quoted"\nsecond line', areaKm2: 1, downstream: "out",
      hyetograph: "dry", loss: { method: "scs-cn", curveNumber: 100 },
      transform: { method: "scs-uh", timeOfConcentrationMinutes: 60 }, baseflow: { method: "none" } },
    { kind: "outlet", id: "out", name: "Outlet" },
  ],
  scenarios: [{ id: "alternative", name: '=Scenario, "quoted"\nsecond line', overrides: [{ element: "basin",
    hyetograph: "other", baseflow: { method: "constant", dischargeM3s: 1 } }] }],
};

describe("event hydrology CSV", () => {
  it("exports offset timestamps, fixed decimals and spreadsheet-safe hydrograph text", () => {
    const hydroCase = parseHydroCase(input);
    const csv = hydrographCsv(hydroCase, runHydroCase(hydroCase, "alternative"), "en");
    expect(csv).toContain(`# Case,"'=Case, ""quoted"""\r\n# Case,'=continued\r\n`);
    expect(csv).toContain("# Provenance,Field notes\r\n");
    expect(csv).toContain(`# Scenario,"'=Scenario, ""quoted"""\r\n# Scenario,second line\r\n`);
    expect(csv).toContain("# Rain source,'=Wet gauge\r\n# Rain period,Year two\r\n");
    expect(csv).not.toContain("Dry gauge");
    expect(csv).toContain("# Notice,user-entered data unverified for real sites\r\n");
    expect(csv).toContain(`Time [min],Date-time,"'+Basin, ""quoted""\nsecond line [m3/s]",Outlet [m3/s]\r\n`);
    expect(csv).toContain("0.000,2026-01-01T23:59:00-03:30,1.000,1.000\r\n");
    expect(csv.endsWith("60.000,2026-01-02T00:59:00-03:30,1.000,1.000\r\n")).toBe(true);
  });

  it("retains fractional seconds for a valid sub-millisecond interval and hour-only offset", () => {
    const hydroCase = parseHydroCase({ ...input, control: {
      start: "2026-01-01T23:59:59,9994+03", end: "2026-01-02T00:00:00,0006+03", timeStepMinutes: 0.00001,
    } });
    const csv = hydrographCsv(hydroCase, runHydroCase(hydroCase));
    expect(csv).toContain("2026-01-01T23:59:59.9994+03:00");
    expect(csv).toContain("2026-01-02T00:00:00+03:00");
    expect(csv).toContain("2026-01-02T00:00:00.0006+03:00");
  });

  it("exports one Spanish summary row per run and element with relevant metadata", () => {
    const hydroCase = parseHydroCase(input);
    const runs = [runHydroCase(hydroCase), runHydroCase(hydroCase, "alternative")];
    const csv = hydroSummaryCsv(hydroCase, runs);
    expect(csv).toContain("# Escenario,Caso base\r\n# Fuente de lluvia,Dry gauge\r\n# Período de lluvia,Year one\r\n");
    expect(csv).toContain("# Fuente de lluvia,'=Wet gauge\r\n# Período de lluvia,Year two\r\n");
    expect(csv).toContain("# Aviso,datos ingresados por el usuario sin verificar para sitios reales\r\n");
    expect(csv).toContain("Escenario,Elemento,Caudal pico [m3/s],Tiempo al pico [min],Volumen de salida [m3]");
    expect(csv).toContain(`Caso base,"'+Basin, ""quoted""\nsecond line",0.000,,0.000,1.000,0.000,0.000,0.000,0.000,0.000\r\n`);
    expect(csv).toContain("Caso base,Outlet,0.000,,0.000,1.000,,,,,\r\n");
    expect(csv).toContain(`"'=Scenario, ""quoted""\nsecond line","'+Basin, ""quoted""\nsecond line",1.000,0.000,3600.000,1.000,0.000,0.000,0.000,0.000,3600.000\r\n`);
    expect(csv.endsWith(`"'=Scenario, ""quoted""\nsecond line",Outlet,1.000,0.000,3600.000,1.000,,,,,\r\n`)).toBe(true);
  });
});
