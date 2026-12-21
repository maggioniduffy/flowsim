import { expect, test } from '@playwright/test';

test('opens the viewer at the root and switches theme and language', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page).toHaveTitle('Visor · flowsim');
  await expect(page.locator('body')).toHaveClass('viewer-route');
  const navigation = page.getByRole('navigation', { name: 'Navegación principal' });
  await expect(navigation.getByRole('link')).toHaveText(['Visor', 'Perfiles de canal', 'Hidrología', 'Verificación']);
  await expect(navigation.getByRole('link', { name: 'Visor' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('body')).toHaveAttribute('data-gpu-status', /^(ready|fallback)$/, { timeout: 30_000 });
  const notice = page.getByTestId('site-notice');
  await expect(notice).toContainText('sin verificar para sitios reales');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  const menu = page.getByTestId('preferences-menu');
  await expect(menu).toHaveAccessibleName('Menú');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  const theme = page.getByTestId('theme-toggle');
  await theme.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme).toBeFocused();

  const language = page.getByTestId('language-toggle');
  await language.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle('Viewer · flowsim');
  await expect(notice).toContainText('unverified for real sites');
  await expect(language).toBeFocused();
  await expect(menu).toHaveAccessibleName('Menu');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await language.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'es');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await expect(menu).toBeFocused();
});

test('reports the exact CPU fallback when WebGPU is unavailable', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined, configurable: true });
  });
  await page.goto('/?lang=en');
  await expect(page.locator('body')).toHaveAttribute('data-gpu-status', 'fallback');
  await expect(page).toHaveTitle('Viewer · flowsim');
  await page.getByRole('button', { name: 'Run demo' }).click();
  await expect(page.getByText('CPU (WebGPU unavailable)', { exact: true })).toBeVisible();
});
