import { element } from './dom';
import type { Language } from './i18n';

/** Create an SVG element with attributes. */
export function svgNode<K extends keyof SVGElementTagNameMap>(
  name: K, attributes: Record<string, string | number>, text?: string,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

type Series = { name: string; values: [number, number][]; style: 'water' | 'bed' | 'surface' | 'max' };
type ChartOptions = { title: string; xLabel: string; yLabel: string; series: Series[];
  cursorX?: number; language: Language };
const PLOT_TOP = 28, PLOT_BOTTOM = 178;

/** Render a labelled linear chart, preserving gaps in each series. */
export function lineChart(options: ChartOptions): HTMLElement {
  const { title, xLabel, yLabel, series, cursorX, language } = options;
  const figure = element('figure', undefined, 'line-chart');
  const caption = element('figcaption');
  caption.append(element('strong', title));
  for (const s of series) caption.append(element('span', s.name, `chart-key ${s.style}`));
  figure.append(caption);
  const svg = svgNode('svg', { viewBox: '0 0 420 220', role: 'img',
    'aria-label': `${title}. ${series.map(s => s.name).join(', ')}.` });
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of series) for (const [x, y] of s.values) {
    if (Number.isFinite(x)) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      if (Number.isFinite(y)) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    }
  }
  if (minX === Infinity) { minX = 0; maxX = 1; }
  if (minY === Infinity) { minY = 0; maxY = 1; }
  const rangeY = maxY - minY || Math.max(1, Math.abs(maxY)) * .1;
  const bottom = minY - rangeY * .05, top = maxY + rangeY * .05;
  const x = (v: number) => 62 + 336 * (v - minX) / (maxX - minX || 1);
  const y = (v: number) => PLOT_TOP + (PLOT_BOTTOM - PLOT_TOP) * (top - v) / (top - bottom);
  const fmt = new Intl.NumberFormat(language, { maximumSignificantDigits: 4 });
  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4, yy = PLOT_TOP + (PLOT_BOTTOM - PLOT_TOP) * ratio;
    svg.append(svgNode('line', { x1: 62, x2: 398, y1: yy, y2: yy }),
      svgNode('text', { x: 55, y: yy + 4, 'text-anchor': 'end' }, fmt.format(top - (top - bottom) * ratio)),
      svgNode('text', { x: 62 + 336 * ratio, y: 194, 'text-anchor': 'middle' }, fmt.format(minX + (maxX - minX) * ratio)));
  }
  svg.append(svgNode('text', { x: 230, y: 214, 'text-anchor': 'middle' }, xLabel),
    svgNode('text', { x: 8, y: 14 }, yLabel));
  for (const s of series) {
    let segment: [number, number][] = [];
    const flush = () => {
      if (!segment.length) return;
      const points = segment.map(([a, b]) => `${x(a).toFixed(2)},${y(b).toFixed(2)}`).join(' ');
      if (s.style === 'bed') svg.append(svgNode('polygon', { class: 'bed',
        points: `${x(segment[0][0])},${PLOT_BOTTOM} ${points} ${x(segment.at(-1)![0])},${PLOT_BOTTOM}` }));
      svg.append(svgNode('polyline', { class: s.style, points, 'vector-effect': 'non-scaling-stroke' }));
      segment = [];
    };
    for (const pair of s.values) {
      if (Number.isFinite(pair[0]) && Number.isFinite(pair[1])) segment.push(pair);
      else flush();
    }
    flush();
  }
  if (cursorX !== undefined && Number.isFinite(cursorX)) {
    for (const cls of ['cursor-casing', 'cursor']) svg.append(svgNode('line',
      { class: cls, x1: x(cursorX), x2: x(cursorX), y1: PLOT_TOP, y2: PLOT_BOTTOM }));
  }
  figure.append(svg);
  return figure;
}
