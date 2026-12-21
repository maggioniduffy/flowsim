import { parseHydroCase, type HydroCaseV0, type HydroElement } from "../../hydro";
import type { Language } from "../i18n";
import { hydroStrings } from "../hydrology-i18n";

export const methods = {
  loss: {
    "scs-cn": ["curveNumber", "initialAbstractionRatio"],
    "initial-constant": ["initialLossMm", "constantRateMmH"],
  },
  transform: {
    "scs-uh": ["timeOfConcentrationMinutes", "lagRatio"],
    clark: ["timeOfConcentrationMinutes", "storageCoefficientMinutes"],
  },
  baseflow: { none: [], constant: ["dischargeM3s"] },
  routing: { lag: ["lagMinutes"], muskingum: ["kValue", "kUnit", "x", "subreaches"] },
} as const;

export type MethodBlock = keyof typeof methods;
export type BlockKey = MethodBlock | "hyetograph";
export type Method = {
  [K in MethodBlock]: keyof typeof methods[K];
}[MethodBlock];
export type Parameter = {
  [K in MethodBlock]: (typeof methods[K])[keyof typeof methods[K]] extends readonly (infer P)[] ? P : never;
}[MethodBlock];

export interface BlockDraft {
  method: Method | "";
  values: Partial<Record<Parameter, string>>;
}

interface NamedDraft { id: string; name: string }
export interface ElementDraft extends NamedDraft {
  kind: HydroElement["kind"];
  downstream: string;
  areaKm2: string;
  hyetograph: string;
  loss: BlockDraft;
  transform: BlockDraft;
  baseflow: BlockDraft;
  routing: BlockDraft;
}

export interface RainDraft extends NamedDraft {
  source: string;
  period: string;
  returnPeriodYears: string;
  verified: boolean;
  durationS: string;
  mode: "intensity" | "depth";
  series: { t_s: string; amount: string }[];
}

export type OverrideDraft = { element: string; hyetograph?: string } & Partial<Record<MethodBlock, BlockDraft>>;
export interface ScenarioDraft extends NamedDraft { overrides: OverrideDraft[] }
export interface HydroDraft {
  name: string;
  provenance: string;
  control: { start: string; end: string; timeStepMinutes: string };
  elements: ElementDraft[];
  hyetographs: RainDraft[];
  scenarios: ScenarioDraft[];
}

export function emptyElement(id: string, kind: ElementDraft["kind"]): ElementDraft {
  return {
    id, kind, name: "", downstream: "", areaKm2: "", hyetograph: "",
    loss: { method: "", values: {} }, transform: { method: "", values: {} },
    baseflow: { method: "", values: {} }, routing: { method: "", values: {} },
  };
}

export function emptyRain(id: string): RainDraft {
  return {
    id, name: "", source: "", period: "", returnPeriodYears: "", verified: false, durationS: "",
    mode: "intensity", series: [{ t_s: "", amount: "" }],
  };
}

export function parameters(block: MethodBlock, method: BlockDraft["method"]): readonly Parameter[] {
  const options: Readonly<Partial<Record<Method, readonly Parameter[]>>> = methods[block];
  return method ? options[method] ?? [] : [];
}

type CaseBlock = Exclude<NonNullable<HydroCaseV0["scenarios"][number]["overrides"][number][BlockKey]>, string>;

function blockDraft(block: CaseBlock): BlockDraft {
  const { method } = block;
  const values = Object.fromEntries(Object.entries(block)
    .filter(([key]) => key !== "method" && key !== "k")
    .map(([key, value]) => [key, String(value)]));
  if (method === "muskingum") Object.assign(values, { kValue: String(block.k.value), kUnit: block.k.unit });
  return { method, values };
}

