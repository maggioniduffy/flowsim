import type { BuiltScenario } from '../../scenario/build';
import { element } from '../dom';
import type { viewerStrings } from '../i18n';

type Strings = (typeof viewerStrings)[keyof typeof viewerStrings];

/** Summarize the scenario's recorded sources and periods. */
export function provenanceSummary(built: BuiltScenario, t: Strings, demo = false): string {
  if (demo) return t.demoProvenance;
  const entries = built.provenance.map(p => {
    let short = p.label;
    if (short.length > 40 || !short) {
      const first = p.source.split(/;| \(| provided/)[0];
      short = first.slice(0, 40) + (first.length < p.source.length || first.length > 40 ? '…' : '');
    }
    return `${t[p.input]}: ${short}${p.period ? ` · ${p.period}` : ''}`;
  });
  return entries.join(' | ') + (built.provenance.some(p => !p.verified) ? ` · ${t.notice}` : '');
}

/** Show the complete source and period for each input. */
export function provenanceDetails(built: BuiltScenario, t: Strings): HTMLDetailsElement {
  const details = element('details', undefined, 'provenance-details');
  details.append(element('summary', t.provenance));
  for (const p of built.provenance) {
    const label = p.label && !p.source.includes(p.label) ? `${p.label} · ` : '';
    details.append(element('div', `${t[p.input]}: ${label}${p.source} · ${p.period || t.missing}`));
  }
  return details;
}
