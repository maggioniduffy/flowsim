import { plotChart, type PlotOptions } from './plot/chart';

export { svgNode } from './plot/svg';

/** Render a viewer chart with a key only when there are several series. */
export function lineChart(options: PlotOptions): HTMLElement {
  return plotChart(options, 'viewer');
}