export function hydroDraft(input?: HydroCaseV0): HydroDraft {
  if (!input) return {
    name: "", provenance: "", control: { start: "", end: "", timeStepMinutes: "" },
    elements: [], hyetographs: [], scenarios: [],
  };
  const { name, provenance, control, elements, hyetographs, scenarios } = input;
  return {
    name, provenance, control: { ...control, timeStepMinutes: String(control.timeStepMinutes) },
    elements: elements.map((item) => {
      const draft = emptyElement(item.id, item.kind);
      draft.name = item.name;
      if (item.kind !== "outlet") draft.downstream = item.downstream;
      if (item.kind === "reach") draft.routing = blockDraft(item.routing);
      if (item.kind === "subbasin") Object.assign(draft, {
        areaKm2: String(item.areaKm2), hyetograph: item.hyetograph, loss: blockDraft(item.loss),
        transform: blockDraft(item.transform), baseflow: blockDraft(item.baseflow),
      });
      return draft;
    }),
    hyetographs: hyetographs.map(({ id, name, data }) => ({
      id, name, source: data.source, period: data.period, verified: data.verified, mode: "intensity",
      durationS: String(data.durationS), returnPeriodYears: data.returnPeriodYears?.toString() ?? "",
      series: data.series.map(({ t_s, intensity_mm_h }) => ({ t_s: String(t_s), amount: String(intensity_mm_h) })),
    })),
    scenarios: scenarios.map(({ id, name, overrides }) => ({
      id, name, overrides: overrides.map(({ element, hyetograph, ...blocks }) => ({
        element, ...(hyetograph !== undefined && { hyetograph }),
        ...Object.fromEntries(Object.entries(blocks).map(([key, block]) => [key, blockDraft(block)])),
      })),
    })),
  };
}

function numeric(value: string | undefined): number {
  const text = value?.trim() ?? "";
  return /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text)
    ? Number(text.replace(",", ".")) : NaN;
}

function blockInput(key: MethodBlock, draft: BlockDraft): unknown {
  const { method, values } = draft;
  const fields = parameters(key, method).filter(p => p !== "kValue" && p !== "kUnit");
  return {
    method, ...Object.fromEntries(fields.map(p => [p, numeric(values[p])])),
    ...(method === "muskingum" && { k: { value: numeric(values.kValue), unit: values.kUnit || undefined } }),
  };
}

function blockSeconds(rain: RainDraft, index: number): number {
  return numeric(rain.series[index + 1]?.t_s ?? rain.durationS) - numeric(rain.series[index].t_s);
}

/** Convert the displayed values only when all required block lengths are known. */
export function setRainMode(rain: RainDraft, mode: RainDraft["mode"]): boolean {
  if (rain.mode === mode) return true;
  if (rain.series.some(({ amount }, i) => amount.trim()
    && (!Number.isFinite(numeric(amount)) || !(blockSeconds(rain, i) > 0)))) return false;
  const amounts = rain.series.map(({ amount }, i) => {
    if (!amount.trim()) return amount;
    const hours = blockSeconds(rain, i) / 3600;
    return String(mode === "depth" ? numeric(amount) * hours : numeric(amount) / hours);
  });
  if (amounts.some((amount) => amount.trim() && !Number.isFinite(numeric(amount)))) return false;
  rain.series.forEach((entry, i) => { entry.amount = amounts[i]; });
  rain.mode = mode;
  return true;
}

export function draftInput(draft: HydroDraft): unknown {
  return {
    kind: "event-hydrology", version: 0, name: draft.name, provenance: draft.provenance,
    control: { ...draft.control, timeStepMinutes: numeric(draft.control.timeStepMinutes) },
    elements: draft.elements.map((item) => ({
      id: item.id, name: item.name, kind: item.kind,
      ...(item.kind !== "outlet" && { downstream: item.downstream }),
      ...(item.kind === "reach" && { routing: blockInput("routing", item.routing) }),
      ...(item.kind === "subbasin" && {
        areaKm2: numeric(item.areaKm2), hyetograph: item.hyetograph, loss: blockInput("loss", item.loss),
        transform: blockInput("transform", item.transform), baseflow: blockInput("baseflow", item.baseflow),
      }),
    })),
    hyetographs: draft.hyetographs.map(rain => ({
      id: rain.id, name: rain.name, data: {
        version: 0, source: rain.source, period: rain.period, verified: rain.verified, durationS: numeric(rain.durationS),
        returnPeriodYears: rain.returnPeriodYears.trim() ? numeric(rain.returnPeriodYears) : null,
        series: rain.series.map(({ t_s, amount }, i) => ({
          t_s: numeric(t_s), intensity_mm_h: rain.mode === "depth" && blockSeconds(rain, i) > 0
            ? numeric(amount) / (blockSeconds(rain, i) / 3600) : numeric(amount),
        })),
      },
    })),
    scenarios: draft.scenarios.map(({ id, name, overrides }) => ({
      id, name, overrides: overrides.map(({ element, hyetograph, ...blocks }) => ({
        element, ...(hyetograph !== undefined && { hyetograph }),
        ...Object.fromEntries((Object.keys(blocks) as MethodBlock[])
          .map(key => [key, blockInput(key, blocks[key]!) ])),
      })),
    })),
  };
}

