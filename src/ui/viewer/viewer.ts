import { Deck, MapView, WebMercatorViewport, type Layer } from '@deck.gl/core';
import { BitmapLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { TileLayer } from '@deck.gl/geo-layers';
import { initGpu } from '../../gpu/device';
import { buildDemo } from '../../demo/demo-scenario';
import { cellCentre, gridCorners } from '../../results/geo';
import { loadScenarioFiles } from '../../results/load';
import { simulate, type RunResult } from '../../results/simulate';
import type { BuiltScenario } from '../../scenario/build';
import { element } from '../dom';
import { viewerStrings, type Language } from '../i18n';
import { colourGrid, type RGB } from './colormap';
import { hillshade } from './hillshade';

type Theme = 'light' | 'dark';
type Context = { language: Language; theme: Theme };
const key = (import.meta.env.VITE_CARTO_KEY ?? '').trim();
function ramp(name: string, count: number): RGB[] {
  const css = getComputedStyle(document.documentElement);
  return Array.from({ length: count }, (_, i) => {
    const hex = css.getPropertyValue(`--${name}-${i}`).trim().slice(1);
    return [0, 2, 4].map(n => parseInt(hex.slice(n, n + 2), 16)) as RGB;
  });
}
function canvas(pixels: Uint8ClampedArray, nx: number, ny: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = nx; c.height = ny;
  c.getContext('2d')!.putImageData(new ImageData(pixels, nx, ny), 0, 0); return c;
}
export function mountViewer(container: HTMLElement, initial: Context): { update: (language: Language, theme: Theme) => void } {
  let { language, theme } = initial;
  let built: BuiltScenario | undefined, result: RunResult | undefined, demo = false, running = false, progress = 0, message = '', error = '', backend = '';
  let abort: AbortController | undefined;
  const notice = element('p', '', 'notice'); notice.setAttribute('role', 'note'); notice.dataset.testid = 'site-notice';
  const layout = element('div', undefined, 'viewer-layout');
  const mapCard = element('section', undefined, 'viewer-map-card');
  const map = element('div', undefined, 'viewer-map'); map.dataset.deckLayers = ''; map.dataset.frameTime = '';
  const legend = element('div', undefined, 'map-legend');
  const caption = element('div', undefined, 'map-caption');
  mapCard.append(map, legend, caption);
  const panel = element('aside', undefined, 'viewer-panel card');
  layout.append(mapCard, panel); container.replaceChildren(notice, layout);
  const deck = new Deck({ parent: map, views: new MapView({ repeat: false }), initialViewState: { longitude: -68.13, latitude: -38.91, zoom: 10 }, controller: true, layers: [] });
  const fmt = (v: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(v);
  function renderMap(fit = false): void {
    const layers: Layer[] = [];
    if (key) layers.push(new TileLayer({ id: 'basemap', data: `https://basemaps.cartocdn.com/rastertiles/${theme === 'light' ? 'light_all' : 'dark_all'}/{z}/{x}/{y}@2x.png?key=${encodeURIComponent(key)}`, tileSize: 256, minZoom: 0, maxZoom: 18,
      renderSubLayers: props => { const [[w,s],[e,n]] = props.tile.boundingBox as [[number, number], [number, number]]; return new BitmapLayer({ id: props.id, image: props.data as ImageBitmap | null, bounds: [w,s,e,n] }); } }));
    const t = viewerStrings[language];
    caption.replaceChildren();
    if (key) {
      const osm = element('a', '© OpenStreetMap contributors'); osm.href = 'https://www.openstreetmap.org/copyright';
      const carto = element('a', '© CARTO'); carto.href = 'https://carto.com/attributions'; caption.append(osm, document.createTextNode(' '), carto);
    } else caption.textContent = t.background;
    legend.replaceChildren();
    if (built) {
      const { terrain, grid } = built, corners = gridCorners(terrain);
      const bounds = corners as [[number,number],[number,number],[number,number],[number,number]];
      if (fit) {
        const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
        const vp = new WebMercatorViewport({ width: Math.max(map.clientWidth, 100), height: Math.max(map.clientHeight, 100) }).fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 48 });
        deck.setProps({ initialViewState: { longitude: vp.longitude, latitude: vp.latitude, zoom: vp.zoom } });
      }
      const shade = hillshade(terrain.z, terrain.active, grid.nx, grid.ny, grid.dx, grid.dy);
      layers.push(new BitmapLayer({ id: 'hillshade', image: canvas(colourGrid(shade, terrain.active, grid.nx, grid.ny, 1, ramp('relief', 4), -1), grid.nx, grid.ny), bounds, opacity: key ? .55 : 1 }));
      if (result) {
        const frame = result.frames[result.frames.length - 1];
        let max = 0; for (const v of result.envelope.maxH) max = Math.max(max, v);
        layers.push(new BitmapLayer({ id: 'result', image: canvas(colourGrid(frame.h, terrain.active, grid.nx, grid.ny, max, ramp('rain', 5), built.options.dryThreshold ?? 1e-6), grid.nx, grid.ny), bounds }));
        const title = element('strong', t.depth), bar = element('div', undefined, 'legend-ramp'), ticks = element('div', undefined, 'legend-ticks num');
        ticks.append(element('span', '0'), element('span', fmt(max / 2)), element('span', fmt(max)));
        const sources = built.provenance.map(p => `${t[p.input]}: ${p.source} · ${p.period || t.missing}`).join(' | ');
        const time = result.times[result.times.length - 1];
        legend.append(title, bar, ticks, element('p', `${t.source}: ${sources}`), element('p', `t = ${fmt(time)} s (${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, '0')})`, 'num'));
        map.dataset.frameTime = String(time);
      } else map.dataset.frameTime = '';
      layers.push(new PathLayer({ id: 'catchment', data: built.scenario.terrain.catchment.coordinates.map(path => ({ path })), getPath: d => d.path as [number, number][], getColor: [245,207,75,255], getWidth: 2, widthUnits: 'pixels' }));
      const k = built.outlet.index;
      layers.push(new ScatterplotLayer({ id: 'outlet', data: [{ position: cellCentre(terrain, k % grid.nx, Math.floor(k / grid.nx)) }], getPosition: d => d.position, getRadius: 5, radiusUnits: 'pixels', getFillColor: [245,207,75], stroked: true, getLineColor: [28,28,28], lineWidthMinPixels: 2 }));
    }
    map.dataset.deckLayers = layers.filter(l => l.id !== 'basemap').map(l => l.id).join(' ');
    deck.setProps({ layers });
  }
  async function run(next: BuiltScenario, isDemo: boolean, controller: AbortController): Promise<void> {
    built = next; result = undefined; demo = isDemo; error = ''; message = ''; running = true; progress = 0; abort = controller; render(); renderMap(true);
    try {
      const gpu = await initGpu(); backend = gpu.ok ? 'GPU' : 'CPU'; render();
      result = await simulate(next, { backend: gpu.ok ? 'gpu' : 'cpu', device: gpu.ok ? gpu.device : undefined, snapshotIntervalS: 60, signal: abort.signal, onProgress: (time, until) => { progress = until ? Math.round(time / until * 100) : 100; const bar = panel.querySelector<HTMLProgressElement>('progress'); if (bar) { bar.value = progress; bar.setAttribute('aria-valuenow', String(progress)); } } });
      message = 'done';
    } catch (e) { if (e instanceof DOMException && e.name === 'AbortError') message = 'cancelled'; else error = e instanceof Error ? e.message : String(e); }
    finally { running = false; render(); }
  }
  function render(): void {
    const t = viewerStrings[language]; notice.textContent = t.notice;
    panel.replaceChildren(); panel.append(element('h2', t.scenario));
    if (built) panel.append(element('p', built.scenario.name));
    const demoButton = element('button', t.demo, 'pill primary'); demoButton.disabled = running;
    demoButton.onclick = () => { running = true; abort = new AbortController(); const controller = abort; render(); void buildDemo().then(b => run(b, true, controller), e => { running = false; error = String(e); render(); }); };
    const label = element('label', t.load, 'viewer-file'); const input = element('input'); input.type = 'file'; input.multiple = true; input.disabled = running; input.accept = '.json,.tif,.tiff';
    input.onchange = () => { if (!input.files?.length) return; running = true; abort = new AbortController(); const controller = abort; render(); void loadScenarioFiles(Array.from(input.files)).then(b => run(b, false, controller), e => { running = false; error = e instanceof Error ? e.message : String(e); render(); }); };
    label.append(input); panel.append(demoButton, label, element('h2', t.run));
    if (backend) panel.append(element('p', backend === 'GPU' ? 'GPU' : t.cpu));
    if (running) { const bar = element('progress'); bar.max = 100; bar.value = progress; bar.setAttribute('aria-label', t.running); bar.setAttribute('aria-valuenow', String(progress)); const cancel = element('button', t.cancel, 'pill'); cancel.onclick = () => abort?.abort(); panel.append(bar, cancel); }
    if (message) { const status = element('p', message === 'done' ? t.done : t.cancelled); status.setAttribute('role', 'status'); panel.append(status); }
    if (error) { const alert = element('p', error); alert.setAttribute('role', 'alert'); panel.append(alert); }
    if (result?.intervalGrown) panel.append(element('p', `${t.interval}: ${fmt(result.snapshotIntervalS)} s`));
    if (built) {
      const prov = element('section', undefined, 'viewer-provenance'); prov.dataset.testid = 'provenance'; prov.append(element('h2', t.provenance));
      for (const p of built.provenance) prov.append(element('p', `${t[p.input]} · ${p.label} · ${p.source} · ${p.period || t.missing} · ${p.verified ? t.verified : t.unverified}`));
      prov.append(element('p', built.outlet.auto ? t.outletAuto : t.outletGiven), element('p', `${t.grid}: ${fmt(built.grid.nx)} × ${fmt(built.grid.ny)}`, 'num'), element('p', `${t.cell}: ${fmt(built.grid.dx)} × ${fmt(built.grid.dy)} m`, 'num'));
      if (backend) prov.append(element('p', `${t.backend}: ${backend}`)); if (demo) prov.append(element('p', t.synthetic)); panel.append(prov);
    }
    renderMap();
  }
  render();
  return { update(nextLanguage, nextTheme) { language = nextLanguage; theme = nextTheme; render(); } };
}
