import { expect, test } from '@playwright/test';
test('viewer runs the demo and translates its provenance', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/viewer');
  const notice = page.getByTestId('site-notice');
  await expect(notice).toContainText('Modelo verificado con casos de referencia');
  await expect(notice.getByRole('button')).toHaveCount(0);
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
  await page.getByRole('button', { name: 'Tirante máximo (m)', exact: true }).click();
  await expect(map).toHaveAttribute('data-quantity', 'maxDepth');
  await expect(page.locator('.map-legend')).toContainText('envolvente');
  await page.getByRole('button', { name: 'Tiempo del tirante máximo' }).click();
  await expect(map).toHaveAttribute('data-quantity', 'timeOfMax');
  await expect(page.locator('.map-legend')).toContainText('min');
  await expect(page.locator('.map-legend')).toContainText('sólo celdas con tirante máximo ≥ 1 cm');
  await expect(page.locator('.map-legend .provenance-summary')).toContainText('Caso sintético');
  await expect(page.locator('.map-legend details > summary')).toHaveText('Fuentes y período');
  await range.fill('2');
  const beforeKey = Number(await map.getAttribute('data-frame-time'));
  await range.focus();
  await range.press('ArrowLeft');
  expect(Number(await map.getAttribute('data-frame-time'))).toBeLessThan(beforeKey);
  await page.getByRole('button', { name: 'Punto', exact: true }).click();
  const canvas = map.locator('canvas:not(.gpu-depth-overlay)');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const depth = page.getByRole('img', { name: /Tirante/ });
  await expect(depth).toBeVisible({ timeout: 30000 });
  await expect(depth.locator('polyline')).not.toHaveCount(0);
  await expect(page.locator('.point-envelope dt').last()).toHaveText('Tiempo del tirante máximo');
  await expect(page.locator('.point-envelope dd').last()).toHaveText(/^(\d{2}:\d{2}|—)$/);
  await canvas.click({ position: { x: 20, y: box.height / 2 } });
  await expect(page.getByRole('status').filter({ hasText: 'Fuera de la cuenca' })).toBeVisible();
  await page.getByRole('button', { name: 'Sección', exact: true }).click();
  await expect(map).toHaveAttribute('data-depth-renderer', /^(gpu|bitmap)$/);
  await canvas.click({ position: { x: box.width / 2 - 20, y: box.height / 2 } });
  await expect(map).toHaveAttribute('data-deck-layers', /\bsection-endpoints\b/);
  await canvas.click({ position: { x: box.width / 2 + 20, y: box.height / 2 } });
  const section = page.getByRole('img', { name: /Sección transversal/ });
  await expect(section).toBeVisible();
  await expect(section).toHaveAttribute('aria-label', /Lecho.*Superficie del agua.*Superficie máxima/);
  await expect(page.getByRole('img', { name: /Tirante a lo largo de la sección/ })).toBeVisible();
  const sectionCaption = section.locator('..').locator('.section-caption');
  const oldCaption = await sectionCaption.textContent();
  await range.focus();
  await range.fill('3');
  await expect(sectionCaption).not.toHaveText(oldCaption!);
  await expect(range).toBeFocused();
  const noPageScroll = () => page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1);
  expect(await noPageScroll()).toBe(true);
  await expect(page.getByTestId('viewer-source')).toContainText('Caso sintético');
  await page.getByTestId('tab-provenance').click();
  await expect(page.getByTestId('provenance')).toContainText('caso sintético');
  await expect(page.getByTestId('provenance')).toContainText('sin verificar');
  await page.getByTestId('preferences-menu').click();
  await page.getByTestId('language-toggle').click();
  await expect(notice).toContainText('Model verified against reference cases');
  await expect(page.getByTestId('provenance')).toContainText('Sources and period');
  await expect(page.getByTestId('tab-provenance')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(await noPageScroll()).toBe(true);
});

