import type { Profile } from "../../verification/types";
import { element } from "./dom";
import type { Language } from "./i18n";
import { verificationStrings } from "./verification-i18n";

import { svgNode } from "./plot/svg";
import { plotTicks } from "./plot/chart";
import { plotReadout } from "./plot/readout";

export function verificationPlot(profile: Profile, language: Language): HTMLElement {
  const t = verificationStrings[language];
  const timeSeries = profile.axis === "time";
  const quantity = profile.quantity === "volume" ? t.volume : t.h;
  const yLabel = `${quantity} (${profile.unit})`;
  const xLabel = timeSeries ? `${t.time} (s)` : `${t.position} (m)`;
  const figure = element("figure", undefined, "profile");
  const caption = element("figcaption");
  caption.append(
    element("span", yLabel),
    element("span", t.numeric, "plot-key numeric"),
    element("span", t.analytic, "plot-key analytic"),
  );
  figure.append(caption);

  const originX = 62;
  const extentX = 336;
  const originY = 12;
  const extentY = 166;
  const maxX = profile.x[profile.x.length - 1];
  const minX = profile.x[0];
  const minY = Math.min(...profile.numeric, ...profile.analytic);
  const maxY = Math.max(...profile.numeric, ...profile.analytic);
  const range = maxY - minY || Math.max(1, Math.abs(maxY)) * 0.1;
  const top = maxY + range * 0.05;
  const bottom = minY < 0 || timeSeries ? minY - range * 0.05 : Math.max(0, minY - range * 0.05);
  const x = (value: number) => originX + extentX * (value - minX) / (maxX - minX || 1);
  const y = (value: number) => originY + extentY * (top - value) / (top - bottom);
  const format = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 });
  const plot = element("div", undefined, "plot-axes");
  plot.setAttribute("role", "img");
  plot.setAttribute("aria-label", `${yLabel}. ${xLabel}. ${t.numeric}, ${t.analytic}.`);
  const viewBox = [originX, originY, extentX, extentY] as const;
  const svg = svgNode("svg", {
    viewBox: viewBox.join(" "),
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });
  const xTicks = Array.from({ length: 5 }, (_, i) => minX + (maxX - minX) * i / 4);
  const yTicks = Array.from({ length: 5 }, (_, i) => bottom + (top - bottom) * i / 4);
  for (const tick of yTicks) {
    svg.append(svgNode("line", { x1: originX, x2: originX + extentX, y1: y(tick), y2: y(tick),
      "vector-effect": "non-scaling-stroke" }));
  }

  for (const [kind, values] of [["numeric", profile.numeric], ["analytic", profile.analytic]] as const) {
    svg.append(svgNode("polyline", {
      class: kind,
      points: values.map((depth, index) => `${x(profile.x[index]).toFixed(2)},${y(depth).toFixed(2)}`).join(" "),
      "vector-effect": "non-scaling-stroke",
    }));
  }
  const series = [
    { name: t.numeric, values: profile.x.map((value, i) => [value, profile.numeric[i]] as const) },
    { name: t.analytic, values: profile.x.map((value, i) => [value, profile.analytic[i]] as const) },
  ];
  plot.append(plotTicks(yTicks, "y", language, false, format), svg, plotTicks(xTicks, "x", language, false, format),
    element("span", xLabel, "plot-axis-title plot-axis-x"));
  figure.append(plot, plotReadout(plot, svg, { language, xLabel, yLabel, series, x, viewBox }));
  return figure;
}
