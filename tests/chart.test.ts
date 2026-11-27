import { afterEach, expect, it, vi } from 'vitest';
import { lineChart } from '../src/ui/chart';
import { verificationPlot } from '../src/ui/verification-plot';

class Node {
  attributes: Record<string, string> = {};
  children: Node[] = [];
  textContent = '';
  className = '';
  constructor(public tag: string) {}
  setAttribute(key: string, value: string) { this.attributes[key] = value; }
  append(...nodes: Node[]) { this.children.push(...nodes); }
}
function nodes(root: Node, tag: string): Node[] {
  return [...(root.tag === tag ? [root] : []), ...root.children.flatMap(child => nodes(child, tag))];
}
vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag),
  createElementNS: (_ns: string, tag: string) => new Node(tag) });
afterEach(() => vi.unstubAllGlobals());

it('splits gaps, labels series, and scales the cursor', () => {
  const chart = lineChart({ title: 'Depth', xLabel: 'time', yLabel: 'm', language: 'en', cursorX: 1,
    series: [{ name: 'Water', style: 'water', values: [[0, 1], [1, NaN], [2, 2]] }] }) as unknown as Node;
  const svg = nodes(chart, 'svg')[0];
  expect(svg.attributes['aria-label']).toContain('Depth. Water');
  expect(nodes(svg, 'polyline')).toHaveLength(2);
  expect(nodes(svg, 'line').find(n => n.attributes.class === 'cursor')?.attributes.x1).toBe('230');
  const label = nodes(svg, 'text').find(n => n.textContent === 'm')!;
  const topTick = nodes(svg, 'text').find(n => n.attributes['text-anchor'] === 'end')!;
  expect(Number(label.attributes.y) + 4).toBeLessThan(Number(topTick.attributes.y) - 8);
});

it('preserves the verification plot attributes', () => {
  vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag),
    createElementNS: (_ns: string, tag: string) => new Node(tag) });
  const chart = verificationPlot({ axis: 'time', quantity: 'volume', unit: 'm³', x: [0, 1],
    numeric: [1, 2], analytic: [1, 3] }, 'en') as unknown as Node;
  const svg = nodes(chart, 'svg')[0];
  expect(svg.attributes.viewBox).toBe('0 0 420 220');
  expect(svg.attributes.role).toBe('img');
  expect(nodes(svg, 'polyline').map(n => n.attributes.class)).toEqual(['numeric', 'analytic']);
  expect(nodes(svg, 'polyline')[0].attributes.points).toBe('62.00,170.45 398.00,95.00');
});

it('renders 300,000 points without exceeding argument limits', () => {
  vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag),
    createElementNS: (_ns: string, tag: string) => new Node(tag) });
  const values: [number, number][] = Array.from({ length: 300_000 }, (_, i) => [i, i]);
  expect(() => lineChart({ title: 'Large', xLabel: 'x', yLabel: 'y', language: 'en',
    series: [{ name: 'Values', style: 'water', values }] })).not.toThrow();
});
