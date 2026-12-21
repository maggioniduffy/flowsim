import { element } from "../dom";
import { chartStrings, type Language } from "../i18n";
import { svgNode } from "./svg";

export type PlotSeries = { name: string; values: readonly (readonly [number, number])[] };
export type PlotReadoutFormat = {
  formatX?: (value: number) => string;
  formatY?: (value: number) => string;
};

type ReadoutOptions = PlotReadoutFormat & {
  language: Language;
  xLabel: string;
  yLabel: string;
  series: readonly PlotSeries[];
  x: (value: number) => number;
  intervalBounds?: readonly number[];
  viewBox: readonly [number, number, number, number];
};

const restore = new WeakMap<HTMLElement, (x: number) => void>();

/** Keep keyboard focus and the selected sample when a timeline redraws a chart. */
export function restorePlotReadout(previous: HTMLElement, next: HTMLElement, focused: boolean): void {
  if (previous.dataset.sampleX !== undefined) restore.get(next)?.(Number(previous.dataset.sampleX));
  if (focused) next.focus({ preventScroll: true });
}

/** Read a plotted sample or the containing interval without interpolating. */
export function plotReadout(plot: HTMLElement, svg: SVGSVGElement,
  { language, xLabel, yLabel, series, x, viewBox, intervalBounds, formatX, formatY }: ReadoutOptions): HTMLElement {
  const readout = element("div", undefined, "chart-readout");
  readout.setAttribute("aria-live", "polite");
  readout.setAttribute("aria-atomic", "true");
  const marker = svgNode("line", { class: "sample-marker", "vector-effect": "non-scaling-stroke" });
  marker.setAttribute("visibility", "hidden");
  svg.append(marker);

  const [originX, originY, extentX, extentY] = viewBox;
  marker.setAttribute("y1", String(originY));
  marker.setAttribute("y2", String(originY + extentY));

  plot.tabIndex = 0;
  plot.setAttribute("aria-description", chartStrings[language].inspect);
  const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 8 });
  const displayX = formatX ?? ((value: number) => format.format(value));
  const displayY = formatY ?? ((value: number) => format.format(value));
  const unit = yLabel.match(/\(([^()]*)\)$/)?.[1];
  const timeUnit = intervalBounds ? xLabel.match(/ \(([^()]*)\)$/) : undefined;
  const intervalLabel = xLabel.slice(0, timeUnit?.index ?? xLabel.length);
  let index: number | undefined;
  // Index only on interaction. Most charts are shown without inspecting a sample.
  let data: { values: Map<number, number | number[]>[]; samples: number[] } | undefined;
  const getData = () => {
    if (data) return data;
    const sampleXs = new Set<number>();
    const values = series.map(({ values }) => {
      const byX = new Map<number, number | number[]>();
      for (const [a, b] of values) {
        if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
        sampleXs.add(a);
        const prior = byX.get(a);
        if (prior === undefined) byX.set(a, b);
        else if (Array.isArray(prior)) { if (!prior.includes(b)) prior.push(b); }
        else if (prior !== b) byX.set(a, [prior, b]);
      }
      return byX;
    });
    data = { values, samples: intervalBounds?.slice(0, -1) ?? [...sampleXs].sort((a, b) => a - b) };
    return data;
  };
  function show(sampleIndex: number): void {
    const { values, samples } = getData();
    const sample = samples[sampleIndex];
    if (sample === undefined || index === sampleIndex) return;
    index = sampleIndex;
    plot.dataset.sampleX = String(sample);
    const end = intervalBounds?.[sampleIndex + 1];
    const position = String(end === undefined ? x(sample) : (x(sample) + x(end)) / 2);
    marker.setAttribute("x1", position);
    marker.setAttribute("x2", position);
    marker.setAttribute("visibility", "visible");
    const sampleText = end === undefined ? `${xLabel}: ${displayX(sample)}`
      : `${intervalLabel}: ${displayX(sample)}–${displayX(end)}${timeUnit ? ` ${timeUnit[1]}` : ""}`;
    const rows = [element("span", sampleText, "num")];
    series.forEach(({ name }, i) => {
      const value = values[i].get(sample);
      const label = name.replace(/\s*\([^()]*\)$/, "");
      const text = value === undefined ? "—"
        : (Array.isArray(value) ? value : [value]).map(v => `${displayY(v)}${unit ? ` ${unit}` : ""}`).join(" / ");
      rows.push(element("span", `${label}: ${text}`, "num"));
    });
    readout.replaceChildren(...rows);
  }
  function clear(): void {
    index = undefined;
    delete plot.dataset.sampleX;
    marker.setAttribute("visibility", "hidden");
    readout.replaceChildren();
  }
  function nearest(position: number): void {
    const { samples } = getData();
    if (!samples.length) return;
    let low = 0, high = samples.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (x(samples[mid]) < position) low = mid + 1;
      else high = mid;
    }
    const closest = intervalBounds ? (low > 0 && position < x(samples[low]) ? low - 1 : low)
      : (low > 0 && position - x(samples[low - 1]) <= x(samples[low]) - position ? low - 1 : low);
    show(closest);
  }
  function readPointer(event: PointerEvent): void {
    const box = svg.getBoundingClientRect();
    if (box.width) nearest(originX + (event.clientX - box.left) / box.width * extentX);
  }
  svg.addEventListener("pointermove", event => { if (event.pointerType !== "touch") readPointer(event); });
  svg.addEventListener("pointerup", event => { if (event.pointerType === "touch") readPointer(event); });
  plot.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { key } = event;
    if (!["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(key)) return;
    if (key === "Escape" && index === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "Escape") { clear(); return; }
    const last = getData().samples.length - 1;
    if (key === "Home") show(0);
    if (key === "End") show(last);
    if (key === "ArrowLeft") show(index === undefined ? last : Math.max(0, index - 1));
    if (key === "ArrowRight") show(index === undefined ? 0 : Math.min(last, index + 1));
  });
  restore.set(plot, sample => nearest(x(sample)));
  return readout;
}
