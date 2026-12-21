import { describe, expect, it } from "vitest";
import { HydroCaseRangeError, parseHydroCase, serializeHydroCase } from "../src/hydro";

function validCase() {
  return {
    kind: "event-hydrology",
    version: 0,
    name: "Basin event",
    provenance: "Synthetic case",
    control: { start: "2026-01-01T10:00:00-03:00", end: "2026-01-01T14:00:00Z", timeStepMinutes: 5 },
    hyetographs: [{
      id: "short",
      name: "Short rain",
      data: { version: 0, source: "Synthetic rain", durationS: 300, series: [{ t_s: 0, intensity_mm_h: 20 }] },
    }, {
      id: "long",
      name: "Long rain",
      data: { version: 0, source: "Synthetic rain", durationS: 7200, series: [{ t_s: 0, intensity_mm_h: 5 }] },
    }],
    elements: [{
      kind: "subbasin", id: "upper", name: "Upper basin", areaKm2: 1, downstream: "reach", hyetograph: "short",
      loss: { method: "scs-cn", curveNumber: 100 },
      transform: { method: "scs-uh", timeOfConcentrationMinutes: 10 },
      baseflow: { method: "none" },
    }, {
      kind: "subbasin", id: "lower", name: "Lower basin", areaKm2: 2, downstream: "junction", hyetograph: "long",
      loss: { method: "initial-constant", initialLossMm: 0, constantRateMmH: 0 },
      transform: { method: "clark", timeOfConcentrationMinutes: 15, storageCoefficientMinutes: 5 },
      baseflow: { method: "constant", dischargeM3s: 0 },
    }, {
      kind: "reach", id: "reach", name: "Reach", downstream: "junction",
      routing: { method: "muskingum", k: { value: 1, unit: "hours" }, x: 0.5, subreaches: 1 },
    }, {
      kind: "junction", id: "junction", name: "Junction", downstream: "outlet",
    }, {
      kind: "outlet", id: "outlet", name: "Outlet",
    }],
    scenarios: [{
      id: "alternate",
      name: "Alternate case",
      overrides: [{
        element: "upper",
        loss: { method: "scs-cn", curveNumber: 90, initialAbstractionRatio: 0 },
        transform: { method: "scs-uh", timeOfConcentrationMinutes: 30, lagRatio: 0.5 },
        baseflow: { method: "constant", dischargeM3s: 1 },
        hyetograph: "long",
      }, {
        element: "reach",
        routing: { method: "lag", lagMinutes: 0 },
      }],
    }],
  };
}

function reject(input: unknown, code: HydroCaseRangeError["code"], path: string) {
  try {
    parseHydroCase(input);
  } catch (error) {
    expect(error).toBeInstanceOf(RangeError);
    expect(error).toBeInstanceOf(HydroCaseRangeError);
    expect(error).toMatchObject({ code, path });
    return error as HydroCaseRangeError;
  }
  expect.unreachable("Expected the case to be rejected");
}

