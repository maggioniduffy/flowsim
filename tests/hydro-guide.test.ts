import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
  alternatingBlockStorm, estimateTimeOfConcentration, hydrographCsv, hydroSummaryCsv,
  interpolateIdfIntensityMmH, parseHydroCase, rationalPeakDischargeM3s, runHydroCase,
} from "../src/hydro";
import { hydroNumber } from "../src/results/hydro-tools";

const fixtureText = readFileSync(new URL("../docs/examples/event-hydrology.json", import.meta.url), "utf8");

function table(markdown: string, name: string) {
  const body = markdown.split(`<!-- example-${name}:start -->`)[1]?.split(`<!-- example-${name}:end -->`)[0];
  if (body === undefined) throw new Error(`Missing guide table ${name}`);
  return body.trim().split("\n").map(line => line.split("|").slice(1, -1).map(cell => cell.trim()));
}

it.each([["es", "hidrologia-evento"], ["en", "event-hydrology"]] as const)(
  "reproduces every example figure and the loadable case from the %s guide", (language, file) => {
    const markdown = readFileSync(new URL(`../docs/${file}.md`, import.meta.url), "utf8");
    const inputs = table(markdown, "inputs").slice(2).map(([, value]) => value);
    expect(inputs).toHaveLength(23);
    const [name, provenance, start, end, step, source, period, years, block, duration, length, slope, area,
      initial, rate, storage, flow, k, x, count, scenarioInitial, scenarioRate, coefficient] = inputs;
    const [idfHeader, , ...idfRows] = table(markdown, "idf");
    const idf = {
      durationsMinutes: idfRows.map(([minutes]) => hydroNumber(minutes)),
      returnPeriodsYears: idfHeader.slice(1).map(column => hydroNumber(column.split(" ")[0])),
      intensitiesMmH: idfRows.map(([, ...columns]) => columns.map(hydroNumber)),
      source, period,
    };
    const storm = alternatingBlockStorm(idf, hydroNumber(block), hydroNumber(duration), hydroNumber(years));
    const tc = estimateTimeOfConcentration({ mainChannelLengthM: hydroNumber(length), channelSlopeMPerM: hydroNumber(slope) })
      .kirpich.minutes!;
    const input = parseHydroCase({
      kind: "event-hydrology", version: 0, name, provenance,
      control: { start, end, timeStepMinutes: hydroNumber(step) },
      hyetographs: [{ id: "storm", name: "Tormenta de diseño", data: storm.hyetograph }],
      elements: [
        { id: "basin", name: "Cuenca", kind: "subbasin", areaKm2: hydroNumber(area), downstream: "reach", hyetograph: "storm",
          loss: { method: "initial-constant", initialLossMm: hydroNumber(initial), constantRateMmH: hydroNumber(rate) },
          transform: { method: "clark", timeOfConcentrationMinutes: tc, storageCoefficientMinutes: hydroNumber(storage) },
          baseflow: { method: "constant", dischargeM3s: hydroNumber(flow) } },
        { id: "reach", name: "Tramo", kind: "reach", downstream: "outlet",
          routing: { method: "muskingum", k: { value: hydroNumber(k), unit: "minutes" }, x: hydroNumber(x), subreaches: hydroNumber(count) } },
        { id: "outlet", name: "Salida", kind: "outlet" },
      ],
      scenarios: [{ id: "higher-losses", name: "Mayores pérdidas", overrides: [{
        element: "basin", loss: { method: "initial-constant", initialLossMm: hydroNumber(scenarioInitial),
          constantRateMmH: hydroNumber(scenarioRate) },
      }] }],
    });
    expect(input).toEqual(parseHydroCase(fixtureText));

    const quantity = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 }).format;
    const whole = new Intl.NumberFormat(language, { maximumFractionDigits: 0 }).format;
    const balanceNumber = new Intl.NumberFormat(language, { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format;
    const design = table(markdown, "design").slice(2).map(([, value]) => value);
    const intensity = interpolateIdfIntensityMmH(idf, tc, hydroNumber(years));
    const rational = rationalPeakDischargeM3s(hydroNumber(coefficient), hydroNumber(design[4]), hydroNumber(area));
    expect(design).toEqual([...storm.blockDepthsMm, tc, intensity, rational].map(quantity));

    const runs = [runHydroCase(input), runHydroCase(input, input.scenarios[0].id)];
    const base = language === "es" ? "Caso base" : "Base case";
    const outlet = runs.map(run => {
      const result = run.elements.get("outlet")!.summary;
      const basin = run.elements.get("basin")!;
      if (basin.kind !== "subbasin") throw new Error("Example lacks a subbasin result");
      return [run.scenario?.name ?? base, quantity(result.peakM3s), String(result.timeToPeakMinutes),
        whole(result.outflowVolumeM3), quantity(basin.summary.lossDepthMm)];
    });
    expect(table(markdown, "outlet").slice(2)).toEqual(outlet);

    const balance = runs.map(run => {
      expect(run.warnings).toEqual([]);
      const b = run.balance;
      return [run.scenario?.name ?? base, ...[
        b.excessVolumeM3, b.baseflowVolumeM3, b.outletVolumeM3, b.transformRemainingVolumeM3,
        b.reachStorageChangeM3, b.relativeError * 100,
      ].map(balanceNumber)];
    });
    expect(table(markdown, "balance").slice(2)).toEqual(balance);

    const csvExample = /<!-- example-csv:start -->\s*```csv\n([^\n]+)\n```/.exec(markdown)?.[1];
    const summaryCsv = hydroSummaryCsv(input, runs, language);
    expect(summaryCsv.split("\r\n").find(row => row.startsWith(`${base},Salida,`))).toBe(csvExample);
    expect(csvExample).toBeDefined();
    expect(hydrographCsv(input, runs[0], language)).toContain("0.000,2026-01-01T00:00:00Z,0.200,0.200,0.200");
  },
);
