import { expect, it, vi } from 'vitest';
import type { BuiltScenario, ProvenanceEntry } from '../src/scenario/build';
import { viewerStrings } from '../src/ui/i18n';
import { provenanceDetails, provenanceSummary } from '../src/ui/viewer/provenance';

class Node {
  children: Node[] = [];
  textContent = '';
  className = '';
  constructor(public tag: string) {}
  append(...nodes: Node[]) { this.children.push(...nodes); }
}
const entry = (overrides: Partial<ProvenanceEntry> = {}): ProvenanceEntry => ({
  input: 'terrain', label: 'Short label', source: 'Source', period: '', verified: true, ...overrides,
});
const built = (...provenance: ProvenanceEntry[]) => ({ provenance }) as BuiltScenario;

it('uses short labels and appends periods and unverified notices', () => {
  expect(provenanceSummary(built(entry({ period: '2020', verified: false })), viewerStrings.en))
    .toBe(`Terrain: Short label · 2020 · ${viewerStrings.en.notice}`);
});

it.each([';', ' (', ' provided'])('truncates a long source at %s', separator => {
  expect(provenanceSummary(built(entry({ label: 'x'.repeat(41), source: `Dataset${separator}additional information` })), viewerStrings.en))
    .toBe('Terrain: Dataset…');
});

it('caps long sources and retains full source and period in details', () => {
  const scenario = built(entry({ label: 'x'.repeat(41), source: 'y'.repeat(60), period: '2021' }));
  expect(provenanceSummary(scenario, viewerStrings.en)).toBe(`Terrain: ${'y'.repeat(40)}… · 2021`);
  vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag) });
  try {
    const details = provenanceDetails(scenario, viewerStrings.en) as unknown as Node;
    expect(details.tag).toBe('details');
    expect(details.children[0].textContent).toBe(viewerStrings.en.provenance);
    expect(details.children[1].textContent).toBe(`Terrain: ${'x'.repeat(41)} · ${'y'.repeat(60)} · 2021`);
  } finally { vi.unstubAllGlobals(); }
});

it('shows one synthetic-case summary and preserves every input source and period in details', async () => {
  const { buildDemo } = await import('../src/demo/demo-scenario');
  const demo = await buildDemo();
  const t = viewerStrings.es;
  expect(provenanceSummary(demo, t, true)).toBe('Caso sintético · Terreno, cuenca, Manning y tormenta sintéticos');
  expect(provenanceSummary(demo, viewerStrings.en, true)).toBe('Synthetic case · Synthetic terrain, catchment, Manning and storm');
  vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag) });
  try {
    const details = provenanceDetails(demo, t) as unknown as Node;
    expect(details.children).toHaveLength(demo.provenance.length + 1);
    demo.provenance.forEach((p, index) => {
      const { textContent } = details.children[index + 1];
      expect(textContent.startsWith(`${t[p.input]}: `)).toBe(true);
      expect(textContent.endsWith(`${p.source} · ${p.period}`)).toBe(true);
    });
  } finally { vi.unstubAllGlobals(); }
});

it('keeps the label, source and period accessible for real inputs', () => {
  const scenario = built(entry({ period: '2025' }));
  vi.stubGlobal('document', { createElement: (tag: string) => new Node(tag) });
  try {
    expect(provenanceSummary(scenario, viewerStrings.en)).toBe('Terrain: Short label · 2025');
    const details = provenanceDetails(scenario, viewerStrings.en) as unknown as Node;
    expect(details.children[1].textContent).toBe('Terrain: Short label · Source · 2025');
  } finally { vi.unstubAllGlobals(); }
});
