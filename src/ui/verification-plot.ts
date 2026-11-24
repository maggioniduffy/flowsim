import type { Profile } from "../../verification/types";
import { element } from "./dom";
import type { Language } from "./i18n";
import { verificationStrings } from "./verification-i18n";

const svgNamespace = "http://www.w3.org/2000/svg";

function svgNode<K extends keyof SVGElementTagNameMap>(
  name: K,
  attributes: Record<string, string | number>,
  text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(svgNamespace, name);
  for (const [key, value] of Object.entries(attributes)) {
    node.setAttribute(key, String(value));
  }
  if (text !== undefined) node.textContent = text;
  return node;
}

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

  const width = 420;
  const height = 220;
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
  const plot = svgNode("svg", {
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-label": `${yLabel}. ${xLabel}. ${t.numeric}, ${t.analytic}.`,
  });

  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4;
    const axisY = originY + extentY * ratio;
    plot.append(
      svgNode("line", { x1: originX, x2: originX + extentX, y1: axisY, y2: axisY }),
      svgNode(
        "text",
        { x: originX - 7, y: axisY + 4, "text-anchor": "end" },
        format.format(top - (top - bottom) * ratio),
      ),
      svgNode(
        "text",
        { x: originX + extentX * ratio, y: originY + extentY + 16, "text-anchor": "middle" },
        format.format(minX + (maxX - minX) * ratio),
      ),
    );
  }
  plot.append(svgNode("text", {
    x: originX + extentX / 2,
    y: height - 6,
    "text-anchor": "middle",
  }, xLabel));

  for (const [kind, values] of [["numeric", profile.numeric], ["analytic", profile.analytic]] as const) {
    plot.append(svgNode("polyline", {
      class: kind,
      points: values.map((depth, index) => `${x(profile.x[index]).toFixed(2)},${y(depth).toFixed(2)}`).join(" "),
      "vector-effect": "non-scaling-stroke",
    }));
  }
  figure.append(plot);
  return figure;
}
