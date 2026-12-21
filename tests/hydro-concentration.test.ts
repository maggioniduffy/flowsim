import { expect, it } from "vitest";
import { estimateTimeOfConcentration } from "../src/hydro/concentration";

const basin = {
  mainChannelLengthM: 609.6, // 2,000 ft
  channelSlopeMPerM: 0.05,
  longestWatercourseLengthM: 2_896.8192, // 1.8 mi
  basinReliefToOutletM: 60.96, // 200 ft
  basinAreaKm2: 225,
  meanElevationAboveOutletM: 100,
  flowPathLengthM: 914.4, // 3,000 ft
  meanBasinSlopeMPerM: 0.04,
  curveNumber: 80,
};

it.each([
  // HDS-2 eq. 3.12: 0.0078 × 2,000^0.77 / 0.05^0.385 min.
  ["kirpich", basin, 8.60566126988226],
  // Cafferata et al., Appendix A: (11.9 × 1.8³ / 200)^0.385 h.
  ["california-culverts", basin, 39.91903421375052],
  // 5.2-IC §2.2.2.5: 0.3 × 2^0.76 / 0.05^0.19 h.
  ["temez", { ...basin, mainChannelLengthM: 2_000 }, 53.8580966058041],
  // Giandotti: (4 × 15 + 1.5 × 2) / (0.8 × 10) h.
  ["giandotti", { ...basin, mainChannelLengthM: 2_000 }, 472.5],
  // NEH 630 ch. 15: 3,000^0.8 × 3.5^0.7 / (1,900 × 2) h of lag.
  ["nrcs-lag", basin, 38.2614159648481],
] as const)("matches the published %s equation within 1e-9 relative", (method, inputs, expected) => {
  const result = estimateTimeOfConcentration(inputs)[method];
  expect(result.missingInputs).toEqual([]);
  expect(result.minutes).not.toBeNull();
  expect(Math.abs((result.minutes ?? 0) - expected) / expected).toBeLessThanOrEqual(1e-9);
});

it("returns the five methods side by side with their own missing inputs", () => {
  const results = estimateTimeOfConcentration({ mainChannelLengthM: 1_000, channelSlopeMPerM: 0.05 });
  expect(Object.keys(results)).toEqual(["kirpich", "california-culverts", "temez", "giandotti", "nrcs-lag"]);
  expect(results.kirpich.minutes).toBeGreaterThan(0);
  expect(results.temez.minutes).toBeGreaterThan(0);
  expect(results["california-culverts"]).toMatchObject({
    minutes: null, missingInputs: ["longestWatercourseLengthM", "basinReliefToOutletM"],
  });
  expect(results.giandotti).toMatchObject({
    minutes: null, missingInputs: ["basinAreaKm2", "meanElevationAboveOutletM"],
  });
  expect(results["nrcs-lag"]).toMatchObject({
    minutes: null, missingInputs: ["flowPathLengthM", "meanBasinSlopeMPerM", "curveNumber"],
  });
});

it("returns cited applicability and the Kirpich discrepancy without blocking estimates", () => {
  const results = estimateTimeOfConcentration({
    ...basin, mainChannelLengthM: 50, curveNumber: 99, basinAreaKm2: 1,
  });
  for (const result of Object.values(results)) {
    expect(result.minutes).toBeGreaterThan(0);
    expect(result.applicability).toBeTruthy();
  }
  expect(results.kirpich.citations.map(({ text }) => text).join(" ")).toMatch(/0\.007 .*10% shorter/);
  expect(results.temez.applicability).toContain("15 minutes");
  expect(results.giandotti.applicability).toContain("170 km²");
  expect(results["nrcs-lag"].applicability).toContain("50–95");
});

it("keeps a linked citation for every method and permits text-only references", () => {
  for (const { citations } of Object.values(estimateTimeOfConcentration(basin))) {
    for (const { text } of citations) expect(text.trim()).not.toBe("");
    const urls = citations.flatMap(({ url }) => url === undefined ? [] : [new URL(url)]);
    expect(urls.length).toBeGreaterThan(0);
    for (const { protocol, hostname } of urls) {
      expect(protocol).toBe("https:");
      expect(hostname).not.toMatch(/(^|\.)kewi\.go\.ke$/);
    }
  }
});
