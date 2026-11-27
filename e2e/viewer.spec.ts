import { expect, test } from '@playwright/test';
test('viewer runs the demo and translates its provenance', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/viewer');
  const notice = page.getByTestId('site-notice');
  await expect(notice).toContainText('Modelo verificado con casos de referencia');
  await expect(notice.getByRole('button')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  await expect(page.locator('[data-deck-layers]')).toHaveAttribute('data-depth-renderer', /gpu|bitmap/);
  const map = page.locator('[data-deck-layers]');
  const end = Number(await map.getAttribute('data-frame-time'));
  await page.getByTestId('replay-back').click();
  expect(Number(await map.getAttribute('data-frame-time'))).toBeLessThan(end);
  const range = page.getByTestId('replay-range');
  await range.fill('0');
  await expect(map).toHaveAttribute('data-frame-time', '0');
  await expect(page.locator('.replay-time')).toContainText('00:00');
  await page.getByTestId('replay-play').click();
  await expect.poll(async () => Number(await map.getAttribute('data-frame-time'))).toBeGreaterThan(0);
  await page.getByTestId('replay-play').click();
  await page.getByRole('button', { name: 'Calado máximo (m)', exact: true }).click();
  await expect(map).toHaveAttribute('data-quantity', 'maxDepth');
  await expect(page.locator('.map-legend')).toContainText('envolvente');
  await page.getByRole('button', { name: 'Tiempo del calado máximo' }).click();
  await expect(map).toHaveAttribute('data-quantity', 'timeOfMax');
  await expect(page.locator('.map-legend')).toContainText('min');
  await expect(page.locator('.map-legend')).toContainText('sólo celdas con calado máximo ≥ 1 cm');
  await range.fill('2');
  const beforeKey = Number(await map.getAttribute('data-frame-time'));
  await range.focus();
  await range.press('ArrowLeft');
  expect(Number(await map.getAttribute('data-frame-time'))).toBeLessThan(beforeKey);
  await page.getByRole('button', { name: 'Punto', exact: true }).click();
  const canvas = map.locator('canvas:not(.gpu-depth-overlay)');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const depth = page.getByRole('img', { name: /Calado/ });
  await expect(depth).toBeVisible({ timeout: 30000 });
  await expect(depth.locator('polyline')).not.toHaveCount(0);
  await expect(page.locator('.point-card')).toContainText(/Tiempo del calado máximo: (\d{2}:\d{2}|—)/);
  await canvas.click({ position: { x: 20, y: box.height / 2 } });
  await expect(page.getByRole('status').filter({ hasText: 'Fuera de la cuenca' })).toBeVisible();
  await page.getByRole('button', { name: 'Sección', exact: true }).click();
  await canvas.click({ position: { x: box.width / 2 - 20, y: box.height / 2 } });
  // Separate the endpoints in time so they are two clicks, not a double tap.
  await page.waitForTimeout(600);
  await canvas.click({ position: { x: box.width / 2 + 20, y: box.height / 2 } });
  const section = page.getByRole('img', { name: /Sección transversal/ });
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('aria-label', /Lecho.*Superficie del agua.*Superficie máxima/);
  const sectionCaption = section.locator('..').locator('p');
  const oldCaption = await sectionCaption.textContent();
  await range.focus();
  await range.fill('3');
  await expect(sectionCaption).not.toHaveText(oldCaption!);
  await expect(range).toBeFocused();
  await expect(page.getByTestId('provenance')).toContainText('caso sintético');
  await expect(page.getByTestId('provenance')).toContainText('sin verificar');
  await page.getByTestId('language-toggle').click();
  await expect(notice).toContainText('Model verified against reference cases');
  await expect(page.getByTestId('provenance')).toContainText('Sources and period');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
test('runs on CPU without WebGPU', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto('/viewer');
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  await expect(page.getByText('CPU (WebGPU no disponible)')).toBeVisible();
  await expect(page.locator('[data-deck-layers]')).toHaveAttribute('data-depth-renderer', 'bitmap');
});
test('dark narrow viewport fits', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/viewer');
  await page.getByTestId('theme-toggle').click();
  await expect(page.getByTestId('site-notice')).toBeVisible();
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  expect((await page.getByTestId('replay-range').boundingBox())!.width).toBeGreaterThanOrEqual(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('loads a GLO-30 scenario through the proxy', async ({ page }) => {
  test.setTimeout(300_000);
  const { demoDem, DEMO_SCENARIO } = await import('../src/demo/demo-scenario');
  const bytes = Buffer.from(demoDem());
  const tile = 'Copernicus_DSM_COG_10_S39_00_W069_00_DEM';
  await page.route('http://dem-proxy.test/**', async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'HEAD, GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Range',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
      'Accept-Ranges': 'bytes' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (new URL(request.url()).pathname !== `/${tile}/${tile}.tif`)
      return route.fulfill({ status: 404, headers });
    if (request.method() === 'HEAD') {
      await new Promise(resolve => setTimeout(resolve, 500));
      return route.fulfill({ status: 200, headers: { ...headers, 'Content-Length': String(bytes.length) } });
    }
    const range = request.headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    if (range) {
      const start = Number(range[1]), end = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
      return route.fulfill({ status: 206, headers: { ...headers,
        'Content-Range': `bytes ${start}-${end}/${bytes.length}`, 'Content-Length': String(end - start + 1) },
      body: bytes.subarray(start, end + 1) });
    }
    return route.fulfill({ status: 200, headers, body: bytes });
  });
  await page.goto('/viewer');
  const scenario = { ...DEMO_SCENARIO, terrain: { ...DEMO_SCENARIO.terrain,
    dem: { ...DEMO_SCENARIO.terrain.dem, uri: 'glo30:auto' } } };
  await page.locator('input[type=file]').setInputFiles({ name: 'scenario.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)) });
  await expect(page.getByRole('status').filter({ hasText: 'Descargando GLO-30' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Ejecución completada' })).toBeVisible({ timeout: 180000 });
  await expect(page.getByTestId('provenance')).toContainText('© DLR e.V. 2010-2014');
  await expect(page.getByTestId('provenance')).toContainText('produced using Copernicus WorldDEM-30');
});

test('GPU depth overlay renders the demo or falls back to the bitmap', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', message => { logs.push(`${message.type()}: ${message.text()}`); if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/viewer');
  const available = await page.evaluate(async () => !!navigator.gpu && !!(await navigator.gpu.requestAdapter()));
  if (!available) test.skip(true, 'WebGPU acquisition unavailable');
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  const map = page.locator('[data-deck-layers]');
  // Let a device loss caused by WebGPU canvas presentation settle before reading the renderer.
  await page.waitForTimeout(2000);
  expect(await map.getAttribute('data-depth-overlay-error'), 'overlay construction error').toBeNull();
  expect(errors.filter(error => /webgpu|validation|wgsl/i.test(error))).toEqual([]);
  const renderer = await map.getAttribute('data-depth-renderer');
  console.log(`Overlay outcome: ${JSON.stringify({ renderer, logs: logs.filter(l => /overlay|lost/i.test(l)) })}`);
  if (renderer === 'gpu') {
    const overlay = map.locator('canvas.gpu-depth-overlay');
    await expect(overlay).toHaveCount(1);
    const pixels = await overlay.evaluate(canvas => (canvas as HTMLCanvasElement & { probeDepth: () => Promise<number> }).probeDepth());
    expect(pixels).toBeGreaterThan(0);
  } else {
    // WebGPU canvas presentation unavailable (headless SwiftShader; also seen on Linux/NVIDIA, plan L26):
    // the device must have been lost, and the depth must still be drawn as a bitmap layer.
    expect(logs.some(l => /GPU depth overlay: device lost/.test(l))).toBe(true);
    expect(renderer).toBe('bitmap');
    await expect(map).toHaveAttribute('data-deck-layers', /\bresult\b/);
    test.info().annotations.push({ type: 'fallback', description: 'WebGPU canvas presentation unavailable; bitmap used' });
  }
  await page.getByRole('button', { name: 'Calado máximo (m)', exact: true }).click();
  await expect(map).toHaveAttribute('data-depth-renderer', 'bitmap');
});
