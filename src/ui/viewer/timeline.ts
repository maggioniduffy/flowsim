import { viewerStrings, type Language } from '../i18n';

/** Format simulation time as elapsed minutes and seconds. */
export function formatTime(time: number): string {
  const seconds = Math.floor(time);
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')} (${time} s)`;
}

/** Update native playback controls without replacing the focused range input. */
export function renderTimeline(
  root: HTMLElement, language: Language, times: number[], frame: number, playing: boolean,
  seek: (index: number) => void, toggle: () => void,
): void {
  const t = viewerStrings[language];
  if (!root.firstChild) {
    root.className = 'shell-timeline';
    root.dataset.testid = 'timeline';
    root.innerHTML = '<span class="timeline-label"></span><div class="timeline-body"><div class="timeline-row"><button class="replay-step" data-testid="replay-back"></button><button class="replay-play" data-testid="replay-play"></button><button class="replay-step" data-testid="replay-next"></button><input type="range" class="replay-range" data-testid="replay-range"><span class="num replay-time"></span></div></div>';
  }
  const label = root.querySelector<HTMLElement>('.timeline-label')!;
  const back = root.querySelector<HTMLButtonElement>('[data-testid="replay-back"]')!;
  const play = root.querySelector<HTMLButtonElement>('[data-testid="replay-play"]')!;
  const next = root.querySelector<HTMLButtonElement>('[data-testid="replay-next"]')!;
  const range = root.querySelector<HTMLInputElement>('input')!;
  label.textContent = t.timeline;
  back.setAttribute('aria-label', t.previous);
  next.setAttribute('aria-label', t.next);
  play.setAttribute('aria-label', playing ? t.pause : t.play);
  play.setAttribute('aria-pressed', String(playing));
  const icon = (path: string) => `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${path}" fill="currentColor"/></svg>`;
  back.innerHTML = icon('M2 2h2v12H2z M14 2v12L5 8z');
  next.innerHTML = icon('M12 2h2v12h-2z M2 2v12l9-6z');
  play.innerHTML = icon(playing ? 'M3 2h3v12H3z M10 2h3v12h-3z' : 'M3 2v12l10-6z');
  range.setAttribute('aria-label', t.simulationTime);
  range.min = '0';
  range.max = String(Math.max(0, times.length - 1));
  range.value = String(frame);
  range.style.setProperty('--p', `${times.length > 1 ? frame / (times.length - 1) * 100 : 0}%`);
  range.disabled = !times.length;
  back.disabled = !times.length || frame === 0;
  next.disabled = !times.length || frame === times.length - 1;
  play.disabled = !times.length;
  back.onclick = () => seek(frame - 1);
  next.onclick = () => seek(frame + 1);
  play.onclick = toggle;
  range.oninput = () => seek(Number(range.value));
  root.querySelector('.replay-time')!.textContent = times.length ? formatTime(times[frame]) : '—';
}
