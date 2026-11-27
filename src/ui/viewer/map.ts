import { Deck, MapView, WebMercatorViewport, type Layer } from '@deck.gl/core';
import { BitmapLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { cellCentre, gridCorners } from '../../results/geo';
import type { RunResult } from '../../results/simulate';
import type { BuiltScenario } from '../../scenario/build';
import { element } from '../dom';
import { viewerStrings, type Language } from '../i18n';
import { colourGrid } from './colormap';
import { GpuDepthOverlay } from './gpu-depth-overlay';
import { hillshade } from './hillshade';
import { bitmapCorners } from './bounds';
import { basemapUrl, loadBasemap } from './basemap';
import { formatTime } from './timeline';
import { quantityMaximum, quantityValues, type Quantity } from './quantities';
import { dataRamp, orderByLuminance, ramp, themeColour } from './theme-colours';

type Theme = 'light' | 'dark';
const key = (import.meta.env.VITE_CARTO_KEY ?? '').trim();
function canvas(pixels: Uint8ClampedArray, nx: number, ny: number): HTMLCanvasElement {
  const image = document.createElement('canvas');
  image.width = nx;
  image.height = ny;
  image.getContext('2d')!.putImageData(new ImageData(pixels, nx, ny), 0, 0);
  return image;
}

/** Create a persistent map and its scenario/theme hillshade cache. */
export function createMap(map: HTMLDivElement, legend: HTMLElement, caption: HTMLElement,
  onClick: (coordinate: [number, number]) => void) {
  let currentScenario: BuiltScenario | undefined;
  let interacted = false;
  let overlay: GpuDepthOverlay | undefined;
  let overlayResult: RunResult | undefined;
  let overlayDraw = () => {};
  let lostDevice: GPUDevice | undefined;
  const deck = new Deck({ parent: map, views: new MapView({ repeat: false }),
    initialViewState: { longitude: -68.13, latitude: -38.91, zoom: 10 },
    controller: { doubleClickZoom: false }, layers: [], onAfterRender: () => overlayDraw(), onViewStateChange: ({ interactionState }) => {
      if (interactionState.isDragging || interactionState.isZooming) interacted = true;
    }, onClick: info => {
      if (info.coordinate) onClick([info.coordinate[0], info.coordinate[1]]);
    } });
  function fitScenario(): void {
    if (!currentScenario || interacted || !map.clientWidth || !map.clientHeight) return;
    const corners = gridCorners(currentScenario.terrain);
    const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
    const vp = new WebMercatorViewport({ width: map.clientWidth, height: map.clientHeight }).fitBounds(
      [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: 48 });
    deck.setProps({ initialViewState: { longitude: vp.longitude, latitude: vp.latitude, zoom: vp.zoom } });
  }
  const resizeObserver = new ResizeObserver(() => { fitScenario(); overlayDraw(); });
  resizeObserver.observe(map);
  let cachedScenario: BuiltScenario | undefined;
  let cachedTheme: Theme | undefined;
  let relief: HTMLCanvasElement;
  let tileLayer: typeof import('@deck.gl/geo-layers').TileLayer | undefined;
  let redraw = () => {};
  void loadBasemap(key, () => import('@deck.gl/geo-layers')).then(layer => {
    tileLayer = layer;
    if (layer) redraw();
  });
  function render(built: BuiltScenario | undefined, result: RunResult | undefined, frameIndex: number,
    quantity: Quantity, dry: number, language: Language, theme: Theme, fit = false, points: [number, number][] = [],
    section: [number, number][] = []) {
    redraw = () => render(built, result, frameIndex, quantity, dry, language, theme, false, points, section);
    if (overlayResult !== result) {
      if (overlay) console.warn('GPU depth overlay: destroyed for a new result');
      overlay?.destroy(); overlay = undefined; overlayResult = result;
    }
    overlayDraw = () => {};
    overlay?.hide();
    map.dataset.depthRenderer = 'bitmap';
    const layers: Layer[] = [];
    const t = viewerStrings[language];
    const fmt = (v: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(v);
    if (tileLayer) layers.push(new tileLayer({ id: 'basemap',
      data: basemapUrl(theme, key),
      tileSize: 256, minZoom: 0, maxZoom: 18,
      renderSubLayers: props => {
        const [[w, s], [e, n]] = props.tile.boundingBox as [[number, number], [number, number]];
        return new BitmapLayer({ id: props.id, image: props.data as ImageBitmap | null, bounds: [w, s, e, n] });
      } }));
    caption.replaceChildren();
    if (key) {
      const osm = element('a', '© OpenStreetMap contributors');
      osm.href = 'https://www.openstreetmap.org/copyright';
      const carto = element('a', '© CARTO');
      carto.href = 'https://carto.com/attributions';
      caption.append(osm, document.createTextNode(' '), carto);
    } else caption.textContent = t.background;
    legend.replaceChildren();
    map.dataset.frameTime = '';
    map.dataset.quantity = quantity;
    if (built) {
      const { terrain, grid } = built;
      const corners = gridCorners(terrain);
      const bounds = bitmapCorners(corners);
      if (fit) {
        currentScenario = built;
        interacted = false;
        fitScenario();
      }
      if (cachedScenario !== built || cachedTheme !== theme) {
        const shade = hillshade(terrain.z, terrain.active, grid.nx, grid.ny, grid.dx, grid.dy);
        relief = canvas(colourGrid(shade, terrain.active, grid.nx, grid.ny, 1,
          orderByLuminance(ramp('relief', 4)), -1), grid.nx, grid.ny);
        cachedScenario = built;
        cachedTheme = theme;
      }
      layers.push(new BitmapLayer({ id: 'hillshade', image: relief!, bounds, opacity: tileLayer ? .55 : 1 }));
      if (result) {
        const max = quantityMaximum(quantity, result, terrain.active);
        const rampName = quantity === 'depth' || quantity === 'maxDepth' ? 'rain' : 'debris';
        if (quantity === 'depth' && !(result.gpuDepth && result.gpuDepth.device !== lostDevice))
          console.warn('GPU depth overlay: skipped', { gpuDepth: !!result.gpuDepth, lost: !!lostDevice });
        if (quantity === 'depth' && result.gpuDepth && result.gpuDepth.device !== lostDevice) {
          try {
            overlay ??= new GpuDepthOverlay(result.gpuDepth.device, map, terrain.active, () => {
              lostDevice = result.gpuDepth?.device;
              overlay?.destroy(); overlay = undefined; redraw();
            });
            const selected = overlay;
            const gpuFrame = result.gpuDepth.frames[frameIndex];
            const stops = dataRamp('rain');
            overlayDraw = () => {
              const viewport = deck.getViewports()[0];
              if (viewport) selected.draw(gpuFrame, bounds, p => viewport.project(p), grid.nx, grid.ny, max, dry, stops);
            };
            map.dataset.depthRenderer = 'gpu';
          } catch (error) {
            // Fall back to the bitmap, but leave the reason visible for diagnosis.
            console.warn('GPU depth overlay unavailable; using bitmap:', error);
            map.dataset.depthOverlayError = error instanceof Error ? error.message : String(error);
            overlay?.destroy(); overlay = undefined;
            lostDevice = result.gpuDepth.device;
          }
        }
        if (map.dataset.depthRenderer !== 'gpu') {
          const values = quantityValues(quantity, result.frames[frameIndex], result.envelope, terrain.active, dry);
          layers.push(new BitmapLayer({ id: 'result', image: canvas(colourGrid(values, terrain.active,
            grid.nx, grid.ny, max, dataRamp(rampName), quantity === 'timeOfMax' ? -1 : 0), grid.nx, grid.ny), bounds }));
        }
        const bar = element('div', undefined, 'legend-ramp');
        bar.style.background = `linear-gradient(to right, ${Array.from({ length: 4 }, (_, i) => `var(--${rampName}-${i + 1})`).join(', ')})`;
        const ticks = element('div', undefined, 'legend-ticks num');
        ticks.append(element('span', '0'), element('span', fmt(max / 2)), element('span', fmt(max)));
        const time = result.times[frameIndex];
        const timeText = quantity.startsWith('max') || quantity === 'timeOfMax' ? `${t.envelope} 0–${formatTime(result.times.at(-1)!)}`
          : formatTime(time);
        const sources = element('div', undefined, 'legend-sources');
        for (const p of built.provenance) {
          sources.append(element('div', `${t[p.input]}: ${p.source} · ${p.period || t.missing}`));
        }
        legend.append(element('strong', quantity === 'timeOfMax' ? `${t[quantity]} (${t.minutes})` : t[quantity]), bar, ticks,
          element('p', timeText, 'num'), sources, element('p', t.sourcesInPanel, 'legend-panel-note'));
        if (quantity === 'timeOfMax') legend.append(element('p', t.timeOfMaxNote));
        map.dataset.frameTime = String(time);
      }
      layers.push(new PathLayer({ id: 'catchment',
        data: built.scenario.terrain.catchment.coordinates.map(path => ({ path })),
        getPath: d => d.path as [number, number][], getColor: [...themeColour('text'), 204],
        getWidth: 2, widthUnits: 'pixels' }));
      const k = built.outlet.index;
      layers.push(new ScatterplotLayer({ id: 'outlet',
        data: [{ position: cellCentre(terrain, k % grid.nx, Math.floor(k / grid.nx)) }],
        getPosition: d => d.position, getRadius: 5, radiusUnits: 'pixels',
        getFillColor: themeColour('water'), stroked: true, getLineColor: themeColour('casing'),
        lineWidthMinPixels: 2 }));
    }
    if (points.length) {
      const data = points.map((position, i) => ({ position, label: String(i + 1) }));
      layers.push(new ScatterplotLayer({ id: 'points', data, getPosition: d => d.position,
        getRadius: 10, radiusUnits: 'pixels', getFillColor: themeColour('casing'),
        stroked: true, getLineColor: themeColour('text'), lineWidthMinPixels: 2 }));
      layers.push(new TextLayer({ id: 'point-labels', data, getPosition: d => d.position,
        getText: d => d.label, getColor: themeColour('text'), getSize: 12 }));
    }
    if (section.length) {
      layers.push(new ScatterplotLayer({ id: 'section-endpoints', data: section,
        getPosition: d => d, getRadius: 5, radiusUnits: 'pixels', getFillColor: themeColour('text') }));
      if (section.length === 2) layers.push(new PathLayer({ id: 'section', data: [section],
        getPath: d => d, getColor: themeColour('text'), getWidth: 2, widthUnits: 'pixels' }));
    }
    map.dataset.deckLayers = layers.filter(l => l.id !== 'basemap').map(l => l.id).join(' ');
    deck.setProps({ layers });
    overlayDraw();
  }
  return Object.assign(render, { destroy: () => { resizeObserver.disconnect(); overlay?.destroy(); deck.finalize(); } });
}
