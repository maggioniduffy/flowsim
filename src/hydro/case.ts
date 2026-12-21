import { parseHyetograph, type Hyetograph } from "../core/hyetograph";

export interface HydroControl {
  readonly start: string;
  readonly end: string;
  readonly timeStepMinutes: number;
}

interface NamedEntry {
  readonly id: string;
  readonly name: string;
}

export interface HydroHyetograph extends NamedEntry {
  /** Rainfall time zero is the start of the simulation. */
  readonly data: Hyetograph;
}

export type HydroLoss =
  | { readonly method: "scs-cn"; readonly curveNumber: number; readonly initialAbstractionRatio: number }
  | { readonly method: "initial-constant"; readonly initialLossMm: number; readonly constantRateMmH: number };

export type HydroTransform =
  | { readonly method: "scs-uh"; readonly timeOfConcentrationMinutes: number; readonly lagRatio: number }
  | { readonly method: "clark"; readonly timeOfConcentrationMinutes: number; readonly storageCoefficientMinutes: number };

export type HydroBaseflow =
  | { readonly method: "none" }
  | { readonly method: "constant"; readonly dischargeM3s: number };

export type HydroRouting =
  | { readonly method: "lag"; readonly lagMinutes: number }
  | {
    readonly method: "muskingum";
    readonly k: { readonly value: number; readonly unit: "minutes" | "hours" };
    readonly x: number;
    readonly subreaches: number;
  };

export interface HydroSubbasin extends NamedEntry {
  readonly kind: "subbasin";
  readonly areaKm2: number;
  readonly downstream: string;
  readonly hyetograph: string;
  readonly loss: HydroLoss;
  readonly transform: HydroTransform;
  readonly baseflow: HydroBaseflow;
}

export interface HydroReach extends NamedEntry {
  readonly kind: "reach";
  readonly downstream: string;
  readonly routing: HydroRouting;
}

export interface HydroJunction extends NamedEntry {
  readonly kind: "junction";
  readonly downstream: string;
}

export interface HydroOutlet extends NamedEntry {
  readonly kind: "outlet";
}

export type HydroElement = HydroSubbasin | HydroReach | HydroJunction | HydroOutlet;

export interface HydroOverride {
  readonly element: string;
  readonly loss?: HydroLoss;
  readonly transform?: HydroTransform;
  readonly baseflow?: HydroBaseflow;
  readonly routing?: HydroRouting;
  readonly hyetograph?: string;
}

export interface HydroScenario extends NamedEntry {
  readonly overrides: readonly HydroOverride[];
}

export interface HydroCaseV0 {
  readonly kind: "event-hydrology";
  readonly version: 0;
  readonly name: string;
  readonly provenance: string;
  readonly control: HydroControl;
  readonly hyetographs: readonly HydroHyetograph[];
  readonly elements: readonly HydroElement[];
  readonly scenarios: readonly HydroScenario[];
}

export type HydroCaseErrorCode =
  | "CASE_JSON" | "CASE_OBJECT" | "CASE_UNKNOWN_KEY" | "CASE_KIND" | "CASE_VERSION"
  | "CASE_STRING" | "CASE_ARRAY" | "CASE_FINITE" | "CASE_POSITIVE" | "CASE_NONNEGATIVE"
  | "CASE_RANGE" | "CASE_INTEGER" | "CASE_CHOICE" | "CASE_REQUIRED" | "CASE_DATETIME"
  | "CASE_TIME_ORDER" | "CASE_TIME_STEPS" | "CASE_HYETOGRAPH" | "CASE_DUPLICATE_ID"
  | "CASE_REFERENCE" | "CASE_DOWNSTREAM" | "CASE_OUTLET" | "CASE_SUBBASIN" | "CASE_CYCLE"
  | "CASE_ORPHAN" | "CASE_DUPLICATE_OVERRIDE" | "CASE_OVERRIDE_KIND";

export class HydroCaseRangeError extends RangeError {
  constructor(readonly code: HydroCaseErrorCode, readonly path: string, message: string) {
    super(`${path} ${message}`);
  }
}

function fail(path: string, code: HydroCaseErrorCode, message: string): never {
  throw new HydroCaseRangeError(code, path, message);
}

type Obj = Record<string, unknown>;

function object(value: unknown, path: string): Obj {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(path || "$", "CASE_OBJECT", "must be an object");
  }
  return value as Obj;
}

