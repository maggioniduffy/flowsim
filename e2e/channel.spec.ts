import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("enters and runs a rectangular channel case and downloads its station data", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?lang=en");
  await page.getByRole("link", { name: "Channel profiles" }).click();
  await expect(page).toHaveURL(/\/channel\?lang=en$/);
  await expect(page.getByRole("heading", { name: "Channel profiles" })).toBeVisible();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results).toHaveCSS("position", "sticky");
  await expect(results.getByRole("heading", { name: "Profile and station table" })).toBeVisible();
  await expect(page.locator(".channel-heading").getByText(/unverified for real sites/)).toBeInViewport();
  await expect(page.getByRole("group", { name: "Geometry", exact: true })).toHaveCSS("border-top-style", "none");
  const geometryType = page.getByLabel("Geometry type");
  await expect(geometryType).toBeVisible();
  const controlRadius = await geometryType.evaluate((control) => getComputedStyle(control).borderRadius);
  await expect(page.getByLabel("Bottom width (m)", { exact: true })).toHaveCSS("border-radius", controlRadius);

  await page.getByRole("button", { name: "Calculate profiles" }).click();
  await expect(page.getByRole("status")).toContainText("Case name");
  const name = page.getByLabel("Case name", { exact: true });
  await expect(name).toBeFocused();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription("The case name is required.");
  const values = {
    "Case name": "Rectangular test case",
    "Data source and period": "Synthetic test inputs",
    "Bottom width (m)": "4",
    "Wall height (m)": "3",
    "Manning n": "0.03",
    "Upstream invert (m)": "0",
    "Reach length (m)": "100",
    "Bed slope (m/m)": "0.001",
    "Interpolation spacing (m)": "50",
    "Discharge (m³/s)": "2",
    "Water surface elevation (m)": "1",
  };
  for (const [label, value] of Object.entries(values)) {
    await page.getByLabel(label, { exact: true }).fill(value);
  }

  const controlFont = await page.getByLabel("Case name").evaluate((control) => getComputedStyle(control).fontFamily);
  const numericFonts = await page.locator(".channel-editor input[type=number]").evaluateAll((inputs) =>
    inputs.map((input) => getComputedStyle(input).fontFamily));
  expect(new Set(numericFonts)).toEqual(new Set([controlFont]));
  await expect(page.getByLabel("Manning n", { exact: true })).toHaveCSS("font-variant-numeric", "tabular-nums");

  await page.getByRole("button", { name: "Calculate profiles" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Calculation complete." })).toBeVisible();
  const table = page.getByRole("table", { name: "Station table" });
  await expect(table.getByRole("row")).toHaveCount(4);
  await expect(table.getByRole("columnheader", { name: "Chainage (m)", exact: true })).toHaveCSS("text-align", "right");
  await expect(table.getByRole("cell", { name: "100.000", exact: true })).toHaveCSS("text-align", "right");
  await expect(table.getByText("Converged")).toHaveCount(0);
  await expect(table.locator(".channel-flag").filter({ hasText: "Boundary condition" })).toHaveCount(1);

  const chart = page.locator(".channel-chart");
  const plot = chart.getByRole("img");
  const readout = chart.locator(".chart-readout");
  await plot.focus();
  await page.keyboard.press("End");
  await expect(readout).toContainText("Chainage (m): 100");
  await expect(readout.locator("span")).toHaveCount(5);
  await page.keyboard.press("Escape");
  await expect(readout).toBeHidden();
  await expect(chart.locator(".channel-axis-title").first()).toHaveCSS("font-size", "13px");
  await expect(chart.locator(".channel-tick").first()).toHaveCSS("font-size", "12px");
  const water = chart.locator("polyline.water");
  const energy = chart.locator("polyline.surface");
  const waterStroke = await water.evaluate((mark) => getComputedStyle(mark).stroke);
  await expect(energy).not.toHaveCSS("stroke", waterStroke);
  await expect(energy).not.toHaveCSS("stroke-dasharray", "none");
  const critical = chart.locator("polyline.max");
  const criticalStroke = await critical.evaluate((mark) => getComputedStyle(mark).stroke);
  const criticalDash = await critical.evaluate((mark) => getComputedStyle(mark).strokeDasharray);
  await expect(energy).not.toHaveCSS("stroke", criticalStroke);
  await expect(energy).not.toHaveCSS("stroke-dasharray", criticalDash);
  for (const series of ["max", "surface"]) {
    const mark = chart.locator(`polyline.${series}`);
    const swatch = chart.locator(`.channel-chart-swatch line.${series}`);
    for (const property of ["stroke", "stroke-dasharray", "stroke-linecap"]) {
      const value = await mark.evaluate((node, name) => getComputedStyle(node).getPropertyValue(name), property);
      await expect(swatch).toHaveCSS(property, value);
    }
  }
  const provenance = results.locator("h2 + .channel-source");
  await expect(provenance).toBeInViewport();
  await expect(provenance).toContainText("Synthetic test inputs");
  await expect(provenance).toContainText("unverified for real sites");
  await expect(table.getByRole("cell", { name: "100.000", exact: true })).toBeVisible();
  await expect(page.getByText("Synthetic test inputs", { exact: true })).toBeVisible();

  const pendingDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download profile CSV" }).click();
  const csv = await pendingDownload;
  expect(csv.suggestedFilename()).toBe("rectangular-test-case-q2.csv");
  expect(await readFile(await csv.path(), "utf8")).toContain("Chainage [m],Discharge [m3/s]");

  await page.getByTestId("preferences-menu").click();
  await page.getByTestId("language-toggle").click();
  await expect(page.getByRole("table", { name: "Tabla de estaciones" })).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByTestId("theme-toggle").click();
  await page.keyboard.press("Escape");
  const spanishResults = page.getByRole("region", { name: "Resultados" });
  await expect(spanishResults).toHaveCSS("position", "static");
  await expect(spanishResults.locator("h2 + .channel-source")).toContainText("sin verificar para sitios reales");
  await expect(chart.locator(".channel-axis-title").first()).toHaveCSS("font-size", "13px");
  await expect(chart.locator(".channel-tick").first()).toHaveCSS("font-size", "12px");
  const stationRegion = page.getByRole("region", { name: "Tabla de estaciones" });
  const firstColumn = stationRegion.getByRole("columnheader", { name: "Progresiva (m)", exact: true });
  await expect(firstColumn).toBeVisible();
  await stationRegion.focus();
  await expect(stationRegion).toBeFocused();
  const firstLeft = await firstColumn.evaluate((cell) => cell.getBoundingClientRect().left);
  await stationRegion.press("ArrowRight");
  await expect.poll(() => stationRegion.evaluate((node) => node.scrollLeft)).toBeGreaterThan(0);
  await expect.poll(() => firstColumn.evaluate((cell) => cell.getBoundingClientRect().left)).toBeCloseTo(firstLeft, 0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test('loads a channel case dropped onto the editor', async ({ page }) => {
  await page.goto('/channel?lang=en');
  const editor = page.locator('.channel-workspace > div').first();
  const content = JSON.stringify({
    kind: 'channel-profile', version: 1, name: 'Dropped case',
    geometry: { kind: 'prismatic', shape: 'rectangular', baseWidth: 6, wallHeight: 5, n: 0.025 },
    bed: { kind: 'reaches', upstreamInvert: 10, reaches: [{ length: 10, slope: 0.01 }] },
    spacing: 6, discharges: [3], boundaries: { downstream: { kind: 'stage', stage: 12 } },
    regime: 'subcritical', solver: { frictionMethod: 'geometric', contractionCoefficient: 0, expansionCoefficient: 0 },
    provenance: 'Test case',
  });
  const transfer = await page.evaluateHandle((json) => {
    const data = new DataTransfer();
    data.items.add(new File([json], 'case.json', { type: 'application/json' }));
    return data;
  }, content);
  await editor.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(page.getByLabel('Case name')).toHaveValue('Dropped case');
});


for (const language of ["es", "en"] as const) {
  test(`guides mixed boundary entry at desktop widths in ${language}`, async ({ page }) => {
    const es = language === "es";
    await page.setViewportSize({ width: 800, height: 900 });
    await page.goto(`/channel?lang=${language}`);
    const fields = es ? {
      "Nombre del caso": "Mix", "Ancho de base (m)": "4", "Altura de las paredes (m)": "3",
      "n de Manning": "0.03", "Cota del fondo aguas arriba (m)": "0",
      "Longitud del tramo (m)": "100", "Pendiente del lecho (m/m)": "0.001",
      "Espaciado de interpolación (m)": "50", "Caudal (m³/s)": "2",
    } : {
      "Case name": "Mix", "Bottom width (m)": "4", "Wall height (m)": "3",
      "Manning n": "0.03", "Upstream invert (m)": "0",
      "Reach length (m)": "100", "Bed slope (m/m)": "0.001",
      "Interpolation spacing (m)": "50", "Discharge (m³/s)": "2",
    };
    for (const [label, value] of Object.entries(fields)) {
      await page.getByLabel(label, { exact: true }).fill(value);
    }
    await page.getByLabel(es ? "Régimen" : "Flow regime", { exact: true }).selectOption("mixed");
    const upstreamLabel = es ? "Condición de borde (aguas arriba)" : "Upstream boundary condition";
    const downstreamLabel = es ? "Condición de borde (aguas abajo)" : "Downstream boundary condition";
    const upstream = page.getByLabel(upstreamLabel, { exact: true });
    const downstream = page.getByLabel(downstreamLabel, { exact: true });
    const calculate = page.getByRole("button", { name: es ? "Calcular perfiles" : "Calculate profiles" });
    const required = es ? "Este dato es obligatorio." : "This value is required.";
    await expect(upstream).toHaveValue("");
    await expect(downstream).toHaveValue("");
    await page.evaluate(() => document.fonts.ready);
    for (const width of [800, 1024, 1200]) {
      await page.setViewportSize({ width, height: 900 });
      for (const field of [upstream, downstream]) {
        const remaining = await field.evaluate((select: HTMLSelectElement) => {
          const { font, paddingLeft, paddingRight } = getComputedStyle(select);
          const context = document.createElement("canvas").getContext("2d")!;
          context.font = font;
          const longest = Math.max(...Array.from(select.options, option => context.measureText(option.text).width));
          return select.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight) - longest;
        });
        expect(remaining).toBeGreaterThan(20);
      }
    }
    await calculate.click();
    await expect(upstream).toBeFocused();
    await expect(upstream).toHaveAttribute("aria-invalid", "true");
    await expect(upstream).toHaveAccessibleDescription(required);
    await expect(page.getByRole("status")).toHaveText(`${upstreamLabel}: ${required}`);
    await upstream.selectOption("critical");
    await expect(upstream).not.toHaveAttribute("aria-invalid");
    await calculate.click();
    await expect(downstream).toBeFocused();
    await expect(downstream).toHaveAttribute("aria-invalid", "true");
    await expect(downstream).toHaveAccessibleDescription(required);
    await expect(page.getByRole("status")).toHaveText(`${downstreamLabel}: ${required}`);
  });
}
