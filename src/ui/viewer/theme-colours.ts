import type { RGB } from './colormap';

/** Parse a CSS hex colour in short or long form. */
export function parseColour(value: string): RGB {
  const hex = value.trim().replace(/^#/, '');
  const expanded = hex.length === 3 ? [...hex].map(c => c + c).join('') : hex;
  return [0, 2, 4].map(i => parseInt(expanded.slice(i, i + 2), 16)) as RGB;
}

/** Read a theme colour from the document. */
export function themeColour(name: string): RGB {
  return parseColour(getComputedStyle(document.documentElement).getPropertyValue(`--${name}`));
}

/** Read a numbered theme ramp. */
export function ramp(name: string, count: number): RGB[] {
  return Array.from({ length: count }, (_, i) => themeColour(`${name}-${i}`));
}

/** Sort colours from darkest to lightest using relative luminance. */
export function orderByLuminance(stops: RGB[]): RGB[] {
  const luminance = (rgb: RGB) => rgb.reduce((sum, channel, i) => {
    const c = channel / 255;
    return sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      * [0.2126, 0.7152, 0.0722][i];
  }, 0);
  return [...stops].sort ( (a, b) => luminance(a) - luminance(b));
}

/** Read the four visible stops used for wet data. */
export function dataRamp(name: string, read: (index: number) => RGB = i => themeColour(`${name}-${i}`)): RGB[] {
  return [1, 2, 3, 4].map(read);
}

/** Soften the relief under results, where the wet boundary uses the text colour. */
export function resultReliefStops(stops: RGB[], surface: RGB): RGB[] {
  return stops.map(([r, g, b]) => [
    Math.round(0.4 * r + 0.6 * surface[0]),
    Math.round(0.4 * g + 0.6 * surface[1]),
    Math.round(0.4 * b + 0.6 * surface[2]),
  ]);
}
