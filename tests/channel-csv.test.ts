import { describe, expect, it } from "vitest";
import { channelProfileCsv, parseChannelCase, runChannelCase } from "../src/channel";

const input = {
  kind: "channel-profile", version: 1, name: 'Rectangle, "test"',
  provenance: "Synthetic, measured nowhere\r\nAnalytic verification",
  geometry: { kind: "prismatic", shape: "rectangular", baseWidth: 6, wallHeight: 5, n: 0.025 },
  bed: { kind: "reaches", upstreamInvert: 10, reaches: [{ length: 10, slope: 0 }] },
  spacing: 5, discharges: [3], regime: "subcritical",
  boundaries: { downstream: { kind: "stage", stage: 12 } },
};

describe("channel profile CSV", () => {
  it.each([
    ["en", "Chainage [m],Discharge [m3/s],Minimum channel elevation [m],Water surface elevation [m],Critical water surface elevation [m],Energy grade elevation [m],Energy slope [m/m],Channel velocity [m/s],Flow area [m2],Top width [m],Channel Froude [-],Regime,Flags"],
    ["es", "Progresiva [m],Caudal [m3/s],Cota mínima del cauce [m],Cota del agua [m],Cota crítica [m],Cota de energía [m],Pendiente de fricción [m/m],Velocidad del cauce [m/s],Área mojada [m2],Ancho superficial [m],Froude del cauce [-],Régimen,Banderas"],
  ] as const)("exports %s headers, metadata, quoting and fixed decimals", (language, header) => {
    const channelCase = parseChannelCase(input);
    const csv = channelProfileCsv(channelCase, runChannelCase(channelCase)[0], language);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines.filter((line) => !line.startsWith("#"))[0]).toBe(header);
    const [caseLabel, provenance, solver, jump, notice, noticeText] = language === "es"
      ? ["Caso", "Procedencia", "Método de cálculo", "Resalto", "Aviso", "datos ingresados por el usuario"]
      : ["Case", "Provenance", "Solver", "Jump", "Notice", "user-entered data"];
    expect(lines).toContain(`# ${caseLabel},"Rectangle, ""test"""`);
    expect(lines).toContain(`# ${provenance},"Synthetic, measured nowhere"`);
    expect(lines).toContain(`# ${provenance},Analytic verification`);
    expect(lines).toContain(`# ${notice},${noticeText}`);
    expect(lines.find((line) => line.startsWith(`# ${solver},`))).toContain("arithmetic");
    expect(lines).toContain(`# ${jump},none`);
    expect(lines.at(-1)?.split(",")).toEqual([
      "10.000", "3.000", "10.000", "12.000", "10.294", "12.003", expect.stringMatching(/^0\.\d{6}$/),
      "0.250", "12.000", "6.000", "0.056", "subcritical", "boundary",
    ]);
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("exports both sweeps and the reason when a jump is unresolved", () => {
    const channelCase = parseChannelCase({
      ...input, regime: "mixed",
      boundaries: { ...input.boundaries, upstream: { kind: "stage", stage: 10.1 } },
    });
    const [result] = runChannelCase(channelCase);
    const csv = channelProfileCsv(channelCase, result, "en");
    expect(csv).toMatch(/# Jump,unresolved/);
    expect(csv).toContain(",supercritical,boundary\r\n");
    expect(csv).toContain(",subcritical,boundary\r\n");
  });
  it("exports the interior critical control and keeps the controlled profile rows", () => {
    const discharge = 20;
    const friction = (depth: number) => {
      const area = input.geometry.baseWidth * depth;
      const radius = area / (input.geometry.baseWidth + 2 * depth);
      return (input.geometry.n * discharge / (area * radius ** (2 / 3))) ** 2;
    };
    const mild = friction(1.6);
    const steep = friction(0.65);
    const channelCase = parseChannelCase({
      ...input, discharges: [discharge], regime: "mixed", spacing: 2,
      bed: { kind: "reaches", upstreamInvert: 0, reaches: [{ length: 4, slope: mild }, { length: 4, slope: steep }] },
      boundaries: { upstream: { kind: "normal", slope: mild }, downstream: { kind: "normal", slope: steep } },
    });
    const [result] = runChannelCase(channelCase);
    expect(result.regime).toBe("mixed");
    if (result.regime !== "mixed") throw new Error("Expected a mixed result");
    expect(result.profile.status).toBe("controlled");
    expect(result.profile.criticalControls.map(({ chainage }) => chainage)).toEqual([4]);
    const csv = channelProfileCsv(channelCase, result, "en");
    expect(csv).toContain("# Control,interior critical control at 4.000 m\r\n");
    expect(csv).not.toContain("# Jump,");
    const spanish = channelProfileCsv(channelCase, result, "es");
    expect(spanish).toContain("# Control crítico,interior critical control at 4.000 m\r\n");
    expect(spanish).not.toContain("# Resalto,");
    const rows = csv.trimEnd().split("\r\n").filter((line) => !line.startsWith("#")).slice(1);
    expect(rows.map((row) => row.split(",")[0])).toEqual(["0.000", "2.000", "4.000", "6.000", "8.000"]);
    expect(rows[2]).toContain(",critical,boundary");
  });

});
