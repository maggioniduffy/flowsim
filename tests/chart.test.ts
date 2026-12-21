import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lineChart } from '../src/ui/chart';
import { plotChart } from '../src/ui/plot/chart';
import { verificationPlot } from '../src/ui/verification-plot';

class Node {
  attributes: Record<string, string> = {};
  children: Node[] = [];
  textContent = '';
  style = { setProperty() {} };
  className = '';
  constructor(public tag: string) {}
  setAttribute(key: string, value: string) { this.attributes[key] = value; }
  addEventListener() {}
  append(...nodes: Node[]) { this.children.push(...nodes); }
}
function nodes(root: Node, tag: string): Node[] {
  return [...(root.tag === tag ? [root] : []), ...root.children.flatMap(child => nodes(child, tag))];
}
beforeEach(() => vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag),
  createElementNS: (_ns: string, tag: string) => new Node(tag) }));
afterEach(() => vi.unstubAllGlobals());

it('draws round HTML ticks on both axes and preserves gaps and cursor position', () => {
  const chart = lineChart({ title: 'Depth', xLabel: 'time', yLabel: 'm', language: 'es', cursorX: 50,
    series: [{ name: 'Water', style: 'water', values: [[13, -0.1572], [50, NaN], [89, 0.4716]] }] }) as unknown as Node;
  const ticks = nodes(chart, 'span').filter(n => n.className === 'plot-tick num');
  expect(ticks.map(n => n.textContent)).toEqual(['-0,2', '0', '0,2', '0,4', '0,6', '0', '20', '40', '60', '80', '100']);
  const svg = nodes(chart, 'svg')[0];
  expect(svg.attributes.preserveAspectRatio).toBe('none');
  expect(nodes(svg, 'text')).toHaveLength(0);
  expect(nodes(svg, 'polyline')).toHaveLength(2);
  expect(nodes(svg, 'line').find(n => n.attributes.class === 'cursor')?.attributes.x1).toBe('500');
});

it('uses only the title in the single-series caption', () => {
  const chart = lineChart({ title: 'Depth', xLabel: 'time', yLabel: 'm', language: 'en',
    series: [{ name: 'Depth', style: 'water', values: [[0, 1], [2, 2]] }] }) as unknown as Node;
  const caption = nodes(chart, 'figcaption')[0];
  expect(caption.children.map(n => n.textContent)).toEqual(['Depth']);
});

it.each([
  ['Tirante (m)', 'Tirante (m)', []],
  ['Sección transversal', 'Elevación (m)', ['Elevación (m)']],
] as const)('renders the y-axis title only when it differs from %s', (title, yLabel, expected) => {
  const chart = lineChart({ title, xLabel: 'Distancia (m)', yLabel, language: 'es',
    series: [{ name: title, style: 'water', values: [[0, 1], [2, 2]] }] }) as unknown as Node;
  expect(nodes(chart, 'strong').map(n => n.textContent)).toEqual([title]);
  expect(nodes(chart, 'span').filter(n => n.className.split(' ').includes('plot-axis-y'))
    .map(n => n.textContent)).toEqual(expected);
  expect(nodes(chart, 'div').find(n => n.attributes.role === 'img')?.attributes['aria-label']).toBe(title);
});

it('uses the mark styles for the section legend swatches', () => {
  const chart = lineChart({ title: 'Section', xLabel: 'Chainage', yLabel: 'Elevation', language: 'en',
    series: [
      { name: 'Bed', style: 'bed', values: [[0, 0], [1, 1]] },
      { name: 'Water surface', style: 'surface', values: [[0, 2], [1, 2]] },
      { name: 'Max surface', style: 'max', values: [[0, 3], [1, 3]] },
    ] }) as unknown as Node;
  const caption = nodes(chart, 'figcaption')[0];
  expect(nodes(caption, 'rect')[0].attributes.class).toBe(nodes(chart, 'polygon')[0].attributes.class);
  expect(nodes(caption, 'line').map(n => n.attributes.class))
    .toEqual(nodes(chart, 'polyline').slice(1).map(n => n.attributes.class));
});

it('preserves verification series geometry when laying out HTML axes', () => {
  const chart = verificationPlot({ axis: 'time', quantity: 'volume', unit: 'm³', x: [0, 1],
    numeric: [1, 2], analytic: [1, 3] }, 'en') as unknown as Node;
  const svg = nodes(chart, 'svg')[0];
  expect(svg.attributes.viewBox).toBe('62 12 336 166');
  expect(svg.attributes.preserveAspectRatio).toBe('none');
  expect(nodes(chart, 'div').find(n => n.attributes.role === 'img')?.attributes['aria-label'])
    .toBe('Volume (m³). Time (s). Numerical, Analytic.');
  expect(nodes(svg, 'polyline').map(n => n.attributes.class)).toEqual(['numeric', 'analytic']);
  expect(nodes(svg, 'polyline')[0].attributes.points).toBe('62.00,170.45 398.00,95.00');
});

it.each([["hydro", "0"], ["channel", "2"], ["viewer", "2"]] as const)(
  "applies the zero baseline only to hydrology charts (%s)", (variant, first) => {
    const chart = plotChart({ title: "Flow", xLabel: "Time", yLabel: "Flow (m³/s)", language: "en",
      series: [{ name: "Base", style: "water", values: [[0, 2], [5, 3]] }] }, variant) as unknown as Node;
    const y = nodes(chart, "div").find(node => node.className === "plot-y-ticks");
    expect(y?.children[0].textContent).toBe(first);
  },
);

it('renders 300,000 points without exceeding argument limits', () => {
  const values: [number, number][] = Array.from({ length: 300_000 }, (_, i) => [i, i]);
  expect(() => lineChart({ title: 'Large', xLabel: 'x', yLabel: 'y', language: 'en',
    series: [{ name: 'Values', style: 'water', values }] })).not.toThrow();
});
