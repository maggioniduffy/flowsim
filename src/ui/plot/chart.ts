import { svgNode } from "./svg";
import { element } from "../dom";
import type { Language } from "../i18n";
import { niceTicks } from "./axis";
import { plotReadout, type PlotReadoutFormat } from "./readout";

type Point = [number, number];
type Series = {
  name: string;
  values: Point[];
  style: "bed" | "max" | "surface" | "water" | "loss" | "excess" | "scenario-1" | "scenario-2" | "scenario-3";
};
export type PlotOptions = {
  title: string;
  xLabel: string;
  yLabel: string;
  language: Language;
  series: readonly Series[];
  cursorX?: number;
  timeDomain?: readonly [number, number];
  barBounds?: readonly number[];
  labelEnds?: boolean;
  readoutFormat?: PlotReadoutFormat;
  layoutSignal?: AbortSignal;
};

const extent = 1000;

export function plotTicks(ticks: number[], axis: "x" | "y", language: Language, channel = false,
  format?: Intl.NumberFormat, position?: (value: number) => number): HTMLElement {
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
    const fraction = position?.(value) ?? index / (ticks.length - 1);
    tick.style.setProperty("--tick-position", `${100 * (axis === "y" ? 1 - fraction : fraction)}%`);
    if (text.length > longest.length) longest = text;
    labels.append(tick);
  }
  if (axis === "y") labels.append(element("span", longest, "plot-tick-width num"));
  return labels;
}

function hideOverlappingEndTicks(labels: HTMLElement, signal: AbortSignal): void {
  const ticks = Array.from(labels.children);
  const end = ticks.at(-1);
  if (!end || signal.aborted) return;
  const observer = new ResizeObserver(() => {
    const edge = end.getBoundingClientRect().left;
    for (const tick of ticks.slice(1, -1)) {
      tick.classList.toggle("plot-tick-overlap", tick.getBoundingClientRect().right + 4 > edge);
    }
  });
  observer.observe(labels);
  ticks.forEach(tick => observer.observe(tick));
  signal.addEventListener("abort", () => observer.disconnect(), { once: true });
}

/** Stretch the SVG plot while the surrounding HTML axis labels keep their CSS type size. */
export function plotChart(
  { title, xLabel, yLabel, language, series, cursorX, timeDomain, barBounds, labelEnds, readoutFormat, layoutSignal }: PlotOptions,
  variant: "channel" | "viewer" | "hydro",
): HTMLElement {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const { values } of series) {
    for (const [x, y] of values) {
      if (Number.isFinite(x)) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
      if (Number.isFinite(y)) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
  }
  if (barBounds) {
    minY = 0;
    maxY = 0;
    for (let i = 0; i + 1 < barBounds.length; i++) {
      maxY = Math.max(maxY, series.reduce((total, row) => total + (row.values[i]?.[1] ?? 0), 0));
    }
    if (maxY === 0) maxY = 1;
  }
  const xTicks = timeDomain ? [timeDomain[0], ...niceTicks(...timeDomain)
    .filter(tick => tick > timeDomain[0] && tick < timeDomain[1]), timeDomain[1]] : niceTicks(minX, maxX);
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
  const showLegend = channel || Boolean(barBounds) || series.length > 1;
  const swatchClass = channel ? "plot-swatch channel-chart-swatch" : "plot-swatch";
  for (const { name, style } of showLegend ? series : []) {
    const key = element("span", undefined, "chart-key");
    const swatch = svgNode("svg", { class: swatchClass, viewBox: "0 0 20 8", "aria-hidden": "true" });
    swatch.append(style === "bed" || barBounds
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
  if (barBounds) {
    const bottoms = new Float64Array(barBounds.length - 1);
    for (const { values, style } of series) {
      const rectangles: string[] = [];
      values.forEach(([, height], i) => {
        if (!(height > 0)) return;
        const bottom = y(bottoms[i]);
        bottoms[i] += height;
        const left = x(barBounds[i]);
        const right = x(barBounds[i + 1]);
        rectangles.push(`M${left.toFixed(3)},${bottom.toFixed(3)}V${y(bottoms[i]).toFixed(3)}H${right.toFixed(3)}V${bottom.toFixed(3)}Z`);
      });
      svg.append(svgNode("path", { class: style, d: rectangles.join("") }));
    }
  }
  for (const { values, style } of barBounds ? [] : series) {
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
  if (channel || variant === "hydro" || yLabel !== title) plot.append(element("span", yLabel, `${axisTitleClass} plot-axis-y`));
  const xLabels = plotTicks(xTicks, "x", language, channel,
    timeDomain ? new Intl.NumberFormat(language, { maximumSignificantDigits: 12 }) : undefined,
    timeDomain ? value => x(value) / extent : undefined);
  if (timeDomain && layoutSignal) hideOverlappingEndTicks(xLabels, layoutSignal);
  plot.append(plotTicks(yTicks, "y", language, channel), svg, xLabels, element("span", xLabel, `${axisTitleClass} plot-axis-x`));
  if (labelEnds && series.length) {
    const ends = element("div", undefined, "plot-end-labels");
    const endValues = series.map(({ name, values, style }) => {
      const last = values.at(-1);
      return { name, style, position: last ? y(last[1]) / extent * 100 : 50 };
    }).sort((a, b) => a.position - b.position);
    const spacing = 18;
    const labels = endValues.map(({ position }, i) => Math.max(8 + i * spacing, Math.min(position, 92)));
    for (let i = 1; i < labels.length; i++) labels[i] = Math.max(labels[i], labels[i - 1] + spacing);
    for (let i = labels.length - 1; i >= 0; i--) labels[i] = Math.min(labels[i], 92 - (labels.length - 1 - i) * spacing);
    const leaders = svgNode("svg", { viewBox: viewBox.join(" "), preserveAspectRatio: "none", "aria-hidden": "true" });
    for (const [i, { name, style, position }] of endValues.entries()) {
      const label = element("span", name, "hydro-end-label");
      label.title = name;
      label.style.setProperty("--tick-position", `${labels[i]}%`);
      ends.append(label);
      leaders.append(svgNode("line", {
        class: style, x1: 0, x2: extent, y1: position * extent / 100, y2: labels[i] * extent / 100,
        "vector-effect": "non-scaling-stroke",
      }));
    }
    ends.prepend(leaders);
    plot.append(ends);
  }
  figure.append(caption, plot, plotReadout(plot, svg, { language, xLabel, yLabel, series, x, viewBox, intervalBounds: barBounds, ...readoutFormat }));
  return figure;
}
