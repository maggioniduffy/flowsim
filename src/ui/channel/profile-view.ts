import type { ChannelCaseResult, DirectStepRow, ProfileFlag, ProfileRow } from "../../channel";
import { channelProfileChart } from "./profile-chart";
import { element } from "../dom";
import { channelStrings, type Language } from "../i18n";

const stationColumns = [
  "chainage", "discharge", "minBedElevation", "waterSurface", "criticalWaterSurface", "energyElevation",
  "frictionSlope", "channelVelocity", "flowArea", "topWidth", "channelFroude",
] as const;

const worksheetColumns = [
  ["depth", "depth"], ["area", "flowArea"], ["hydraulicRadius", "hydraulicRadius"],
  ["velocity", "channelVelocity"], ["specificEnergy", "specificEnergy"], ["frictionSlope", "frictionSlope"],
  ["meanFrictionSlope", "meanFrictionSlope"], ["deltaX", "deltaX"], ["cumulativeX", "cumulativeX"],
] as const;

function table(title: string, headers: readonly string[], numericColumns: number) {
  const region = element("div", undefined, "table-scroll channel-table");
  region.tabIndex = 0;
  region.setAttribute("role", "region");
  region.setAttribute("aria-label", title);
  const grid = element("table");
  grid.setAttribute("aria-label", title);
  const heading = grid.createTHead().insertRow();
  for (const [index, label] of headers.entries()) {
    const header = element("th", label, index < numericColumns ? "channel-numeric-heading" : undefined);
    header.scope = "col";
    heading.append(header);
  }
  const body = grid.createTBody();
  region.append(grid);
  return { region, body };
}

function numericCell(value: number | null, language: Language, fractionDigits = 3): HTMLTableCellElement {
  const numeric = typeof value === "number" && Number.isFinite(value);
  const formatted = numeric ? numberFormatter(language, fractionDigits).format(value) : "";
  const cell = element("td", formatted, "num");
  if (!numeric) cell.setAttribute("aria-label", channelStrings[language].missingNumber);
  return cell;
}

const formatters = new Map<string, Intl.NumberFormat>();
function numberFormatter(language: Language, fractionDigits: number): Intl.NumberFormat {
  const key = `${language}-${fractionDigits}`;
  let format = formatters.get(key);
  if (!format) {
    format = new Intl.NumberFormat(language, { minimumFractionDigits: fractionDigits, maximumFractionDigits: fractionDigits });
    formatters.set(key, format);
  }
  return format;
}

type MarkerLabel = "jump" | "interiorControl";
type ProfileMarker = { label: MarkerLabel; chainage: number };

export function stationFlagLabels(flags: readonly ProfileFlag[], marker?: MarkerLabel) {
  const labels = flags.flatMap((flag) => {
    if (flag === "solved" || flag === "subdivided") return [];
    return [flag === "boundary" ? "flagBoundary" as const : flag];
  });
  return marker ? [...labels, marker] : labels;
}

function stationTable(rows: readonly ProfileRow[], language: Language, marker?: ProfileMarker): HTMLElement {
  const t = channelStrings[language];
  const { region, body } = table(t.stations, [...stationColumns.map((name) => t[name]), t.regime, t.flags], stationColumns.length);
  region.classList.add("channel-station-table");
  region.setAttribute("aria-describedby", "channel-station-scroll");
  const hint = element("p", t.stationScroll, "muted channel-station-hint");
  hint.id = "channel-station-scroll";
  for (const row of rows) {
    const line = body.insertRow();
    for (const name of stationColumns) line.append(numericCell(row[name], language, name === "frictionSlope" ? 6 : 3));
    const flags = element("td", undefined, "channel-flags");
    for (const label of stationFlagLabels(row.flags, marker?.chainage === row.chainage ? marker.label : undefined)) {
      flags.append(element("span", t[label], "channel-flag"));
    }
    line.append(element("td", t[row.regime]), flags);
  }
  const container = element("div");
  container.append(hint, region);
  return container;
}

export function worksheetTable(rows: readonly DirectStepRow[], language: Language): HTMLElement {
  const t = channelStrings[language];
  const { region, body } = table(t.worksheet, worksheetColumns.map(([, label]) => t[label]), worksheetColumns.length);
  for (const row of rows) {
    const line = body.insertRow();
    for (const [name] of worksheetColumns) {
      line.append(numericCell(row[name], language, name === "frictionSlope" || name === "meanFrictionSlope" ? 6 : 3));
    }
  }
  return region;
}

function displayProfile(result: ChannelCaseResult, language: Language) {
  const t = channelStrings[language];
  if (result.regime !== "mixed") return { rows: result.profile.rows, message: "", split: undefined, marker: undefined };
  const { profile } = result;
  if (profile.status === "unresolved") {
    return {
      rows: [...profile.supercritical.rows, ...profile.subcritical.rows], split: profile.supercritical.rows.length,
      message: `${t.mixedUnresolved} ${t[profile.reason]}`, marker: undefined,
    };
  }
  const marker: ProfileMarker = profile.status === "resolved" ? { label: "jump", chainage: profile.jump.chainage }
    : { label: "interiorControl", chainage: profile.criticalControls[0].chainage };
  return {
    rows: profile.rows, split: undefined, marker,
    message: `${t[marker.label]} · ${numberFormatter(language, 3).format(marker.chainage)} m`,
  };
}

export function profileView(result: ChannelCaseResult, language: Language): HTMLElement {
  const t = channelStrings[language];
  const { rows, message, split, marker } = displayProfile(result, language);
  const values = (column: "minBedElevation" | "waterSurface" | "criticalWaterSurface" | "energyElevation"): [number, number][] => {
    const pairs: [number, number][] = rows.map((row) => [row.chainage, row[column]]);
    if (split !== undefined) pairs.splice(split, 0, [NaN, NaN]);
    return pairs;
  };
  const chart = channelProfileChart({
    title: t.profile, xLabel: t.chainage, yLabel: t.elevation, language, cursorX: marker?.chainage,
    series: [
      { name: t.bedLine, values: values("minBedElevation"), style: "bed" },
      { name: t.criticalLine, values: values("criticalWaterSurface"), style: "max" },
      { name: t.energyLine, values: values("energyElevation"), style: "surface" },
      { name: t.waterLine, values: values("waterSurface"), style: "water" },
    ],
  });
  const view = element("div", undefined, "channel-profile-view");
  view.append(chart);
  if (message) view.append(element("p", message, "notice num"));
  view.append(element("h3", t.stations), stationTable(rows, language, marker));
  return view;
}
