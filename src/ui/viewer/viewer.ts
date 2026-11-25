import { initGpu } from '../../gpu/device';
import { normalizeOptions } from '../../core/scenario';
import { buildDemo } from '../../demo/demo-scenario';
import { loadScenarioFiles } from '../../results/load';
import { simulate, type RunResult } from '../../results/simulate';
import type { BuiltScenario } from '../../scenario/build';
import { element } from '../dom';
import { viewerStrings, type Language } from '../i18n';
import { createMap } from './map';
import { quantities, type Quantity } from './quantities';
import { renderTimeline } from './timeline';

type Theme = 'light' | 'dark';
type Context = { language: Language; theme: Theme };

/** Mount the viewer and update it when the host language or theme changes. */
export function mountViewer(container: HTMLElement, initial: Context): { update: (language: Language, theme: Theme) => void } {
  let { language, theme } = initial;
  let built: BuiltScenario | undefined, result: RunResult | undefined;
  let demo = false, running = false, progress = 0, message = '', error = '', backend = '';
  let frame = 0, dry = 0;
  let quantity: Quantity = 'depth';
  let timer: ReturnType<typeof setInterval> | undefined;
  let abort: AbortController | undefined;
  const notice = element('p', '', 'notice');
  notice.setAttribute('role', 'note');
  notice.dataset.testid = 'site-notice';
  const layout = element('div', undefined, 'viewer-layout');
  const mapCard = element('section', undefined, 'viewer-map-card');
  const map = element('div', undefined, 'viewer-map');
  map.dataset.deckLayers = '';
  map.dataset.frameTime = '';
  const legend = element('div', undefined, 'map-legend');
  const caption = element('div', undefined, 'map-caption');
  const timeline = element('footer');
  mapCard.append(map, legend, caption, timeline);
  const panel = element('aside', undefined, 'viewer-panel card');
  layout.append(mapCard, panel);
  container.replaceChildren(notice, layout);
  const drawMap = createMap(map, legend, caption);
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
    drawMap(built, result, frame, quantity, dry, language, theme, fit);
    renderTimeline(timeline, language, result?.times ?? [], frame, timer !== undefined, seek, toggle);
  }
  async function run(next: BuiltScenario, isDemo: boolean, controller: AbortController): Promise<void> {
    stop();
    frame = 0;
    dry = normalizeOptions(next.grid, next.state, next.options).dryThreshold;
    built = next;
    result = undefined;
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
      backend = gpu.ok ? 'GPU' : 'CPU';
      render();
      result = await simulate(next, {
        backend: gpu.ok ? 'gpu' : 'cpu',
        device: gpu.ok ? gpu.device : undefined,
        snapshotIntervalS: 60,
        signal: controller.signal,
        onProgress: (time, until) => {
          progress = until ? Math.round(time / until * 100) : 100;
          const bar = panel.querySelector<HTMLProgressElement>('progress');
          if (bar) {
            bar.value = progress;
            bar.setAttribute('aria-valuenow', String(progress));
          }
        },
      });
      frame = result.frames.length - 1;
      message = 'done';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') message = 'cancelled';
      else error = e instanceof Error ? e.message : String(e);
    } finally {
      running = false;
      render();
    }
  }
  function loadScenario(promise: (controller: AbortController) => Promise<BuiltScenario>, isDemo: boolean): void {
    running = true;
    abort = new AbortController();
    const controller = abort;
    render();
    void promise(controller).then(b => run(b, isDemo, controller), e => {
      running = false;
      error = e instanceof Error ? e.message : String(e);
      render();
    });
  }
  function render(): void {
    const t = viewerStrings[language];
    notice.textContent = t.notice;
    panel.replaceChildren();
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
    panel.append(control, element('h2', t.scenario));
    if (built) panel.append(element('p', built.scenario.name));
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
      loadScenario(() => loadScenarioFiles(files), false);
    };
    label.append(input);
    panel.append(demoButton, label, element('h2', t.run));
    if (backend) panel.append(element('p', backend === 'GPU' ? 'GPU' : t.cpu));
    if (running) {
      const bar = element('progress');
      bar.max = 100;
      bar.value = progress;
      bar.setAttribute('aria-label', t.running);
      bar.setAttribute('aria-valuenow', String(progress));
      const cancel = element('button', t.cancel, 'pill');
      cancel.onclick = () => abort?.abort();
      panel.append(bar, cancel);
    }
    if (message) {
      const status = element('p', message === 'done' ? t.done : t.cancelled);
      status.setAttribute('role', 'status');
      panel.append(status);
    }
    if (error) {
      const alert = element('p', error);
      alert.setAttribute('role', 'alert');
      panel.append(alert);
    }
    if (result?.intervalGrown) {
      panel.append(element('p', `${t.interval}: ${fmt(result.snapshotIntervalS)} s`));
    }
    if (built) {
      const prov = element('section', undefined, 'viewer-provenance');
      prov.dataset.testid = 'provenance';
      prov.append(element('h2', t.provenance));
      for (const p of built.provenance) {
        const detail = `${t[p.input]} · ${p.label} · ${p.source} · ${p.period || t.missing}`;
        prov.append(element('p', `${detail} · ${p.verified ? t.verified : t.unverified}`));
      }
      prov.append(element('p', built.outlet.auto ? t.outletAuto : t.outletGiven));
      prov.append(element('p', `${t.grid}: ${fmt(built.grid.nx)} × ${fmt(built.grid.ny)}`, 'num'));
      prov.append(element('p', `${t.cell}: ${fmt(built.grid.dx)} × ${fmt(built.grid.dy)} m`, 'num'));
      if (backend) prov.append(element('p', `${t.backend}: ${backend}`));
      if (demo) prov.append(element('p', t.synthetic));
      panel.append(prov);
    }
    renderMap();
  }
  render();
  return {
    update(nextLanguage, nextTheme) {
      language = nextLanguage;
      theme = nextTheme;
      render();
    },
  };
}
