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
    expect(details.children[1].textContent).toBe(`Terrain: ${'y'.repeat(60)} · 2021`);
  } finally { vi.unstubAllGlobals(); }
});