/** Topological order, including unfinished or cyclic portions of a draft. */
export function flowOrder(elements: readonly ElementDraft[]): ElementDraft[] {
  const incoming = new Map(elements.map(({ id }) => [id, 0]));
  const byId = new Map(elements.map(item => [item.id, item]));
  for (const { downstream } of elements) {
    if (incoming.has(downstream)) incoming.set(downstream, incoming.get(downstream)! + 1);
  }
  const order = elements.filter(({ id }) => incoming.get(id) === 0 && byId.get(id)?.kind !== "outlet");
  const outlets = elements.filter(({ id, kind }) => kind === "outlet" && incoming.get(id) === 0);
  order.push(...outlets);
  for (const { downstream } of order) {
    const count = incoming.get(downstream);
    if (count === undefined) continue;
    incoming.set(downstream, count - 1);
    if (count === 1) order.push(byId.get(downstream)!);
  }
  const seen = new Set(order.map(({ id }) => id));
  return [...order.filter(({ kind }) => kind !== "outlet"),
    ...elements.filter(({ id, kind }) => !seen.has(id) && kind !== "outlet"),
    ...elements.filter(({ kind }) => kind === "outlet")];
}

export function removalReferences(draft: HydroDraft, id: string, rain = false): (ElementDraft | ScenarioDraft)[] {
  const elements = draft.elements.filter(item => rain ? item.hyetograph === id : item.downstream === id);
  const scenarios = draft.scenarios.filter(item => item.overrides.some(
    override => rain ? override.hyetograph === id : override.element === id));
  return [...elements, ...scenarios];
}

export function syntheticCase(language: Language): HydroCaseV0 {
  const t = hydroStrings[language];
  return parseHydroCase({
    kind: "event-hydrology", version: 0, name: t.synthetic, provenance: t.synthetic,
    control: { start: "2026-01-01T00:00:00-03:00", end: "2026-01-01T04:00:00-03:00", timeStepMinutes: 5 },
    hyetographs: [{ id: "storm", name: t.exampleRain, data: {
      version: 0, source: t.synthetic, period: "", returnPeriodYears: null, verified: false,
      durationS: 3600, series: [{ t_s: 0, intensity_mm_h: 12 }, { t_s: 1200, intensity_mm_h: 48 },
        { t_s: 2400, intensity_mm_h: 20 }],
    } }],
    elements: [
      { id: "basin", name: t.exampleBasin, kind: "subbasin", downstream: "reach", areaKm2: 2, hyetograph: "storm",
        loss: { method: "initial-constant", initialLossMm: 4, constantRateMmH: 5 },
        transform: { method: "clark", timeOfConcentrationMinutes: 25, storageCoefficientMinutes: 18 },
        baseflow: { method: "none" } },
      { id: "reach", name: t.reach, kind: "reach", downstream: "outlet", routing: { method: "lag", lagMinutes: 10 } },
      { id: "outlet", name: t.outlet, kind: "outlet" },
    ],
    scenarios: [{ id: "greater-loss", name: t.exampleScenario, overrides: [
      { element: "basin", loss: { method: "initial-constant", initialLossMm: 8, constantRateMmH: 9 } },
    ] }],
  });
}
