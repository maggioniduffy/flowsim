import { pointSeries, crossSection } from '../../results/sample';
import type { LonLat } from '../../results/geo';
import { lineChart } from '../chart';
import { addPoint, addSectionPoint } from './tools';
import { initGpu } from '../../gpu/device';
import { normalizeOptions } from '../../core/scenario';
import { buildDemo } from '../../demo/demo-scenario';
import { glo30Tiles, readGlo30 } from '../../terrain/glo30';
import { COPERNICUS_GLO30_MODIFIED_NOTICE } from '../../terrain/dem';
import { loadScenarioFiles } from '../../results/load';
import { simulate, type RunResult } from '../../results/simulate';
import type { BuiltScenario } from '../../scenario/build';
import { element } from '../dom';
import { viewerStrings, type Language } from '../i18n';
import { createMap } from './map';
import { clampSplit, splitFromKey, splitFromPointer } from './layout';
import { quantities, TIME_OF_MAX_MIN_DEPTH, type Quantity } from './quantities';
import { formatTime, renderTimeline } from './timeline';
import { provenanceDetails, provenanceSummary } from './provenance';

type Theme = 'light' | 'dark';
type Context = { language: Language; theme: Theme };
type ResultsTab = 'points' | 'section' | 'provenance';
const resultsTabs: ResultsTab[] = ['points', 'section', 'provenance'];
/** Fixed width of the controls rail in the wide layout (matches the grid column in style.css). */
const railWidth = 260;

