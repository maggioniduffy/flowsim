import { svgNode } from "./svg";
import { element } from "../dom";
import type { Language } from "../i18n";
import { niceTicks } from "./axis";
import { plotReadout } from "./readout";

type Point = [number, number];
type Series = { name: string; values: Point[]; style: "bed" | "max" | "surface" | "water" };
export type PlotOptions = {
  title: string;
  xLabel: string;
  yLabel: string;
  language: Language;
  series: readonly Series[];
  cursorX?: number;
};

const extent = 1000;

export function plotTicks(ticks: number[], axis: "x" | "y", language: Language, channel = false,
  format?: Intl.NumberFormat): HTMLElement {
  const labels = element("div", undefined, `plot-${axis}-ticks`);
  const span = ticks[ticks.length - 1] - ticks[0];
  const step = span / (ticks.length - 1);
  const fractionDigits = Number.isFinite(step) && step > 0 ? Math.max(0, -Math.floor(Math.log10(step))) : 0;
  format ??= new Intl.NumberFormat(language, fractionDigits > 6
    ? { notation: "scientific", maximumSignificantDigits: 8 } : { maximumFractionDigits: fractionDigits });
  const tickClass = channel ? "plot-tick channel-tick num" : "plot-tick num";
  let longest = "";
  for (const [index, value] of ticks.entries()) {
    const text = format.format(value);
    const tick = element("span", text, tickClass);
    const fraction = index / (ticks.length - 1);
    tick.style.setProperty("--tick-position", `${100 * (axis === "y" ? 1 - fraction : fraction)}%`);
    if (text.length > longest.length) longest = text;
    labels.append(tick);
  }
  if (axis === "y") labels.append(element("span", longest, "plot-tick-width num"));
  return labels;
}

/** Stretch the SVG plot while the surrounding HTML axis labels keep their CSS type size. */
export function plotChart(
  { title, xLabel, yLabel, language, series, cursorX }: PlotOptions,
  variant: "channel" | "viewer",
): HTMLElement {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const { values } of series) {
    for (const [x, y] of values) {
      if (Number.isFinite(x)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
      if (Number.isFinite(y)) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
  }
  const xTicks = niceTicks(minX, maxX);
  const yTicks = niceTicks(minY, maxY);
  const scaled = (value: number, ticks: number[]) => {
    const low = ticks[0];
    const high = ticks[ticks.length - 1];
    const span = high - low;
    return Number.isFinite(span) ? (value - low) / (span || 1) * extent
      : (value / extent - low / extent) / (high / extent - low / extent) * extent;
  };
  const x = (value: number) => scaled(value, xTicks);
  const y = (value: number) => extent - scaled(value, yTicks);

  const figure = element("figure", undefined, `line-chart ${variant}-chart`);
  const caption = element("figcaption");
  caption.append(element("strong", title));
  const channel = variant === "channel";
  const showLegend = channel || series.length > 1;
  const swatchClass = channel ? "plot-swatch channel-chart-swatch" : "plot-swatch";
  for (const { name, style } of showLegend ? series : []) {
    const key = element("span", undefined, "chart-key");
    const swatch = svgNode("svg", { class: swatchClass, viewBox: "0 0 20 8", "aria-hidden": "true" });
    swatch.append(style === "bed"
      ? svgNode("rect", { class: style, x: 1, y: 1, width: 18, height: 6 })
      : svgNode("line", { class: style, x1: 1, y1: 4, x2: 19, y2: 4, "vector-effect": "non-scaling-stroke" }));
    key.append(swatch, element("span", name));
    caption.append(key);
  }

  const plot = element("div", undefined, "plot-axes");
  plot.setAttribute("role", "img");
  const names = series.map(({ name }) => name).join(", ");
  plot.setAttribute("aria-label", channel
    ? `${yLabel} · ${xLabel} · ${names}` : showLegend ? `${title}. ${names}.` : title);
  const viewBox = [0, 0, extent, extent] as const;
  const svg = svgNode("svg", { viewBox: viewBox.join(" "), preserveAspectRatio: "none", "aria-hidden": "true" });
  for (const tick of yTicks) {
    svg.append(svgNode("line", { x1: 0, x2: extent, y1: y(tick), y2: y(tick), "vector-effect": "non-scaling-stroke" }));
  }
  for (const { values, style } of series) {
    let segment: Point[] = [];
    const flush = () => {
      if (!segment.length) return;
      const points = segment.map(([a, b]) => `${x(a).toFixed(2)},${y(b).toFixed(2)}`).join(" ");
      if (style === "bed") {
        svg.append(svgNode("polygon", {
          class: style, points: `${x(segment[0][0])},${extent} ${points} ${x(segment[segment.length - 1][0])},${extent}`,
        }));
      }
      svg.append(svgNode("polyline", { class: style, points, "vector-effect": "non-scaling-stroke" }));
      segment = [];
    };
    for (const point of values) {
      if (Number.isFinite(point[0]) && Number.isFinite(point[1])) segment.push(point);
      else flush();
    }
    flush();
  }
  if (cursorX !== undefined && Number.isFinite(cursorX)) {
    const marker = x(cursorX);
    const attributes = { x1: marker, x2: marker, y1: 0, y2: extent, "vector-effect": "non-scaling-stroke" };
    if (!channel) svg.append(svgNode("line", { ...attributes, class: "cursor-casing" }));
    svg.append(svgNode("line", { ...attributes, class: "cursor" }));
  }

  const axisTitleClass = channel ? "plot-axis-title channel-axis-title" : "plot-axis-title";
  if (channel || yLabel !== title) plot.append(element("span", yLabel, `${axisTitleClass} plot-axis-y`));
  plot.append(plotTicks(yTicks, "y", language, channel),
    svg, plotTicks(xTicks, "x", language, channel), element("span", xLabel, `${axisTitleClass} plot-axis-x`));
  figure.append(caption, plot, plotReadout(plot, svg, { language, xLabel, yLabel, series, x, viewBox }));
  return figure;
}
