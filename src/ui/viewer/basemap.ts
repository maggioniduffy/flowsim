export function basemapUrl(theme: 'light' | 'dark', key: string): string {
  return `https://basemaps.cartocdn.com/rastertiles/${theme === 'light' ? 'light_all' : 'dark_all'}/{z}/{x}/{y}@2x.png?key=${encodeURIComponent(key)}`;
}

export async function loadBasemap<T>(key: string, importer: () => Promise<{ TileLayer: T }>,
  report: (error: unknown) => void = error => console.error('Failed to load CARTO basemap', error)): Promise<T | undefined> {
  if (!key.trim()) return undefined;
  try {
    return (await importer()).TileLayer;
  } catch (error) {
    report(error);
    return undefined;
  }
}
