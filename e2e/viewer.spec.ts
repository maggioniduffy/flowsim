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
  const canvas = map.locator('.map-canvas');
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width / 2, y: box.height / 2 } });
  const depth = page.getByRole('img', { name: /Tirante/ });
  await expect(depth).toBeVisible({ timeout: 30000 });
  await expect(depth.locator('polyline')).not.toHaveCount(0);
  await depth.focus();
  await page.keyboard.press('Home');
  await expect(depth.locator('..').locator('.chart-readout')).toContainText('Tiempo (min): 0');
  await expect(depth.locator('line.cursor')).toHaveCount(1);
  await expect(depth.locator('line.sample-marker')).toHaveAttribute('visibility', 'visible');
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
  await section.focus();
  await page.keyboard.press('End');
  await expect(section.locator('..').locator('.chart-readout')).toContainText('Superficie máxima');
  await expect(section.locator('..').locator('.chart-readout span')).toHaveCount(4);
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

for (const size of [{ width: 1280, height: 800 }, { width: 375, height: 812 }, { width: 640, height: 400 }, { width: 1280, height: 400 }]) {
  test(`S2 viewer sizes the map and page at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto('/viewer');
    await expect(page.getByTestId('viewer-results')).toBeVisible();
    const scrolls = size.width <= 800 || size.height <= 520;
    expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight + 1)).toBe(scrolls);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    // On full-height desktop only the active results pane scrolls.
    const pane = page.locator('[data-pane="points"]');
    if (!scrolls) expect(await pane.evaluate(el => getComputedStyle(el).overflowY)).toBe('auto');
    if (!scrolls) expect(await pane.evaluate(el => {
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
    const canvas = map.locator('.map-canvas');
    await expect(canvas).toBeVisible();
    const before = (await canvas.boundingBox())!;
    const mapBox = (await map.boundingBox())!;
    if (scrolls) expect(mapBox.height).toBeGreaterThanOrEqual(280);
    console.log(`Map at ${size.width}×${size.height}: ${mapBox.height}px`);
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

test('S1 the narrow legend follows the map and the rail wraps its controls', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 800, height: 812 });
  await page.goto('/viewer');
  const legend = page.locator('.map-legend');
  await expect(legend.locator('.legend-ramp')).toBeVisible({ timeout: 180000 });
  const map = (await page.locator('.viewer-map').boundingBox())!;
  expect((await legend.boundingBox())!.y).toBeGreaterThanOrEqual(map.y + map.height - 1);
  await expect(legend.locator('.provenance-summary')).toBeVisible();
  expect((await legend.locator('.legend-ticks').boundingBox())!.width)
    .toBe((await legend.locator('.legend-ramp').boundingBox())!.width);
  await expect(legend.locator('details')).not.toHaveAttribute('open', '');
  expect(await page.locator('.viewer-rail').evaluate(rail => rail.scrollWidth <= rail.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 200, height: 320 });
  expect(await page.locator('.viewer-rail').evaluate(rail => rail.scrollWidth <= rail.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(legend).toHaveCSS('position', 'absolute');
});

test('S3 the named map marks points and sections from its centre with the keyboard', async ({ page }) => {
  test.setTimeout(240_000);
  // Exercise the map controller independently of the simulation GPU and its software adapter.
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto('/viewer');
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  const map = page.locator('.viewer-map');
  const canvas = map.locator('.map-canvas');
  await expect(canvas).toHaveAccessibleName('Mapa de la simulación');
  await expect(canvas).toHaveAccessibleDescription(/flechas.*Enter/);
  const point = page.getByRole('button', { name: 'Punto', exact: true });
  await point.focus();
  await page.keyboard.press('Enter');
  await expect(point).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(canvas).toBeFocused();
  await expect(map.locator('.map-crosshair')).toBeVisible();
  expect(await map.evaluate(node => getComputedStyle(node, '::after').outlineWidth)).toBe('2px');
  await page.keyboard.press('Enter');
  await expect(page.locator('.map-announcement')).toHaveText('Punto 1 marcado.');
  await expect(page.locator('.point-card')).toHaveCount(1);
  const section = page.getByRole('button', { name: 'Sección', exact: true });
  await section.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(canvas).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('.map-announcement')).toHaveText('Primer extremo de la sección marcado.');
  await page.keyboard.press('ArrowRight');
  // deck.gl animates keyboard panning before the centre reaches its new position.
  await page.waitForTimeout(400);
  await page.keyboard.press('Space');
  await expect(page.locator('.map-announcement')).toHaveText('Segundo extremo de la sección marcado.');
  await expect(page.getByRole('img', { name: /Sección transversal/ })).toBeVisible();
  await expect(page.locator('.section-caption')).not.toContainText('Longitud: 0 m');
});

test('S4 focus casing contrasts with the accent and the light control surface', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/viewer');
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await page.getByTestId('preferences-menu').click();
      await page.getByTestId('theme-toggle').click();
      await page.keyboard.press('Escape');
    }
    const controls = [
      [page.locator('.viewer-file input'), page.locator('.viewer-file-row .pill')],
      [page.getByTestId('viewer-divider'), page.getByTestId('viewer-divider')],
      [page.getByTestId('replay-range'), page.getByTestId('replay-range')],
    ] as const;
    const luminance = (color: string) => color.match(/\d+/g)!.slice(0, 3).map(Number).reduce((sum, byte, i) => {
      const c = byte / 255;
      return sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
    }, 0);
    const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const surfaces = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return ['--surface', '--raised', '--bg', '--ctrl'].map(key => {
        const rgb = style.getPropertyValue(key).trim().slice(1).match(/../g)!;
        return `rgb(${rgb.map(hex => parseInt(hex, 16)).join(', ')})`;
      });
    });
    for (const [control, indicator] of controls) {
      await page.keyboard.press('Tab');
      await control.focus();
      await expect(indicator).toHaveCSS('outline-width', '2px');
      await expect(indicator).toHaveCSS('outline-offset', '2px');
      const colors = await indicator.evaluate(el => {
        const style = getComputedStyle(el);
        return [style.outlineColor, style.boxShadow.match(/rgba?\([^)]+\)/)?.[0] ?? ''];
      });
      expect(colors[1]).not.toBe('');
      const [accent, casing] = colors.map(luminance);
      const ratio = contrast(accent, casing);
      const minimumSurface = Math.min(...surfaces.map(luminance)
        .map(surface => Math.max(contrast(accent, surface), contrast(casing, surface))));
      expect(ratio).toBeGreaterThanOrEqual(3);
      expect(minimumSurface).toBeGreaterThanOrEqual(3);
      console.log(`${theme} focus contrast: ${ratio.toFixed(2)}:1 between layers and at least ${minimumSurface.toFixed(2)}:1 against surfaces`);
    }
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/verification');
  const segment = page.getByRole('button', { name: 'Lago', exact: true });
  await segment.focus();
  await expect(segment).toHaveCSS('outline-offset', '-3px');
  await expect(segment).toHaveCSS('box-shadow', /inset/);
  expect(await segment.locator('..').evaluate(group => group.scrollWidth <= group.clientWidth)).toBe(true);
});

test('S5 a shoreline is present for both depth presentations', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/viewer');
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  const map = page.locator('[data-deck-layers]');
  const legend = page.locator('.map-legend');
  await expect(legend.getByText('Límite entre agua y terreno seco')).toHaveCount(1);
  await expect(map).toHaveAttribute('data-deck-layers', /\bwet-boundary\b/);
  await page.getByRole('button', { name: 'Tirante máximo (m)', exact: true }).click();
  await expect(map).toHaveAttribute('data-depth-renderer', 'bitmap');
  await expect(map).toHaveAttribute('data-deck-layers', /\bwet-boundary\b.*\bresult\b/);
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') {
      await page.getByTestId('preferences-menu').click();
      await page.getByTestId('theme-toggle').click();
      await page.keyboard.press('Escape');
    }
    const contrast = await page.evaluate(async () => {
      const path = '/src/ui/viewer/theme-colours.ts';
      const colours: typeof import('../src/ui/viewer/theme-colours') = await import(/* @vite-ignore */ path);
      const { ramp, resultReliefStops, themeColour } = colours;
      const luminance = (rgb: [number, number, number]) => rgb.reduce((sum, byte, i) => {
        const c = byte / 255;
        return sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i];
      }, 0);
      const ink = luminance(themeColour('text'));
      const stops = resultReliefStops(ramp('relief', 4), themeColour('surface'));
      return Math.min(...stops.map(stop => {
        const relief = luminance(stop);
        return (Math.max(ink, relief) + 0.05) / (Math.min(ink, relief) + 0.05);
      }));
    });
    expect(contrast).toBeGreaterThanOrEqual(3);
    console.log(`${theme} wet boundary contrast: ${contrast.toFixed(2)}:1`);
  }
});

test('S9 gives the viewer a single page heading and an actionable pre-run results state', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/viewer');
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  await page.locator('input[type=file]').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{}'),
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Visor de inundaciones');
  const results = page.getByTestId('viewer-results');
  await expect(results).toContainText(/Ejecutá la demo o cargá un escenario/);
  await expect(results.getByTestId('site-notice')).toBeVisible();
});
