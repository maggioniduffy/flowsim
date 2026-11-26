import { describe, expect, it, vi } from 'vitest';
import { basemapUrl, loadBasemap } from '../src/ui/viewer/basemap';

describe('CARTO basemap', () => {
  it('builds themed URLs with an encoded key', () => {
    expect(basemapUrl('light', 'a +')).toBe('https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}@2x.png?key=a%20%2B');
    expect(basemapUrl('dark', 'key')).toContain('/dark_all/');
  });
  it('does not import for an empty key', async () => {
    const importer = vi.fn();
    expect(await loadBasemap('  ', importer)).toBeUndefined();
    expect(importer).not.toHaveBeenCalled();
  });
  it('returns the imported layer and reports a failed import once', async () => {
    const layer = class {};
    expect(await loadBasemap('key', async () => ({ TileLayer: layer }))).toBe(layer);
    const report = vi.fn();
    expect(await loadBasemap('key', async () => { throw new Error('offline'); }, report)).toBeUndefined();
    expect(report).toHaveBeenCalledTimes(1);
  });
});
