import { expect, test } from '@playwright/test';
test('viewer runs the demo and translates its provenance', async ({ page }) => {
  await page.goto('/viewer');
  const notice = page.getByTestId('site-notice');
  await expect(notice).toContainText('Modelo verificado con casos de referencia');
  await expect(notice.getByRole('button')).toHaveCount(0);
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  await expect(page.locator('[data-deck-layers]')).toHaveAttribute('data-deck-layers', /result/);
  await expect(page.getByTestId('provenance')).toContainText('caso sintético');
  await expect(page.getByTestId('provenance')).toContainText('sin verificar');
  await page.getByTestId('language-toggle').click();
  await expect(notice).toContainText('Model verified against reference cases');
  await expect(page.getByTestId('provenance')).toContainText('Sources and period');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
test('runs on CPU without WebGPU', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
  await page.goto('/viewer');
  await page.getByRole('button', { name: 'Ejecutar demo' }).click();
  await expect(page.getByRole('status')).toContainText('Ejecución completada', { timeout: 180000 });
  await expect(page.getByText('CPU (WebGPU no disponible)')).toBeVisible();
});
test('dark narrow viewport fits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/viewer');
  await page.getByTestId('theme-toggle').click();
  await expect(page.getByTestId('site-notice')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
