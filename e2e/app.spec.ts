import { expect, test } from '@playwright/test';

test('opens the viewer by default', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveClass(/\bviewer-route\b/);
  await expect(page.getByRole('button', { name: 'Ejecutar demo' })).toBeVisible();
});

test('reports the WebGPU smoke result or CPU fallback and switches language', async ({ page }) => {
  await page.goto('/verification');
  const diagnostic = page.getByRole('region', { name: /WebGPU/ });
  await expect(page.locator('body')).toHaveAttribute('data-gpu-status', /^(ready|fallback)$/, { timeout: 30_000 });
  const branch = await page.locator('body').getAttribute('data-gpu-status');
  console.log(`WebGPU test branch: ${branch}`);
  if (branch === 'ready') {
    await expect(diagnostic.getByRole('status')).toHaveText('WebGPU disponible');
    await expect(page.getByText('Comprobación GPU correcta', { exact: true })).toBeVisible();
  } else {
    await expect(diagnostic.getByRole('status')).toHaveText('WebGPU no disponible: se usará el solver de referencia en CPU (más lento)');
  }
  await expect(page.getByText(/sin verificar para sitios reales/)).toBeVisible();
  await page.getByTestId('language-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByText(/not verified for real sites/)).toBeVisible();
  if (branch === 'ready') {
    await expect(diagnostic.getByRole('status')).toHaveText('WebGPU available');
    await expect(page.getByText('GPU check passed', { exact: true })).toBeVisible();
  } else {
    await expect(diagnostic.getByRole('status')).toHaveText('WebGPU unavailable: the CPU reference solver will be used (slower)');
  }
  await page.getByTestId('language-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
});

test('reports the exact CPU fallback when WebGPU is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
  });
  await page.goto('/verification?lang=en');
  await expect(page.locator('body')).toHaveAttribute('data-gpu-status', 'fallback');
  await expect(page.getByRole('region', { name: 'WebGPU diagnostic' }).getByRole('status')).toHaveText('WebGPU unavailable: the CPU reference solver will be used (slower)');
  await expect(page.getByText('Simulator not verified for real sites.', { exact: true })).toBeVisible();
});
