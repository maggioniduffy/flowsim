import { Deck, MapView, WebMercatorViewport, type Layer } from '@deck.gl/core';
import { BitmapLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { cellCentre, gridCorners } from '../../results/geo';
import type { RunResult } from '../../results/simulate';
import type { BuiltScenario } from '../../scenario/build';
import { element } from '../dom';
import { viewerStrings, type Language } from '../i18n';
import { colourGrid } from './colormap';
import { GpuDepthOverlay } from './gpu-depth-overlay';
import { drawVectorOverlay, vectorStyle } from './vector-overlay';
import { hillshade } from './hillshade';
import { bitmapCorners } from './bounds';
import { basemapUrl, loadBasemap } from './basemap';
import { formatTime } from './timeline';
import { provenanceDetails, provenanceSummary } from './provenance';
import { quantityMaximum, quantityValues, type Quantity } from './quantities';
import { dataRamp, orderByLuminance, ramp, resultReliefStops, themeColour } from './theme-colours';
import { wetBoundaryPaths } from './wet-boundary';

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
  onClick: (coordinate: [number, number], keyboard?: boolean) => void) {
  let currentScenario: BuiltScenario | undefined;
  let interacted = false;
  let overlay: GpuDepthOverlay | undefined;
  let vectors: HTMLCanvasElement | undefined;
  let overlayResult: RunResult | undefined;
  let overlayDraw = () => {};
  let lostDevice: GPUDevice | undefined;
  const surface = element('canvas', undefined, 'map-canvas');
  surface.tabIndex = 0;
  // Screen readers must pass the arrow, Enter and Space keys through to the map.
  surface.setAttribute('role', 'application');
  const instructions = element('p', undefined, 'visually-hidden');
  instructions.id = 'viewer-map-instructions';
  surface.setAttribute('aria-describedby', instructions.id);
  const crosshair = element('span', undefined, 'map-crosshair');
  crosshair.setAttribute('aria-hidden', 'true');
  map.append(surface, instructions, crosshair);
  let selectsAtCentre = false;
  const deck = new Deck({ parent: map, canvas: surface, views: new MapView({ repeat: false }),
    initialViewState: { longitude: -68.13, latitude: -38.91, zoom: 10 },
    controller: { doubleClickZoom: false }, layers: [], onAfterRender: () => overlayDraw(), onViewStateChange: ({ interactionState }) => {
      if (interactionState.isDragging || interactionState.isPanning || interactionState.isZooming) interacted = true;
    }, onClick: info => {
      if (info.coordinate) onClick([info.coordinate[0], info.coordinate[1]]);
    } });
  surface.addEventListener('keydown', event => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Equal', 'Minus'].includes(event.code)) {
      // Deck still receives the key. Keep the browser from also scrolling the page.
      event.preventDefault();
      return;
    }
    if (!selectsAtCentre || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    if (event.repeat || !deck.isInitialized) return;
    const viewport = deck.getViewports()[0];
    if (!viewport) return;
    const [longitude, latitude] = viewport.unproject([map.clientWidth / 2, map.clientHeight / 2]);
    onClick([longitude, latitude], true);
  });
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
  let resultRelief: HTMLCanvasElement;
  let tileLayer: typeof import('@deck.gl/geo-layers').TileLayer | undefined;
  let redraw = () => {};
  void loadBasemap(key, () => import('@deck.gl/geo-layers')).then(layer => {
    tileLayer = layer;
    if (layer) redraw();
  });
  function render(built: BuiltScenario | undefined, result: RunResult | undefined, frameIndex: number,
    quantity: Quantity, dry: number, language: Language, theme: Theme, demo: boolean, fit = false, points: [number, number][] = [],
    section: [number, number][] = [], canMark = false) {
    redraw = () => render(built, result, frameIndex, quantity, dry, language, theme, demo, false, points, section, canMark);
    if (overlayResult !== result) {
      overlay?.destroy(); overlay = undefined; vectors?.remove(); vectors = undefined; overlayResult = result;
      delete map.dataset.depthOverlayError;
    }
    overlayDraw = () => {};
    overlay?.hide();
    if (vectors) vectors.style.display = 'none';
    map.dataset.depthRenderer = 'bitmap';
    const layers: Layer[] = [];
    const t = viewerStrings[language];
    surface.setAttribute('aria-label', t.mapName);
    if (instructions.textContent !== t.mapKeys) instructions.textContent = t.mapKeys;
    selectsAtCentre = Boolean(result) && canMark;
    crosshair.hidden = !selectsAtCentre;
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
        const stops = orderByLuminance(ramp('relief', 4));
        relief = canvas(colourGrid(shade, terrain.active, grid.nx, grid.ny, 1, stops, -1), grid.nx, grid.ny);
        resultRelief = canvas(colourGrid(shade, terrain.active, grid.nx, grid.ny, 1,
          resultReliefStops(stops, themeColour('surface')), -1), grid.nx, grid.ny);
        cachedScenario = built;
        cachedTheme = theme;
      }
      layers.push(new BitmapLayer({ id: 'hillshade', image: result ? resultRelief! : relief!, bounds,
        opacity: tileLayer ? 0.55 : 1 }));

      if (result) {
        // The depth shader and the plotted depth frames compare Float32 values.
        const threshold = quantity === 'depth' ? Math.max(0, Math.fround(dry)) : dry;
        const values = quantityValues(quantity, result.frames[frameIndex], result.envelope, terrain.active, threshold);
        const paths = wetBoundaryPaths(values, terrain.active, grid.nx, grid.ny,
          (x, y) => cellCentre(terrain, x - 0.5, y - 0.5));
        // The wet fill covers the inside half of the stroke in both renderers.
        layers.push(new PathLayer({ id: 'wet-boundary', data: paths, getPath: path => path,
          getColor: themeColour('text'), getWidth: 3, widthUnits: 'pixels' }));
        const max = quantityMaximum(quantity, result, terrain.active);
        const rampName = quantity === 'depth' || quantity === 'maxDepth' ? 'rain' : 'debris';
        if (quantity === 'depth' && result.gpuDepth && result.gpuDepth.device !== lostDevice) {
          try {
            overlay ??= new GpuDepthOverlay(result.gpuDepth.device, map, terrain.active, (validationError) => {
              if (validationError) map.dataset.depthOverlayError = validationError;
              lostDevice = result.gpuDepth?.device;
              overlay?.destroy(); overlay = undefined; vectors?.remove(); vectors = undefined; redraw();
            });
            if (!vectors) {
              vectors = document.createElement('canvas'); vectors.className = 'gpu-vector-overlay';
              vectors.setAttribute('aria-hidden', 'true'); map.append(vectors);
            }
            const vectorCanvas = vectors;
            const selected = overlay;
            const gpuFrame = result.gpuDepth.frames[frameIndex];
            const stops = dataRamp('rain');
            overlayDraw = () => {
              const viewport = deck.getViewports()[0];
              if (viewport) {
                selected.draw(gpuFrame, bounds, p => viewport.project(p), grid.nx, grid.ny, max, threshold, stops);
                const width = map.clientWidth, height = map.clientHeight, dpr = window.devicePixelRatio || 1;
                vectorCanvas.width = Math.round(width * dpr); vectorCanvas.height = Math.round(height * dpr);
                const ctx = vectorCanvas.getContext('2d');
                if (ctx) {
                  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                  drawVectorOverlay(ctx, width, height, p => viewport.project(p), {
                    catchment: built.scenario.terrain.catchment.coordinates as [number, number][][],
                    outlet: cellCentre(terrain, built.outlet.index % grid.nx, Math.floor(built.outlet.index / grid.nx)),
                    points, section, colours: { text: themeColour('text'), water: themeColour('water'),
                      casing: themeColour('casing'), pointLabel: themeColour('point-label') },
                  });
                  vectorCanvas.style.display = '';
                }
              }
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
          layers.push(new BitmapLayer({ id: 'result', image: canvas(colourGrid(values, terrain.active,
            grid.nx, grid.ny, max, dataRamp(rampName), quantity === 'timeOfMax' ? -1 : 0), grid.nx, grid.ny), bounds,
            textureParameters: { minFilter: 'nearest', magFilter: 'nearest' } }));
        }
        const bar = element('div', undefined, 'legend-ramp');
        bar.style.background = `linear-gradient(to right, ${Array.from({ length: 4 }, (_, i) => `var(--${rampName}-${i + 1})`).join(', ')})`;
        const ticks = element('div', undefined, 'legend-ticks num');
        ticks.append(element('span', '0'), element('span', fmt(max / 2)), element('span', fmt(max)));
        const time = result.times[frameIndex];
        const timeText = quantity.startsWith('max') || quantity === 'timeOfMax' ? `${t.envelope} 0–${formatTime(result.times.at(-1)!)}`
          : formatTime(time);
        legend.append(element('strong', quantity === 'timeOfMax' ? `${t[quantity]} (${t.minutes})` : t[quantity]), bar, ticks,
          element('p', timeText, 'num'), element('p', provenanceSummary(built, t, demo), 'provenance-summary'), provenanceDetails(built, t));
        if (quantity === 'timeOfMax') legend.append(element('p', t.timeOfMaxNote));
        legend.append(element('p', t.wetBoundary, 'legend-wet-boundary'));
        map.dataset.frameTime = String(time);
      }
      // On the GPU path the vector canvas draws these above the depth overlay instead.
      if (map.dataset.depthRenderer !== 'gpu') layers.push(new PathLayer({ id: 'catchment',
        data: built.scenario.terrain.catchment.coordinates.map(path => ({ path })),
        getPath: d => d.path as [number, number][], getColor: [...themeColour('text'), 204],
        getWidth: vectorStyle.pathWidth, widthUnits: 'pixels' }));
      const k = built.outlet.index;
      if (map.dataset.depthRenderer !== 'gpu') layers.push(new ScatterplotLayer({ id: 'outlet',
        data: [{ position: cellCentre(terrain, k % grid.nx, Math.floor(k / grid.nx)) }],
        getPosition: d => d.position, getRadius: vectorStyle.outletRadius, radiusUnits: 'pixels',
        getFillColor: themeColour('water'), stroked: true, getLineColor: themeColour('casing'),
        lineWidthMinPixels: vectorStyle.markerWidth }));
    }
    if (points.length && map.dataset.depthRenderer !== 'gpu') {
      const data = points.map((position, i) => ({ position, label: String(i + 1) }));
      layers.push(new ScatterplotLayer({ id: 'points', data, getPosition: d => d.position,
        getRadius: vectorStyle.pointRadius, radiusUnits: 'pixels', getFillColor: themeColour('casing'),
        stroked: true, getLineColor: themeColour('text'), lineWidthMinPixels: vectorStyle.markerWidth }));
      layers.push(new TextLayer({ id: 'point-labels', data, getPosition: d => d.position,
        getText: d => d.label, getColor: themeColour('point-label'), getSize: vectorStyle.labelSize }));
    }
    if (section.length && map.dataset.depthRenderer !== 'gpu') {
      layers.push(new ScatterplotLayer({ id: 'section-endpoints', data: section,
        getPosition: d => d, getRadius: vectorStyle.sectionRadius, radiusUnits: 'pixels', getFillColor: themeColour('text') }));
      if (section.length === 2) layers.push(new PathLayer({ id: 'section', data: [section],
        getPath: d => d, getColor: themeColour('text'), getWidth: vectorStyle.pathWidth, widthUnits: 'pixels' }));
    }
    map.dataset.deckLayers = layers.filter(l => l.id !== 'basemap').map(l => l.id).join(' ');
    deck.setProps({ layers });
    overlayDraw();
  }
  return Object.assign(render, { destroy: () => { resizeObserver.disconnect(); overlay?.destroy(); vectors?.remove(); deck.finalize(); } });
}