function keys(value: Obj, path: string, allowed: readonly string[]): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(path ? `${path}.${key}` : key, "CASE_UNKNOWN_KEY", "is unknown");
  }
}

function str(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) fail(path, "CASE_STRING", "must be a non-empty string");
  return value;
}

function positive(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "CASE_FINITE", "must be finite");
  if (value <= 0) fail(path, "CASE_POSITIVE", "must be positive");
  return value;
}

function nonnegative(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "CASE_FINITE", "must be finite");
  if (value < 0) fail(path, "CASE_NONNEGATIVE", "must be nonnegative");
  return value + 0;
}

function list<T>(value: unknown, path: string, parse: (item: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) fail(path, "CASE_ARRAY", "must be an array");
  return Array.from(value, (item, index) => parse(item, `${path}[${index}]`));
}

function named(entry: Obj, path: string): NamedEntry {
  return { id: str(entry.id, `${path}.id`), name: str(entry.name, `${path}.name`) };
}

function indexById<T extends NamedEntry>(items: readonly T[], path: string): Map<string, { item: T; index: number }> {
  const entries = new Map<string, { item: T; index: number }>();
  for (const [index, item] of items.entries()) {
    if (entries.has(item.id)) fail(`${path}[${index}].id`, "CASE_DUPLICATE_ID", "must be unique");
    entries.set(item.id, { item, index });
  }
  return entries;
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

interface Instant {
  seconds: bigint;
  fraction: string;
}

function parseInstant(value: string, path: string): Instant {
  const iso = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?(Z|([+-])(\d{2})(?::?(\d{2}))?)$/.exec(value);
  if (!iso) fail(path, "CASE_DATETIME", "must be an ISO 8601 date-time with an explicit offset");
  const [, date, hour, minute, second = "00", fraction = "", , sign, offsetHour = "00", offsetMinute = "00"] = iso;
  const midnight = new Date(`${date}T00:00:00Z`);
  const endOfDay = hour === "24" && minute === "00" && second === "00" && !/[1-9]/.test(fraction);
  if (!Number.isFinite(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== date ||
      (hour > "23" && !endOfDay) || minute > "59" || second > "59" ||
      offsetHour > "23" || offsetMinute > "59") {
    fail(path, "CASE_DATETIME", "must be a valid calendar date and time with an explicit offset");
  }
  const offsetSeconds = (sign === "-" ? -1 : 1) * (Number(offsetHour) * 60 + Number(offsetMinute)) * 60;
  const seconds = midnight.getTime() / 1000 + Number(hour) * 3600 + Number(minute) * 60 + Number(second) - offsetSeconds;
  return { seconds: BigInt(seconds), fraction };
}

/** Return the number of whole time steps in a parsed control. */
export function hydroStepCount({ start, end, timeStepMinutes }: HydroControl): number {
  const from = parseInstant(start, "control.start");
  const to = parseInstant(end, "control.end");

  // Compare decimal seconds as integers at a common precision, including sub-millisecond times.
  const [mantissa, exponent = "0"] = timeStepMinutes.toString().split("e");
  const [whole, fraction = ""] = mantissa.split(".");
  const stepPlaces = fraction.length - Number(exponent);
  const places = Math.max(from.fraction.length, to.fraction.length, stepPlaces);
  const scale = 10n ** BigInt(places);
  const fromFraction = BigInt(from.fraction.padEnd(places, "0"));
  const toFraction = BigInt(to.fraction.padEnd(places, "0"));
  const duration = (to.seconds - from.seconds) * scale + toFraction - fromFraction;
  const step = BigInt(whole + fraction) * 60n * 10n ** BigInt(places - stepPlaces);
  if (duration <= 0n) fail("control.end", "CASE_TIME_ORDER", "must be after start");
  if (duration % step !== 0n) fail("control.timeStepMinutes", "CASE_TIME_STEPS", "must divide the simulation duration into whole time steps");
  return Number(duration / step);
}

function parseControl(value: unknown): HydroControl {
  const control = object(value, "control");
  keys(control, "control", ["start", "end", "timeStepMinutes"]);
  const parsed = {
    start: str(control.start, "control.start"),
    end: str(control.end, "control.end"),
    timeStepMinutes: positive(control.timeStepMinutes, "control.timeStepMinutes"),
  };
  hydroStepCount(parsed);
  return parsed;
}

function parseRain(value: unknown, path: string): HydroHyetograph {
  const entry = object(value, path);
  keys(entry, path, ["id", "name", "data"]);
  const identity = named(entry, path);
  const dataPath = `${path}.data`;
  let data: Hyetograph;
  try {
    data = parseHyetograph(entry.data);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    const unknownKey = " is unknown";
    if (error.message.endsWith(unknownKey)) {
      fail(`${dataPath}.${error.message.slice(0, -unknownKey.length)}`, "CASE_UNKNOWN_KEY", "is unknown");
    }
    // The core validator prefixes each error with its field path (or $ for the root).
    const match = /^(\S+) (.+)$/.exec(error.message);
    if (!match) fail(dataPath, "CASE_HYETOGRAPH", error.message);
    const [, field, message] = match;
    fail(field === "$" ? dataPath : `${dataPath}.${field}`, "CASE_HYETOGRAPH", message);
  }
  // Normalize signed zeros for a lossless round trip through JSON.
  const series = Array.from(data.series, (point, index) => {
    if (!point) fail(`${dataPath}.series[${index}]`, "CASE_HYETOGRAPH", "must be an object");
    if (Object.is(point.t_s, -0) || Object.is(point.intensity_mm_h, -0)) {
      return { t_s: point.t_s + 0, intensity_mm_h: point.intensity_mm_h + 0 };
    }
    return point;
  });
  return { ...identity, data: { ...data, series } };
}

function parseLoss(value: unknown, path: string): HydroLoss {
  const loss = object(value, path);
  const { method } = loss;
  if (method === "scs-cn") {
    keys(loss, path, ["method", "curveNumber", "initialAbstractionRatio"]);
    // The specification supplies the bound and default. Primary source: sin verificar.
    const curveNumber = positive(loss.curveNumber, `${path}.curveNumber`);
    if (curveNumber > 100) fail(`${path}.curveNumber`, "CASE_RANGE", "must be at most 100");
    const initialAbstractionRatio = loss.initialAbstractionRatio === undefined
      ? 0.2 : nonnegative(loss.initialAbstractionRatio, `${path}.initialAbstractionRatio`);
    return { method, curveNumber, initialAbstractionRatio };
  }
  if (method === "initial-constant") {
    keys(loss, path, ["method", "initialLossMm", "constantRateMmH"]);
    return {
      method,
      initialLossMm: nonnegative(loss.initialLossMm, `${path}.initialLossMm`),
      constantRateMmH: nonnegative(loss.constantRateMmH, `${path}.constantRateMmH`),
    };
  }
  fail(`${path}.method`, "CASE_CHOICE", "must be scs-cn or initial-constant");
}

function parseTransform(value: unknown, path: string): HydroTransform {
  const transform = object(value, path);
  const { method } = transform;
  if (method === "scs-uh") {
    keys(transform, path, ["method", "timeOfConcentrationMinutes", "lagRatio"]);
    // The specification supplies this default. Primary source: sin verificar.
    return {
      method,
      timeOfConcentrationMinutes: positive(transform.timeOfConcentrationMinutes, `${path}.timeOfConcentrationMinutes`),
      lagRatio: transform.lagRatio === undefined ? 0.6 : positive(transform.lagRatio, `${path}.lagRatio`),
    };
  }
  if (method === "clark") {
    keys(transform, path, ["method", "timeOfConcentrationMinutes", "storageCoefficientMinutes"]);
    return {
      method,
      timeOfConcentrationMinutes: positive(transform.timeOfConcentrationMinutes, `${path}.timeOfConcentrationMinutes`),
      storageCoefficientMinutes: positive(transform.storageCoefficientMinutes, `${path}.storageCoefficientMinutes`),
    };
  }
  fail(`${path}.method`, "CASE_CHOICE", "must be scs-uh or clark");
}

function parseBaseflow(value: unknown, path: string): HydroBaseflow {
  const baseflow = object(value, path);
  const { method } = baseflow;
  if (method === "none") {
    keys(baseflow, path, ["method"]);
    return { method };
  }
  if (method === "constant") {
    keys(baseflow, path, ["method", "dischargeM3s"]);
    return { method, dischargeM3s: nonnegative(baseflow.dischargeM3s, `${path}.dischargeM3s`) };
  }
  fail(`${path}.method`, "CASE_CHOICE", "must be none or constant");
}

function parseRouting(value: unknown, path: string): HydroRouting {
  const routing = object(value, path);
  const { method } = routing;
  if (method === "lag") {
    keys(routing, path, ["method", "lagMinutes"]);
    return { method, lagMinutes: nonnegative(routing.lagMinutes, `${path}.lagMinutes`) };
  }
  if (method === "muskingum") {
    keys(routing, path, ["method", "k", "x", "subreaches"]);
    const k = object(routing.k, `${path}.k`);
    keys(k, `${path}.k`, ["value", "unit"]);
    const { unit } = k;
    if (unit === undefined) fail(`${path}.k.unit`, "CASE_REQUIRED", "is required");
    if (unit !== "minutes" && unit !== "hours") fail(`${path}.k.unit`, "CASE_CHOICE", "must be minutes or hours");
    const value = positive(k.value, `${path}.k.value`);
    const x = nonnegative(routing.x, `${path}.x`);
    // The specification supplies this bound. Primary source: sin verificar.
    if (x > 0.5) fail(`${path}.x`, "CASE_RANGE", "must be at most 0.5");
    const subreaches = positive(routing.subreaches, `${path}.subreaches`);
    if (!Number.isInteger(subreaches)) fail(`${path}.subreaches`, "CASE_INTEGER", "must be an integer");
    return { method, k: { value, unit }, x, subreaches };
  }
  fail(`${path}.method`, "CASE_CHOICE", "must be lag or muskingum");
}

function rainReference(value: unknown, path: string, hyetographs: ReadonlySet<string>): string {
  const id = str(value, path);
  if (!hyetographs.has(id)) fail(path, "CASE_REFERENCE", "must reference an existing hyetograph");
  return id;
}

function parseElement(value: unknown, path: string, hyetographs: ReadonlySet<string>): HydroElement {
  const element = object(value, path);
  const { kind } = element;
  const basic = ["kind", "id", "name"];
  const identity = named(element, path);
  switch (kind) {
    case "subbasin":
      keys(element, path, [...basic, "areaKm2", "downstream", "hyetograph", "loss", "transform", "baseflow"]);
      return {
        kind, ...identity,
        areaKm2: positive(element.areaKm2, `${path}.areaKm2`),
        downstream: str(element.downstream, `${path}.downstream`),
        hyetograph: rainReference(element.hyetograph, `${path}.hyetograph`, hyetographs),
        loss: parseLoss(element.loss, `${path}.loss`),
        transform: parseTransform(element.transform, `${path}.transform`),
        baseflow: parseBaseflow(element.baseflow, `${path}.baseflow`),
      };
    case "reach":
      keys(element, path, [...basic, "downstream", "routing"]);
      return {
        kind, ...identity,
        downstream: str(element.downstream, `${path}.downstream`),
        routing: parseRouting(element.routing, `${path}.routing`),
      };
    case "junction":
      keys(element, path, [...basic, "downstream"]);
      return { kind, ...identity, downstream: str(element.downstream, `${path}.downstream`) };
    case "outlet":
      keys(element, path, basic);
      return { kind, ...identity };
    default:
      fail(`${path}.kind`, "CASE_CHOICE", "must be subbasin, reach, junction or outlet");
  }
}

type ElementIndex = ReturnType<typeof indexById<HydroElement>>;

function validateNetwork(elements: ElementIndex): void {
  let outlet: HydroOutlet | undefined;
  let hasSubbasin = false;
  for (const { item, index } of elements.values()) {
    if (item.kind === "outlet") {
      if (outlet) fail(`elements[${index}].kind`, "CASE_OUTLET", "must be the only outlet");
      outlet = item;
    }
    if (item.kind === "subbasin") hasSubbasin = true;
  }
  if (!outlet) fail("elements", "CASE_OUTLET", "must contain one outlet");
  if (!hasSubbasin) fail("elements", "CASE_SUBBASIN", "must contain at least one subbasin");

  const receiving = new Set<string>();
  for (const { item, index } of elements.values()) {
    if (item.kind === "outlet") continue;
    const path = `elements[${index}].downstream`;
    const target = elements.get(item.downstream);
    if (!target) fail(path, "CASE_REFERENCE", "must reference an existing element");
    if (target.item === item) fail(path, "CASE_CYCLE", "must not reference itself");
    if (target.item.kind === "subbasin") fail(path, "CASE_DOWNSTREAM", "must not reference a subbasin");
    receiving.add(item.downstream);
  }

  // One successor per non-outlet allows an iterative walk with each edge visited once.
  const drainsToOutlet = new Set([outlet.id]);
  for (const [id, entry] of elements) {
    let current = entry;
    const trail = new Set<string>();
    while (!drainsToOutlet.has(current.item.id) && current.item.kind !== "outlet") {
      trail.add(current.item.id);
      const next = current.item.downstream;
      if (trail.has(next)) fail(`elements[${current.index}].downstream`, "CASE_CYCLE", "closes a downstream cycle");
      current = elements.get(next)!;
    }
    for (const visited of trail) drainsToOutlet.add(visited);
    if ((entry.item.kind === "reach" || entry.item.kind === "junction") && !receiving.has(id)) {
      fail(`elements[${entry.index}].id`, "CASE_ORPHAN", "must receive inflow from another element");
    }
  }
}

const overrideBlocks = ["loss", "transform", "baseflow", "hyetograph", "routing"] as const;

function parseOverride(
  value: unknown,
  path: string,
  elements: ElementIndex,
  hyetographs: ReadonlySet<string>,
  overridden: Set<string>,
): HydroOverride {
  const override = object(value, path);
  keys(override, path, ["element", ...overrideBlocks]);
  const element = str(override.element, `${path}.element`);
  const target = elements.get(element);
  if (!target) fail(`${path}.element`, "CASE_REFERENCE", "must reference an existing element");
  if (overridden.has(element)) fail(`${path}.element`, "CASE_DUPLICATE_OVERRIDE", "must be overridden at most once per scenario");
  overridden.add(element);
  const blocks = overrideBlocks.filter((block) => Object.hasOwn(override, block));
  if (!blocks.length) fail(path, "CASE_REQUIRED", "must supply at least one override block");
  for (const block of blocks) {
    const requiredKind = block === "routing" ? "reach" : "subbasin";
    if (target.item.kind !== requiredKind) fail(`${path}.${block}`, "CASE_OVERRIDE_KIND", `can only override a ${requiredKind}`);
  }
  return {
    element,
    ...(blocks.includes("loss") && { loss: parseLoss(override.loss, `${path}.loss`) }),
    ...(blocks.includes("transform") && { transform: parseTransform(override.transform, `${path}.transform`) }),
    ...(blocks.includes("baseflow") && { baseflow: parseBaseflow(override.baseflow, `${path}.baseflow`) }),
    ...(blocks.includes("hyetograph") && { hyetograph: rainReference(override.hyetograph, `${path}.hyetograph`, hyetographs) }),
    ...(blocks.includes("routing") && { routing: parseRouting(override.routing, `${path}.routing`) }),
  };
}

function parseScenario(value: unknown, path: string, elements: ElementIndex, hyetographs: ReadonlySet<string>): HydroScenario {
  const scenario = object(value, path);
  keys(scenario, path, ["id", "name", "overrides"]);
  const overridden = new Set<string>();
  return {
    ...named(scenario, path),
    overrides: list(scenario.overrides, `${path}.overrides`,
      (entry, path) => parseOverride(entry, path, elements, hyetographs, overridden)),
  };
}

function decode(json: unknown): unknown {
  if (typeof json !== "string") return json;
  try { return JSON.parse(json) as unknown; }
  catch { fail("$", "CASE_JSON", "must be valid JSON"); }
}

/** Validate JSON text or a parsed case and return a frozen independent copy. */
export function parseHydroCase(json: unknown): HydroCaseV0 {
  const root = object(decode(json), "$");
  keys(root, "", ["kind", "version", "name", "provenance", "control", "hyetographs", "elements", "scenarios"]);
  if (root.kind !== "event-hydrology") fail("kind", "CASE_KIND", "must be event-hydrology");
  if (root.version !== 0) fail("version", "CASE_VERSION", "must be 0");
  const name = str(root.name, "name");
  const provenance = str(root.provenance, "provenance");
  const control = parseControl(root.control);
  const hyetographs = list(root.hyetographs, "hyetographs", parseRain);
  const rainIds = new Set(indexById(hyetographs, "hyetographs").keys());
  const elements = list(root.elements, "elements", (entry, path) => parseElement(entry, path, rainIds));
  const indexed = indexById(elements, "elements");
  validateNetwork(indexed);
  const scenarios = list(root.scenarios, "scenarios", (entry, path) => parseScenario(entry, path, indexed, rainIds));
  indexById(scenarios, "scenarios");
  return freeze({ kind: root.kind, version: root.version, name, provenance, control, hyetographs, elements, scenarios });
}

/** Serialize with fixed field order and all defaults written explicitly. */
export function serializeHydroCase(hydroCase: HydroCaseV0): string {
  return JSON.stringify(parseHydroCase(hydroCase), null, 2);
}
