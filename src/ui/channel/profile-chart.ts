import { plotChart, type PlotOptions } from "../plot/chart";

/** Render a channel profile with a key for its hydraulic traces. */
export function channelProfileChart(options: PlotOptions): HTMLElement {
  return plotChart(options, "channel");
}