describe("HydroCaseV0", () => {
  it("round trips all method variants and explicit defaults in canonical JSON", () => {
    const input = validCase();
    const parsed = parseHydroCase(input);
    expect(parsed.elements[0]).toMatchObject({
      loss: { initialAbstractionRatio: 0.2 },
      transform: { lagRatio: 0.6 },
    });
    const serialized = serializeHydroCase(parsed);
    expect(serialized).toContain('"initialAbstractionRatio": 0.2');
    expect(serialized).toContain('"lagRatio": 0.6');
    expect(parseHydroCase(serialized)).toEqual(parsed);
    expect(serializeHydroCase(parseHydroCase(serialized))).toBe(serialized);
    const { name, ...remaining } = parsed;
    expect(serializeHydroCase({ name, ...remaining })).toBe(serialized);
    input.hyetographs[0].data.series[0].intensity_mm_h = 0;
    input.elements[2].routing!.k.unit = "minutes";
    input.scenarios[0].overrides[0].loss!.curveNumber = 1;
    expect(parsed.hyetographs[0].data.series[0].intensity_mm_h).toBe(20);
    expect(parsed.elements[2]).toMatchObject({ routing: { k: { unit: "hours" } } });
    expect(parsed.scenarios[0].overrides[0].loss).toMatchObject({ curveNumber: 90 });
  });

  it("accepts empty scenarios, K in minutes and fractional time steps", () => {
    const input = validCase();
    input.scenarios = [];
    input.elements[2].routing!.k.unit = "minutes";
    input.control.end = "2026-01-01T13:00:00.0012Z";
    input.control.timeStepMinutes = 0.00001;
    expect(parseHydroCase(input).scenarios).toEqual([]);
  });

  it.each<[string, HydroCaseRangeError["code"], string, (input: ReturnType<typeof validCase>) => unknown]>([
    ["malformed JSON", "CASE_JSON", "$", () => "{"],
    ["non-object case", "CASE_OBJECT", "$", () => []],
    ["wrong kind", "CASE_KIND", "kind", (c) => ({ ...c, kind: "hydrology" })],
    ["wrong version", "CASE_VERSION", "version", (c) => ({ ...c, version: 1 })],
    ["blank name", "CASE_STRING", "name", (c) => ({ ...c, name: " " })],
    ["blank provenance", "CASE_STRING", "provenance", (c) => ({ ...c, provenance: "" })],
    ["unknown root key", "CASE_UNKNOWN_KEY", "extra", (c) => ({ ...c, extra: true })],
    ["invalid control object", "CASE_OBJECT", "control", (c) => ({ ...c, control: null })],
    ["missing offset", "CASE_DATETIME", "control.start", (c) => ({ ...c, control: { ...c.control, start: "2026-01-01T10:00:00" } })],
    ["invalid date", "CASE_DATETIME", "control.end", (c) => ({ ...c, control: { ...c.control, end: "2026-02-30T10:00:00Z" } })],
    ["non-increasing period", "CASE_TIME_ORDER", "control.end", (c) => ({ ...c, control: { ...c.control, end: "2026-01-01T13:00:00Z" } })],
    ["zero step", "CASE_POSITIVE", "control.timeStepMinutes", (c) => ({ ...c, control: { ...c.control, timeStepMinutes: 0 } })],
    ["fractional step count", "CASE_TIME_STEPS", "control.timeStepMinutes", (c) => ({ ...c, control: { ...c.control, timeStepMinutes: 7 } })],
    ["invalid hyetograph array", "CASE_ARRAY", "hyetographs", (c) => ({ ...c, hyetographs: null })],
    ["duplicate hyetograph ID", "CASE_DUPLICATE_ID", "hyetographs[1].id", (c) => ({ ...c, hyetographs: [c.hyetographs[0], c.hyetographs[0]] })],
    ["blank hyetograph ID", "CASE_STRING", "hyetographs[0].id", (c) => {
      c.hyetographs[0].id = "";
      return c;
    }],
    ["blank hyetograph name", "CASE_STRING", "hyetographs[0].name", (c) => {
      c.hyetographs[0].name = "";
      return c;
    }],
    ["missing subbasin", "CASE_SUBBASIN", "elements", (c) => ({ ...c, elements: c.elements.slice(4) })],
    ["missing outlet", "CASE_OUTLET", "elements", (c) => ({ ...c, elements: c.elements.slice(0, 4) })],
    ["second outlet", "CASE_OUTLET", "elements[5].kind", (c) => ({ ...c, elements: [...c.elements, { ...c.elements[4], id: "outlet-2" }] })],
    ["unknown element kind", "CASE_CHOICE", "elements[4].kind", (c) => ({ ...c, elements: [...c.elements.slice(0, 4), { ...c.elements[4], kind: "other" }] })],
    ["outlet downstream", "CASE_UNKNOWN_KEY", "elements[4].downstream", (c) => {
      c.elements[4].downstream = "reach";
      return c;
    }],
    ["duplicate element ID", "CASE_DUPLICATE_ID", "elements[4].id", (c) => {
      c.elements[4].id = "reach";
      return c;
    }],
    ["blank element name", "CASE_STRING", "elements[0].name", (c) => {
      c.elements[0].name = "";
      return c;
    }],
    ["blank element ID", "CASE_STRING", "elements[0].id", (c) => {
      c.elements[0].id = "";
      return c;
    }],
    ["non-finite area", "CASE_FINITE", "elements[0].areaKm2", (c) => {
      c.elements[0].areaKm2 = Infinity;
      return c;
    }],
    ["nonpositive area", "CASE_POSITIVE", "elements[0].areaKm2", (c) => {
      c.elements[0].areaKm2 = 0;
      return c;
    }],
    ["unknown rain", "CASE_REFERENCE", "elements[0].hyetograph", (c) => {
      c.elements[0].hyetograph = "missing";
      return c;
    }],
    ["missing downstream target", "CASE_REFERENCE", "elements[0].downstream", (c) => {
      c.elements[0].downstream = "missing";
      return c;
    }],
    ["self reference", "CASE_CYCLE", "elements[2].downstream", (c) => {
      c.elements[2].downstream = "reach";
      return c;
    }],
    ["downstream subbasin", "CASE_DOWNSTREAM", "elements[0].downstream", (c) => {
      c.elements[0].downstream = "lower";
      return c;
    }],
    ["downstream cycle", "CASE_CYCLE", "elements[3].downstream", (c) => {
      c.elements[3].downstream = "reach";
      return c;
    }],
    ["orphan reach", "CASE_ORPHAN", "elements[2].id", (c) => {
      c.elements[0].downstream = "junction";
      return c;
    }],
    ["orphan junction", "CASE_ORPHAN", "elements[3].id", (c) => {
      c.elements[1].downstream = "outlet";
      c.elements[2].downstream = "outlet";
      return c;
    }],
    ["unknown loss method", "CASE_CHOICE", "elements[0].loss.method", (c) => {
      c.elements[0].loss!.method = "other";
      return c;
    }],
    ["CN below range", "CASE_POSITIVE", "elements[0].loss.curveNumber", (c) => {
      c.elements[0].loss!.curveNumber = 0;
      return c;
    }],
    ["CN above range", "CASE_RANGE", "elements[0].loss.curveNumber", (c) => {
      c.elements[0].loss!.curveNumber = 101;
      return c;
    }],
    ["negative abstraction ratio", "CASE_NONNEGATIVE", "scenarios[0].overrides[0].loss.initialAbstractionRatio", (c) => {
      c.scenarios[0].overrides[0].loss!.initialAbstractionRatio = -1;
      return c;
    }],
    ["negative initial loss", "CASE_NONNEGATIVE", "elements[1].loss.initialLossMm", (c) => {
      c.elements[1].loss!.initialLossMm = -1;
      return c;
    }],
    ["negative constant rate", "CASE_NONNEGATIVE", "elements[1].loss.constantRateMmH", (c) => {
      c.elements[1].loss!.constantRateMmH = -1;
      return c;
    }],
    ["unknown transform method", "CASE_CHOICE", "elements[0].transform.method", (c) => {
      c.elements[0].transform!.method = "other";
      return c;
    }],
    ["nonpositive concentration time", "CASE_POSITIVE", "elements[0].transform.timeOfConcentrationMinutes", (c) => {
      c.elements[0].transform!.timeOfConcentrationMinutes = 0;
      return c;
    }],
    ["nonpositive lag ratio", "CASE_POSITIVE", "scenarios[0].overrides[0].transform.lagRatio", (c) => {
      c.scenarios[0].overrides[0].transform!.lagRatio = 0;
      return c;
    }],
    ["nonpositive storage coefficient", "CASE_POSITIVE", "elements[1].transform.storageCoefficientMinutes", (c) => {
      c.elements[1].transform!.storageCoefficientMinutes = 0;
      return c;
    }],
    ["unknown baseflow method", "CASE_CHOICE", "elements[0].baseflow.method", (c) => {
      c.elements[0].baseflow!.method = "other";
      return c;
    }],
    ["field for another variant", "CASE_UNKNOWN_KEY", "elements[0].baseflow.dischargeM3s", (c) => {
      c.elements[0].baseflow!.dischargeM3s = 1;
      return c;
    }],
    ["negative baseflow", "CASE_NONNEGATIVE", "elements[1].baseflow.dischargeM3s", (c) => {
      c.elements[1].baseflow!.dischargeM3s = -1;
      return c;
    }],
    ["unknown routing method", "CASE_CHOICE", "elements[2].routing.method", (c) => {
      c.elements[2].routing!.method = "other";
      return c;
    }],
    ["negative routing lag", "CASE_NONNEGATIVE", "scenarios[0].overrides[1].routing.lagMinutes", (c) => {
      c.scenarios[0].overrides[1].routing!.lagMinutes = -1;
      return c;
    }],
    ["missing K unit", "CASE_REQUIRED", "elements[2].routing.k.unit", (c) => {
      Object.assign(c.elements[2].routing!, { k: { value: 1 } });
      return c;
    }],
    ["invalid K unit", "CASE_CHOICE", "elements[2].routing.k.unit", (c) => {
      c.elements[2].routing!.k.unit = "seconds";
      return c;
    }],
    ["nonpositive K", "CASE_POSITIVE", "elements[2].routing.k.value", (c) => {
      c.elements[2].routing!.k.value = 0;
      return c;
    }],
    ["X below range", "CASE_NONNEGATIVE", "elements[2].routing.x", (c) => {
      c.elements[2].routing!.x = -0.1;
      return c;
    }],
    ["X above range", "CASE_RANGE", "elements[2].routing.x", (c) => {
      c.elements[2].routing!.x = 0.51;
      return c;
    }],
    ["fractional subreaches", "CASE_INTEGER", "elements[2].routing.subreaches", (c) => {
      c.elements[2].routing!.subreaches = 1.5;
      return c;
    }],
    ["zero subreaches", "CASE_POSITIVE", "elements[2].routing.subreaches", (c) => {
      c.elements[2].routing!.subreaches = 0;
      return c;
    }],
    ["duplicate scenario", "CASE_DUPLICATE_ID", "scenarios[1].id", (c) => ({ ...c, scenarios: [c.scenarios[0], c.scenarios[0]] })],
    ["blank scenario ID", "CASE_STRING", "scenarios[0].id", (c) => {
      c.scenarios[0].id = "";
      return c;
    }],
    ["blank scenario name", "CASE_STRING", "scenarios[0].name", (c) => {
      c.scenarios[0].name = "";
      return c;
    }],
    ["unknown override element", "CASE_REFERENCE", "scenarios[0].overrides[0].element", (c) => {
      c.scenarios[0].overrides[0].element = "missing";
      return c;
    }],
    ["duplicate override element", "CASE_DUPLICATE_OVERRIDE", "scenarios[0].overrides[1].element", (c) => {
      c.scenarios[0].overrides[1] = c.scenarios[0].overrides[0];
      return c;
    }],
    ["unknown override key", "CASE_UNKNOWN_KEY", "scenarios[0].overrides[0].areaKm2", (c) => {
      Object.assign(c.scenarios[0].overrides[0], { areaKm2: 5 });
      return c;
    }],
    ["wrong override for reach", "CASE_OVERRIDE_KIND", "scenarios[0].overrides[0].loss", (c) => {
      c.scenarios[0].overrides[0].element = "reach";
      return c;
    }],
    ["wrong override for subbasin", "CASE_OVERRIDE_KIND", "scenarios[0].overrides[1].routing", (c) => {
      c.scenarios[0].overrides[1].element = "lower";
      return c;
    }],
    ["wrong override for outlet", "CASE_OVERRIDE_KIND", "scenarios[0].overrides[1].routing", (c) => {
      c.scenarios[0].overrides[1].element = "outlet";
      return c;
    }],
    ["empty override", "CASE_REQUIRED", "scenarios[0].overrides[0]", (c) => ({
      ...c, scenarios: [{ ...c.scenarios[0], overrides: [{ element: "upper" }] }],
    })],
    ["partial override block", "CASE_FINITE", "scenarios[0].overrides[0].loss.curveNumber", (c) => {
      Object.assign(c.scenarios[0].overrides[0], { loss: { method: "scs-cn" } });
      return c;
    }],
    ["unknown override rain", "CASE_REFERENCE", "scenarios[0].overrides[0].hyetograph", (c) => {
      c.scenarios[0].overrides[0].hyetograph = "missing";
      return c;
    }],
  ])("rejects %s", (_label, code, path, change) => {
    reject(change(validCase()), code, path);
  });

  it("preserves nested hyetograph errors with their case path", () => {
    const input = validCase();
    input.hyetographs[0].data.series[0].t_s = 1;
    expect(reject(input, "CASE_HYETOGRAPH", "hyetographs[0].data.series[0].t_s").message)
      .toBe("hyetographs[0].data.series[0].t_s must be zero");
    input.hyetographs[0].data.series[0].t_s = 0;
    Object.assign(input.hyetographs[0].data.series[0], { "extra field": true });
    expect(reject(input, "CASE_UNKNOWN_KEY", "hyetographs[0].data.series[0].extra field").message)
      .toBe("hyetographs[0].data.series[0].extra field is unknown");
  });
});