for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
  test(`viewer fills the viewport without page scroll at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/viewer');
    await expect(page.getByTestId('viewer-results')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // Only the active results pane scrolls.
    const pane = page.locator('[data-pane="points"]');
    expect(await pane.evaluate(el => getComputedStyle(el).overflowY)).toBe('auto');
    expect(await pane.evaluate(el => {
      const filler = document.createElement('div');
      filler.style.height = `${innerHeight * 2}px`;
      el.append(filler);
      el.scrollTop = 100;
      const scrolled = el.scrollTop > 0 && window.scrollY === 0;
      filler.remove();
      return scrolled;
    })).toBe(true);
    expect(await page.locator('[data-pane="section"]').isHidden()).toBe(true);
    const box = (await page.locator('.viewer-layout').boundingBox())!;
    // The user requested more space around the large cards, including 24 px side margins on desktop.
    expect(box.x).toBeLessThanOrEqual(24);
    // The layout starts at 92 px on desktop and 112 px with the two-row narrow header.
    expect(box.y).toBeLessThanOrEqual(size.width > 800 ? 96 : 120);
    if (size.width <= 800) {
      const brand = (await page.locator('.topbar .brand').boundingBox())!;
      const menu = (await page.getByTestId('preferences-menu').boundingBox())!;
      expect(menu.y).toBe(brand.y);
      expect(menu.x).toBeGreaterThanOrEqual(brand.x + brand.width);
      const linkTops = await page.getByRole('navigation', { name: 'Navegación principal' })
        .getByRole('link').evaluateAll(links => links.map(link => link.getBoundingClientRect().top));
      expect(new Set(linkTops).size).toBe(1);
      expect(linkTops[0]).toBeGreaterThanOrEqual(brand.y + brand.height);
    }
    // The map fills its card, also after the layout changes.
    const map = page.locator('.viewer-map');
    const canvas = map.locator('canvas');
    await expect(canvas).toBeVisible();
    const before = (await canvas.boundingBox())!;
    const mapBox = (await map.boundingBox())!;
    expect(Math.abs(before.width - mapBox.width)).toBeLessThanOrEqual(1);
    await page.getByTestId('viewer-divider').focus();
    await page.keyboard.press(size.width > 800 ? 'ArrowLeft' : 'ArrowUp');
    await expect.poll(async () => {
      const b = (await canvas.boundingBox())!;
      return size.width > 800 ? b.width : b.height;
    }).toBeLessThan(size.width > 800 ? before.width : before.height);
    const after = (await canvas.boundingBox())!;
    const afterMap = (await map.boundingBox())!;
    expect(Math.abs(after.width - afterMap.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.height - afterMap.height)).toBeLessThanOrEqual(1);
  });
}

test('divider resizes the results column from the keyboard and by dragging', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/viewer');
  const results = page.getByTestId('viewer-results');
  const divider = page.getByTestId('viewer-divider');
  await expect(divider).toHaveAccessibleName(/Redimensionar/);
  const start = (await results.boundingBox())!.width;
  await divider.focus();
  await page.keyboard.press('ArrowLeft');
  const wider = (await results.boundingBox())!.width;
  expect(wider).toBeGreaterThan(start + 20);
  await page.getByTestId('tab-provenance').click();
  await page.getByTestId('preferences-menu').click();
  await page.getByTestId('language-toggle').click();
  await expect(page.getByTestId('tab-provenance')).toHaveAttribute('aria-selected', 'true');
  expect((await results.boundingBox())!.width).toBeCloseTo(wider, 0);
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  expect((await results.boundingBox())!.width).toBeLessThan(start - 20);
  // Clamped: the map keeps a minimum share of the layout.
  for (let i = 0; i < 20; i++) await page.keyboard.press('ArrowLeft');
  const layoutWidth = (await page.locator('.viewer-layout').boundingBox())!.width;
  const mapWidth = (await page.locator('.viewer-mapcol').boundingBox())!.width;
  expect(mapWidth).toBeGreaterThanOrEqual(layoutWidth * 0.34);
  // Dragging moves it back.
  const handle = (await divider.boundingBox())!;
  const widthBefore = (await results.boundingBox())!.width;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 150, handle.y + handle.height / 2, { steps: 5 });
  await page.mouse.up();
  expect((await results.boundingBox())!.width).toBeLessThan(widthBefore - 100);
});
test('runs on CPU without WebGPU', async ({ page }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto('/viewer');
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  await expect(page.getByText('CPU (WebGPU no disponible)')).toBeVisible();
  await expect(page.locator('[data-deck-layers]')).toHaveAttribute('data-depth-renderer', 'bitmap');
});
test('dark narrow viewport fits', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/viewer');
  await page.getByTestId('preferences-menu').click();
  await page.getByTestId('theme-toggle').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('site-notice')).toBeVisible();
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
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  const scenario = { ...DEMO_SCENARIO, terrain: { ...DEMO_SCENARIO.terrain,
    dem: { ...DEMO_SCENARIO.terrain.dem, uri: 'glo30:auto' } } };
  await page.locator('input[type=file]').setInputFiles({ name: 'scenario.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(scenario)) });
  await expect(page.getByRole('status').filter({ hasText: 'Descargando GLO-30' })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Ejecución completada' })).toBeVisible({ timeout: 180000 });
  await page.getByTestId('tab-provenance').click();
  await expect(page.getByTestId('provenance')).toContainText('© DLR e.V. 2010-2014');
  await expect(page.getByTestId('provenance')).toContainText('produced using Copernicus WorldDEM-30');
});

test('loads a dropped scenario and indicates the viewer drop target', async ({ page }) => {
  const { DEMO_SCENARIO } = await import('../src/demo/demo-scenario');
  await page.goto('/viewer');
  await expect(page.getByRole('status').filter({ hasText: 'Ejecución completada' })).toBeVisible({ timeout: 180000 });
  const rail = page.locator('.viewer-rail');
  const json = JSON.stringify(DEMO_SCENARIO);
  const emptyTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['{}'], 'drag.json', { type: 'application/json' }));
    return transfer;
  });
  expect(await emptyTransfer.evaluate((transfer: DataTransfer) => Array.from(transfer.types))).toContain('Files');
  await rail.dispatchEvent('dragenter', { dataTransfer: emptyTransfer });
  await expect(rail).toHaveClass(/is-dragover/);
  await expect(rail).toHaveAttribute('data-drop-label', 'Soltar aquí el JSON y los rásters');
  await rail.dispatchEvent('dragleave', { dataTransfer: emptyTransfer });
  await expect(rail).not.toHaveClass(/is-dragover/);
  const transfer = await page.evaluateHandle((content) => {
    const data = new DataTransfer();
    data.items.add(new File([content], 'scenario.json', { type: 'application/json' }));
    return data;
  }, json);
  await rail.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(rail.locator('.viewer-file-name')).toHaveText('scenario.json');
});

test('GPU depth overlay renders the demo or falls back to the bitmap', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  const logs: string[] = [];
  page.on('console', message => { logs.push(`${message.type()}: ${message.text()}`); if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/viewer');
  const unavailable = await page.evaluate(async () => {
    const path = '/src/gpu/device.ts';
    const { initGpu } = await import(/* @vite-ignore */ path);
    const result = await initGpu();
    if (!result.ok) return `${result.reason}: ${String(result.detail)}`;
    result.device.destroy();
  });
  if (unavailable !== undefined) {
    const reason = `WebGPU acquisition unavailable: ${unavailable}`;
    if (process.env.FLOWSIM_REQUIRE_WEBGPU === '1')
      throw new Error(`FLOWSIM_REQUIRE_WEBGPU=1: ${reason}`);
    test.skip(true, reason);
  }
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  const map = page.locator('[data-deck-layers]');
  // Wait for either GPU pixels or the bitmap layer installed after device loss.
  await expect(async () => {
    if (await map.getAttribute('data-depth-renderer') === 'gpu') {
      await expect(map.locator('canvas.gpu-depth-overlay')).toHaveCount(1);
      const pixels = await map.evaluate(element => {
        const overlay = element.querySelector<HTMLCanvasElement & { probeDepth?: () => Promise<number> }>(
          'canvas.gpu-depth-overlay',
        );
        return overlay?.probeDepth?.() ?? 0;
      });
      expect(pixels, 'GPU depth pixels').toBeGreaterThan(0);
    } else {
      await expect(map).toHaveAttribute('data-depth-renderer', 'bitmap');
      expect(logs.some(line => line.includes('GPU depth overlay: device lost')), 'device loss logged').toBe(true);
      await expect(map).toHaveAttribute('data-deck-layers', /\bresult\b/);
    }
  }).toPass({ timeout: 15_000 });
  expect(await map.getAttribute('data-depth-overlay-error'), 'overlay construction error').toBeNull();
  expect(errors.filter(error => /webgpu|validation|wgsl/i.test(error))).toEqual([]);
  const renderer = await map.getAttribute('data-depth-renderer');
  console.log(`Overlay outcome: ${JSON.stringify({ renderer, logs: logs.filter(l => /overlay|lost/i.test(l)) })}`);
  if (renderer === 'bitmap') {
    test.info().annotations.push({ type: 'fallback', description: 'WebGPU canvas presentation unavailable; bitmap used' });
  }
  await page.getByRole('button', { name: 'Tirante máximo (m)', exact: true }).click();
  await expect(map).toHaveAttribute('data-depth-renderer', 'bitmap');
});

test('viewer loads the demo by default and keeps the intro last in the rail', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/viewer');
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  const rail = page.locator('.viewer-rail');
  await expect(rail.locator(':scope > .rail-intro')).toHaveCount(1);
  expect(await rail.locator(':scope > *').last().getAttribute('class')).toBe('rail-intro');
});
