import { describe, expect, it } from "vitest";
import { tmForward, tmInverse, utmZone, utmEpsg, toUtm,
  fromUtm } from "../src/terrain/utm";
// Karney, TMcoords.dat (2009), DOI 10.5281/zenodo.32470, WGS84.
const fixtures = [
  [40.552052236608, 3.10605643618, Number("263004.7709889716198"), Number(
    "4493669.7624508701848")],
  [20.166741997072, 3.143947731274, Number("328652.2771294843991"), Number(
    "2233043.9588736710395")],
  [19.376879758731, 0.344604702538, Number("36187.3424147238117"), Number(
    "2142565.3248023055831")],
  [33.028801664026, 0.765842683855, Number("71519.4504575306802"), Number(
    "3654740.4448518867014")],
  [9.916090592983, 2.895277339837, Number("317518.4555464869534"), Number(
    "1097517.5837454216348")],
  [35.434073450488, 1.762794707137, Number("160012.1869587518858"), Number(
    "3922609.2532306700222")],
  [55.753535712331, 3.471798114123, Number("217855.5460780085389"), Number(
    "6184108.1225681774287")],
  [58.542492989325, 0.162592684741, Number("9464.9343875445955"), Number(
    "6489121.6249442771542")],
  [19.753508884702, 1.603846135125, Number("168047.3369803282036"), Number(
    "2185000.046530304967")],
  [69.499593633291, 1.928335626092, Number("75358.2619616238705"), Number(
    "7711258.6622510055509")],
  [3.58204121273, 1.137286307295, Number("126314.1916179008865"), Number(
    "396006.6879211498981")],
  [42.640218672601, 0.572483009384, Number("46933.5388064708867"), Number(
    "4721021.7848550134333")],
  [72.798119003328, 0.512462741088, Number("16915.8869754395059"), Number(
    "8078031.8810959603291")],
  [26.267828380165, 2.197662315565, Number("219468.7672945990298"), Number(
    "2907208.0687690428674")],
  [67.116386098438, 1.352935445229, Number("58705.3345644347303"), Number(
    "7444993.1954576400636")],
  [77.402836821136, 1.345831089944, Number("32763.2054362550191"), Number(
    "8592102.8551779598166")],
];
describe("transverse Mercator", () => {
  it("matches the reference and its symmetries", () => {
    let forward = 0, inverse = 0;
    for (const [lat, lon, x, y] of fixtures) {
      for (const sx of [-1, 1])
        for (const sy of [-1, 1]) {
          const p = tmForward(sx * lon, sy * lat, 0);
          const q = tmInverse(sx * x, sy * y, 0);
          forward = Math.max(forward, Math.abs(p.x - sx * x), Math.abs(p.y
            - sy * y));
          inverse = Math.max(inverse, Math.abs(q.lon - sx * lon), Math.abs(
            q.lat - sy * lat));
        }
    }
    console.log(
      `Fixture maxima: forward ${forward} m, inverse ${inverse} degrees`,
    );
    expect(forward).toBeLessThanOrEqual(1e-6);
    expect(inverse).toBeLessThanOrEqual(1e-11);
  });
  it("selects zones and round trips their edges", () => {
    expect(utmZone(-68.06, -38.95)).toEqual({ zone: 19, south: true });
    expect(utmEpsg(19, true)).toBe(32719);
    expect(utmZone(180, 0).zone).toBe(60);
    expect(utmZone(-180, 0).zone).toBe(1);
    expect(toUtm(-69, 0, 19, true)).toEqual({ easting: 500000,
      northing: 10000000 });
    expect(toUtm(-69, 0, 19, false)).toEqual({ easting: 500000, northing: 0 });
    for (const lon of [-72, -66])
      for (const lat of [-40, 40]) {
        const p = toUtm(lon, lat, 19, lat < 0);
        const q = fromUtm(p.easting, p.northing, 19, lat < 0);
        expect(Math.abs(q.lon - lon)).toBeLessThan(1e-11);
        expect(Math.abs(q.lat - lat)).toBeLessThan(1e-11);
      }
  });
  it("rejects invalid zones and unsupported locations", () => {
    for (const p of [[0, 85], [NaN, 0], [181, 0], [5, 60], [20, 78]])
      expect(() => utmZone(p[0], p[1])).toThrow(RangeError);
    for (const zone of [0, 61, 1.5])
      expect(() => utmEpsg(zone, false)).toThrow(RangeError);
    expect(() => utmZone(5, 60)).toThrow(/special zones/i);
  });
});