/** Mount the viewer and update it when the host language or theme changes. */
export function mountViewer(container: HTMLElement, initial: Context): { update: (language: Language, theme: Theme) => void; destroy: () => void } {
  let { language, theme } = initial;
  let built: BuiltScenario | undefined, result: RunResult | undefined;
  let demo = false, running = false, progress = 0, message = '', error = '', backend = '';
  let frame = 0, dry = 0;
  let disposed = false;
  let download: { done: number; total: number } | undefined;
  let chosenFiles: string[] = [];
  let missingProxy = false;
  let quantity: Quantity = 'depth';
  let tool: 'pan' | 'point' | 'section' = 'pan';
  let points: LonLat[] = [], section: LonLat[] = [];
  let outside = false;
  let tab: ResultsTab = 'points';
  const split = { wide: 0.38, narrow: 0.45 };
  let timer: ReturnType<typeof setInterval> | undefined;
  let abort: AbortController | undefined;
  const layout = element('div', undefined, 'viewer-layout');
  const rail = element('nav', undefined, 'viewer-rail');
  const mapCard = element('section', undefined, 'viewer-map-card');
  const map = element('div', undefined, 'viewer-map');
  map.dataset.deckLayers = '';
  map.dataset.frameTime = '';
  const legend = element('div', undefined, 'map-legend');
  const caption = element('div', undefined, 'map-caption');
  const timeline = element('footer');
  mapCard.append(map, legend, caption);
  const mapColumn = element('div', undefined, 'viewer-mapcol');
  mapColumn.append(mapCard, timeline);
  const divider = element('button', undefined, 'viewer-divider');
  divider.type = 'button';
  divider.dataset.testid = 'viewer-divider';
  const results = element('section', undefined, 'viewer-results');
  results.dataset.testid = 'viewer-results';
  const resultsHead = element('div', undefined, 'viewer-results-head');
  const tabs = element('div', undefined, 'viewer-tabs');
  tabs.setAttribute('role', 'tablist');
  const notice = element('p', '', 'notice');
  notice.setAttribute('role', 'note');
  notice.dataset.testid = 'site-notice';
  const source = element('p', '', 'viewer-source');
  source.dataset.testid = 'viewer-source';
  resultsHead.append(tabs, notice, source);
  const panes: Record<ResultsTab, HTMLElement> = {
    points: element('div', undefined, 'viewer-pane'),
    section: element('div', undefined, 'viewer-pane'),
    provenance: element('div', undefined, 'viewer-pane'),
  };
  panes.points.dataset.testid = 'viewer-charts';
  panes.section.dataset.testid = 'viewer-section';
  for (const name of resultsTabs) {
    panes[name].setAttribute('role', 'tabpanel');
    panes[name].tabIndex = 0;
    panes[name].dataset.pane = name;
    panes[name].id = `viewer-pane-${name}`;
    panes[name].setAttribute('aria-labelledby', `viewer-tab-${name}`);
  }
  results.append(resultsHead, panes.points, panes.section, panes.provenance);
  layout.append(rail, mapColumn, divider, results);
  container.replaceChildren(layout);
  const narrow = matchMedia('(max-width: 800px)');
  // Account for the divider and grid gaps as well as the fixed rail.
  const reserved = () => narrow.matches ? 0 : (railWidth + 10 + 3 * 4) / Math.max(1, layout.clientWidth);
  function applySplit(): void {
    layout.style.setProperty('--rw', `${(split.wide * 100).toFixed(2)}%`);
    layout.style.setProperty('--rh', `${(split.narrow * 100).toFixed(2)}%`);
  }
  function setSplit(fraction: number): void {
    split[narrow.matches ? 'narrow' : 'wide'] = clampSplit(fraction, reserved());
    applySplit();
  }
  const currentSplit = () => narrow.matches ? split.narrow : split.wide;
  divider.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    divider.setPointerCapture(e.pointerId);
    divider.classList.add('drag');
  });
  divider.addEventListener('pointermove', e => {
    if (!divider.classList.contains('drag')) return;
    const box = layout.getBoundingClientRect();
    setSplit(narrow.matches ? splitFromPointer(e.clientY, box.top, box.height, 0)
      : splitFromPointer(e.clientX, box.left, box.width, reserved()));
  });
  const endDrag = () => divider.classList.remove('drag');
  divider.addEventListener('pointerup', endDrag);
  divider.addEventListener('pointercancel', endDrag);
  divider.addEventListener('lostpointercapture', endDrag);
  divider.addEventListener('keydown', e => {
    const next = splitFromKey(currentSplit(), e.key, reserved());
    if (next === undefined) return;
    e.preventDefault();
    setSplit(next);
  });
  applySplit();
  const layoutObserver = new ResizeObserver(() => {
    split.wide = clampSplit(split.wide, reserved());
    applySplit();
  });
  layoutObserver.observe(layout);
  const drawMap = createMap(map, legend, caption, coordinate => {
    if (!result || !built || tool === 'pan') return;
    if (tool === 'point') {
      outside = !pointSeries(result, built, ...coordinate);
      if (!outside) points = addPoint(points, coordinate);
    } else section = addSectionPoint(section, coordinate);
    render();
  });
  const fmt = (v: number) => new Intl.NumberFormat(language, { maximumFractionDigits: 2 }).format(v);
  function stop(): void {
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  }
  function seek(index: number): void {
    if (!result) return;
    frame = Math.max(0, Math.min(index, result.frames.length - 1));
    if (frame === result.frames.length - 1) stop();
    renderMap();
  }
  function toggle(): void {
    if (!result) return;
    if (timer !== undefined) stop();
    else {
      if (frame === result.frames.length - 1) frame = 0;
      timer = setInterval(() => seek(frame + 1), 250);
    }
    renderMap();
  }
  function renderMap(fit = false): void {
    drawMap(built, result, frame, quantity, dry, language, theme, fit, points, section);
    renderCharts();
    renderTimeline(timeline, language, result?.times ?? [], frame, timer !== undefined, seek, toggle);
  }
  async function run(next: BuiltScenario, isDemo: boolean, controller: AbortController): Promise<void> {
    stop();
    frame = 0;
    dry = normalizeOptions(next.grid, next.state, next.options).dryThreshold;
    download = undefined;
    built = next;
    for (const buffer of result?.gpuDepth?.frames ?? []) buffer.destroy();
    result = undefined;
    points = []; section = []; outside = false;
    demo = isDemo;
    error = '';
    message = '';
    running = true;
    progress = 0;
    abort = controller;
    render();
    renderMap(true);
    try {
      const gpu = await initGpu();
      if (disposed) return;
      if (gpu.ok) gpu.device.addEventListener('uncapturederror', event => console.error('WebGPU validation:', event.error.message));
      backend = gpu.ok ? 'GPU' : 'CPU';
      render();
      result = await simulate(next, {
        backend: gpu.ok ? 'gpu' : 'cpu',
        device: gpu.ok ? gpu.device : undefined,
        snapshotIntervalS: 60,
        keepGpuDepth: gpu.ok,
        signal: controller.signal,
        onProgress: (time, until) => {
          progress = until ? Math.round(time / until * 100) : 100;
          const bar = rail.querySelector<HTMLProgressElement>('progress');
          if (bar) {
            bar.value = progress;
            bar.setAttribute('aria-valuenow', String(progress));
          }
        },
      });
      if (disposed) {
        for (const buffer of result.gpuDepth?.frames ?? []) buffer.destroy();
        result = undefined;
        return;
      }
      frame = result.frames.length - 1;
      message = 'done';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') message = 'cancelled';
      else error = e instanceof Error ? e.message : String(e);
    } finally {
      running = false;
      if (!disposed) render();
    }
  }
  function loadScenario(promise: (controller: AbortController) => Promise<BuiltScenario>, isDemo: boolean): void {
    stop();
    for (const buffer of result?.gpuDepth?.frames ?? []) buffer.destroy();
    result = undefined;
    running = true;
    error = ''; message = ''; missingProxy = false; download = undefined;
    abort = new AbortController();
    const controller = abort;
    render();
    void promise(controller).then(b => {
      controller.signal.throwIfAborted();
      return run(b, isDemo, controller);
    }).catch(e => {
      running = false; download = undefined;
      if (e instanceof DOMException && e.name === 'AbortError') message = 'cancelled';
      else if (e instanceof Error && e.message === 'glo30: requires options.demProvider') missingProxy = true;
      else error = e instanceof Error ? e.message : String(e);
      render();
    });
  }
  function renderCharts(): void {
    const t = viewerStrings[language];
    const scroll = { points: panes.points.scrollTop, section: panes.section.scrollTop };
    const root = panes.points, sectionRoot = panes.section;
    root.replaceChildren();
    sectionRoot.replaceChildren();
    if (!result || !built) {
      root.append(element('p', t.noRun, 'muted'));
      sectionRoot.append(element('p', t.noRun, 'muted'));
      return;
    }
    const provenance = provenanceSummary(built, t);
    if (points.length) {
      points.forEach((point, index) => {
        const sample = pointSeries(result!, built!, ...point);
        if (!sample) return;
        const card = element('section', undefined, 'point-card');
        card.append(element('h3', `${index + 1} · ${point[0].toFixed(5)}, ${point[1].toFixed(5)}`, 'num'));
        for (const [name, values] of [[t.depth, sample.depth], [t.speed, sample.speed],
          [t.unitQ, sample.unitQ]] as const) {
          card.append(lineChart({ title: name, xLabel: t.timeMin, yLabel: name, language,
            cursorX: result!.times[frame] / 60,
            series: [{ name, style: 'water', values: values.map((v, i) => [sample.times[i] / 60, v]) }] }));
        }
        const maxTime = sample.max.h >= Math.fround(TIME_OF_MAX_MIN_DEPTH) ? formatTime(sample.max.tMaxH) : '—';
        card.append(element('p', `${t.envelope}: ${t.depth} ${fmt(sample.max.h)} · ${t.speed} ${fmt(sample.max.speed)} · ${t.unitQ} ${fmt(sample.max.unitQ)} · ${t.timeOfMax}: ${maxTime}`, 'num'),
          element('p', t.timeOfMaxNote),
          element('p', provenance, 'provenance-summary'), provenanceDetails(built!, t));
        const remove = element('button', t.remove, 'pill');
        remove.onclick = () => { points = points.filter((_, i) => i !== index); render(); };
        card.append(remove); root.append(card);
      });
      const clear = element('button', t.clearPoints, 'pill wide');
      clear.onclick = () => { points = []; render(); };
      root.append(clear);
    } else root.append(element('p', t.emptyPoints, 'muted'));
    if (section.length === 2) {
      const samples = crossSection(result, built, section[0], section[1], frame);
      if (samples.length === 0) {
        const status = element('p', t.outside, 'wide');
        status.setAttribute('role', 'status');
        sectionRoot.append(status);
      } else {
        const length = samples[samples.length - 1].distance;
        const chart = lineChart({ title: t.crossSection, xLabel: t.distance, yLabel: t.elevation, language,
          series: [
            { name: t.bed, style: 'bed', values: samples.map(s => [s.distance, s.bed]) },
            { name: t.surface, style: 'surface', values: samples.map(s => [s.distance, s.surface]) },
            { name: t.maxSurface, style: 'max', values: samples.map(s => [s.distance, s.maxSurface]) },
          ] });
        chart.classList.add('wide');
        chart.append(element('p', `${formatTime(result.times[frame])} · ${t.length}: ${fmt(length)} m · ${t.sampling} ${fmt(samples.length > 1 ? (length - samples[0].distance) / (samples.length - 1) : 0)} m`, 'section-caption'),
          element('p', provenance, 'provenance-summary'), provenanceDetails(built, t));
        const depthChart = lineChart({ title: t.sectionDepth, xLabel: t.distance, yLabel: t.depth, language,
          series: [
            { name: t.depth, style: 'water', values: samples.map(s => [s.distance, s.surface - s.bed]) },
            { name: t.maxDepth, style: 'max', values: samples.map(s => [s.distance, s.maxSurface - s.bed]) },
          ] });
        depthChart.classList.add('wide');
        sectionRoot.append(chart, depthChart);
      }
    } else sectionRoot.append(element('p', t.emptySection, 'muted'));
    panes.points.scrollTop = scroll.points;
    panes.section.scrollTop = scroll.section;
  }
  function renderResults(): void {
    const t = viewerStrings[language];
    notice.textContent = t.notice;
    divider.setAttribute('aria-label', t.resizeResults);
    const labels: Record<ResultsTab, string> = { points: t.points, section: t.section, provenance: t.provenance };
    tabs.replaceChildren();
    tabs.setAttribute('aria-label', t.results);
    for (const name of resultsTabs) {
      const button = element('button', labels[name]);
      button.type = 'button';
      button.id = `viewer-tab-${name}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', panes[name].id);
      button.tabIndex = tab === name ? 0 : -1;
      button.setAttribute('aria-selected', String(tab === name));
      button.dataset.testid = `tab-${name}`;
      button.onclick = () => { tab = name; renderResults(); tabs.querySelector<HTMLButtonElement>(`#viewer-tab-${name}`)?.focus(); };
      button.onkeydown = e => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
        e.preventDefault();
        const index = resultsTabs.indexOf(name);
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? resultsTabs.length - 1
          : (index + (e.key === 'ArrowRight' ? 1 : -1) + resultsTabs.length) % resultsTabs.length;
        tab = resultsTabs[next];
        renderResults();
        tabs.querySelector<HTMLButtonElement>(`#viewer-tab-${tab}`)?.focus();
      };
      tabs.append(button);
      panes[name].hidden = tab !== name;
    }
    const summary = built ? `${demo ? `${t.synthetic} · ` : ''}${provenanceSummary(built, t)}` : '';
    source.textContent = summary;
    source.title = summary;
    source.hidden = !summary;
    const pane = panes.provenance;
    const provenanceScroll = pane.scrollTop;
    pane.replaceChildren();
    if (!built) {
      pane.append(element('p', t.noRun, 'muted'));
      return;
    }
    const prov = element('section', undefined, 'viewer-provenance');
    prov.dataset.testid = 'provenance';
    prov.append(element('h2', t.provenance));
    const list = element('dl', undefined, 'provenance-list');
    for (const p of built.provenance) {
      list.append(element('dt', t[p.input]));
      const detail = element('dd');
      detail.append(element('div', p.label && p.label !== p.source ? `${p.source} · ${p.label}` : p.source),
        element('div', p.period || t.missing),
        element('span', p.verified ? t.verified : t.unverified, 'provenance-chip'));
      if (p.input === 'terrain' && built.scenario.terrain.dem.uri.startsWith('glo30:')) {
        detail.append(element('div', COPERNICUS_GLO30_MODIFIED_NOTICE));
        if (p.missingTiles?.length) detail.append(element('div', `${t.gloMissingTiles}: ${p.missingTiles.join(', ')}`));
      }
      list.append(detail);
    }
    prov.append(list, element('p', built.outlet.auto ? t.outletAuto : t.outletGiven));
    const grid = element('p', `${t.grid}: `);
    grid.append(element('span', `${fmt(built.grid.nx)} × ${fmt(built.grid.ny)}`, 'num'));
    const cell = element('p', `${t.cell}: `);
    cell.append(element('span', `${fmt(built.grid.dx)} × ${fmt(built.grid.dy)}`, 'num'), document.createTextNode(' m'));
    prov.append(grid, cell);
    if (backend) prov.append(element('p', `${t.backend}: ${backend}`));
    if (demo) prov.append(element('p', t.synthetic));
    pane.append(prov);
    pane.scrollTop = provenanceScroll;
  }
  function block(title: string): HTMLElement {
    const section = element('section', undefined, 'rail-block');
    section.append(element('h2', title));
    return section;
  }
  function render(): void {
    const t = viewerStrings[language];
    rail.replaceChildren();
    rail.setAttribute('aria-label', t.controls);
    const control = element('div', undefined, 'segmented');
    control.setAttribute('role', 'group');
    control.setAttribute('aria-label', t.quantity);
    for (const option of quantities) {
      const button = element('button', t[option]);
      button.setAttribute('aria-pressed', String(quantity === option));
      button.onclick = () => {
        quantity = option;
        render();
      };
      control.append(button);
    }
    const tools = element('div', undefined, 'segmented');
    tools.setAttribute('role', 'group');
    tools.setAttribute('aria-label', t.tool);
    for (const option of ['pan', 'point', 'section'] as const) {
      const button = element('button', t[option]);
      button.disabled = !result;
      button.setAttribute('aria-pressed', String(tool === option));
      button.onclick = () => {
        tool = option;
        outside = false;
        if (option === 'point') tab = 'points';
        if (option === 'section') tab = 'section';
        render();
      };
      tools.append(button);
    }
    const scenario = block(t.scenario);
    if (built) scenario.append(element('p', built.scenario.name, 'rail-meta'));
    const demoButton = element('button', t.demo, 'pill primary');
    demoButton.disabled = running;
    demoButton.onclick = () => loadScenario(() => buildDemo(), true);
    const label = element('label', t.load, 'viewer-file');
    const input = element('input');
    input.type = 'file';
    input.multiple = true;
    input.disabled = running;
    input.accept = '.json,.tif,.tiff';
    input.onchange = () => {
      if (!input.files?.length) return;
      const files = Array.from(input.files);
      chosenFiles = files.map(f => f.name);
      loadScenario(controller => loadScenarioFiles(files, {
        demProvider: import.meta.env.VITE_DEM_PROXY_URL ? async (_spec, bbox) => {
          download = { done: 0, total: glo30Tiles(bbox).length }; render();
          return readGlo30(bbox, import.meta.env.VITE_DEM_PROXY_URL!, {
            signal: controller.signal, onProgress: (done, total) => { download = { done, total }; render(); },
          });
        } : undefined,
      }), false);
    };
    const picker = element('span', t.chooseFiles, 'pill');
    picker.setAttribute('aria-hidden', 'true');
    const chosen = element('span', chosenFiles.length === 0 ? t.noFiles
      : chosenFiles.length === 1 ? chosenFiles[0] : `${chosenFiles.length} ${t.filesChosen}`, 'viewer-file-name');
    chosen.title = chosenFiles.join(', ');
    const row = element('span', undefined, 'viewer-file-row');
    row.append(picker, chosen);
    label.append(input, row);
    const actions = element('div', undefined, 'rail-row');
    actions.append(demoButton, label);
    scenario.append(actions);
    const runBlock = block(t.run);
    if (backend) runBlock.append(element('p', backend === 'GPU' ? 'GPU' : t.cpu, 'rail-meta'));
    if (running) {
      if (download) {
        const status = element('p', `${t.gloProgress}: ${download.done}/${download.total} ${t.gloTiles}`);
        status.setAttribute('role', 'status'); runBlock.append(status);
      }
      const bar = element('progress');
      bar.max = 100;
      bar.value = progress;
      bar.setAttribute('aria-label', t.running);
      bar.setAttribute('aria-valuenow', String(progress));
      const cancel = element('button', t.cancel, 'pill');
      cancel.onclick = () => abort?.abort();
      runBlock.append(bar, cancel);
    }
    if (message) {
      const status = element('p', message === 'done' ? t.done : t.cancelled);
      status.setAttribute('role', 'status');
      runBlock.append(status);
    }
    if (error || missingProxy) {
      const alert = element('p', missingProxy ? t.gloMissingProxy : error);
      alert.setAttribute('role', 'alert');
      runBlock.append(alert);
    }
    if (result?.intervalGrown) {
      runBlock.append(element('p', `${t.interval}: ${fmt(result.snapshotIntervalS)} s`, 'rail-meta'));
    }
    rail.append(element('p', t.intro, 'rail-intro'), scenario, runBlock);
    if (result) {
      const view = block(t.view);
      view.append(control, element('p', t[`hint_${quantity}`], 'rail-hint'), tools);
      if (outside) {
        const status = element('p', t.outside);
        status.setAttribute('role', 'status');
        view.append(status);
      }
      rail.append(view);
    }
    renderResults();
    renderMap();
  }
  render();
  const observer = new MutationObserver(() => { if (!container.isConnected) destroy(); });
  observer.observe(document, { childList: true, subtree: true });
  function destroy(): void {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    layoutObserver.disconnect();
    abort?.abort(); stop();
    for (const buffer of result?.gpuDepth?.frames ?? []) buffer.destroy();
    result = undefined;
    drawMap.destroy();
  }
  return {
    destroy,
    update(nextLanguage, nextTheme) {
      language = nextLanguage;
      theme = nextTheme;
      render();
    },
  };
}
