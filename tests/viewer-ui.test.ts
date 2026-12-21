import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { viewerStrings } from '../src/ui/i18n';
import { verificationStrings } from '../src/ui/verification-i18n';
import { mountViewer } from '../src/ui/viewer/viewer';
import type { LonLat } from '../src/results/geo';

const stubs = vi.hoisted(() => ({
  mapClick: undefined as ((point: LonLat) => void) | undefined,
  max: { h: 2.5, speed: 3, unitQ: 4, tMaxH: 59.8 },
}));
vi.mock('../src/ui/viewer/map', () => ({
  createMap: (_map: unknown, _legend: unknown, _caption: unknown, click: (point: LonLat) => void) => {
    stubs.mapClick = click;
    return Object.assign(() => {}, { destroy() {} });
  },
}));
vi.mock('../src/ui/viewer/timeline', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/ui/viewer/timeline')>(),
  renderTimeline() {},
}));
vi.mock('../src/results/run-controller', () => ({
  createRunController: () => ({
    getState: () => ({
      phase: 'done', demo: false, dry: 0,
      result: { frames: [{}], times: [0] },
      built: { scenario: { name: 'Test' }, grid: { nx: 1, ny: 1, dx: 1, dy: 1 }, outlet: { auto: false }, provenance: [] },
    }),
    subscribe: () => () => {},
    load: async () => {},
    dispose() {},
  }),
}));
vi.mock('../src/results/sample', () => ({
  pointSeries: () => ({ times: [0], depth: [0], speed: [0], unitQ: [0], max: stubs.max }),
}));
vi.mock('../src/ui/verification', () => ({
  loadVerificationReport: async () => null,
  verificationReportView: () => document.createElement('main'),
}));

class Node {
  children: Node[] = [];
  attributes: Record<string, string> = {};
  className = '';
  classList = { add() {} };
  dataset: Record<string, string> = {};
  style = { setProperty() {} };
  textContent = '';
  href = '';
  onclick?: () => void;
  constructor(readonly tag: string) {}
  append(...children: Node[]) { this.children.push(...children); }
  replaceChildren(...children: Node[]) { this.children = children; }
  setAttribute(key: string, value: string) { this.attributes[key] = value; }
  addEventListener() {}
}
function descendants(node: Node, tag: string): Node[] {
  return [...(node.tag === tag ? [node] : []), ...node.children.flatMap(child => descendants(child, tag))];
}
let app: Node;
beforeEach(() => {
  app = new Node('div');
  vi.stubGlobal('document', {
    body: new Node('body'), documentElement: new Node('html'), querySelector: () => app,
    createElement: (tag: string) => new Node(tag),
    createElementNS: (_ns: string, tag: string) => new Node(tag),
    createTextNode: () => new Node('#text'),
  });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {} }));
  class Observer { observe() {} disconnect() {} }
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('MutationObserver', Observer);
});
afterEach(() => vi.unstubAllGlobals());

it.each(['viewer', 'verification'])('links to the channel page from /%s', async (route) => {
  vi.resetModules();
  vi.stubGlobal('location', { pathname: `/${route}`, search: '?lang=es' });
  await import('../src/main');
  await vi.dynamicImportSettled();
  const links = descendants(app, 'header').flatMap(header => descendants(header, 'a'));
  expect(links.find(link => link.textContent === 'Perfiles de canal')?.href).toBe('/channel?lang=es');
});

it.each([
  [2.5, '2,5', '01:00'],
  [0.005, '0,01', '—'],
])('renders the point envelope as label-value pairs at depth %f', (h, depth, time) => {
  stubs.max.h = h;
  const viewer = mountViewer(app as unknown as HTMLElement, { language: 'es', theme: 'light' });
  const pointTool = descendants(app, 'button').find(node => node.textContent === 'Punto');
  pointTool!.onclick!();
  stubs.mapClick!([0, 0]);
  const card = descendants(app, 'section').find(node => node.className === 'point-card')!;
  const list = descendants(card, 'dl')[0];
  expect(list).toBeDefined();
  expect(descendants(list, 'dt').map(({ textContent }) => textContent)).toEqual([
    viewerStrings.es.maxDepth, viewerStrings.es.maxSpeed, viewerStrings.es.maxUnitQ, viewerStrings.es.timeOfMax,
  ]);
  expect(descendants(list, 'dd').map(({ textContent, className }) => [textContent, className])).toEqual([
    [depth, 'num'], ['3', 'num'], ['4', 'num'], [time, 'num'],
  ]);
  viewer.destroy();
});

it('uses Tirante in the Spanish viewer and verification interface', () => {
  const t = viewerStrings.es;
  const verification = verificationStrings.es;
  expect([t.depth, t.maxDepth, t.sectionDepth, t.timeOfMax, t.timeOfMaxNote]).toEqual([
    'Tirante (m)', 'Tirante máximo (m)', 'Tirante a lo largo de la sección (m)',
    'Tiempo del tirante máximo', 'sólo celdas con tirante máximo ≥ 1 cm',
  ]);
  expect(verification.h).toBe('Tirante');
  expect(JSON.stringify([t, verification])).not.toMatch(/\bcalados?\b/i);
});

it('S8 gives bilingual GLO-30 recovery options and uses voseo in tool instructions', () => {
  expect(viewerStrings.es['error_glo-missing-proxy']).toBe(
    'El terreno GLO-30 no está disponible en esta versión. Ejecutá la demo o cargá un escenario con un GeoTIFF local.',
  );
  expect(viewerStrings.en['error_glo-missing-proxy']).toBe(
    'GLO-30 terrain is unavailable in this version. Run the demo or load a scenario with a local GeoTIFF.',
  );
  expect(viewerStrings.es.emptyPoints).toMatch(/Elegí.*hacé clic/);
  expect(viewerStrings.es.emptySection).toMatch(/Elegí.*marcá/);
});
