// Karney (2011), Transverse Mercator with an accuracy of a few nanometers,
// Journal of Geodesy 85:475–485: sixth-order Krüger series.
const a = 6378137;
const f = 1 / 298.257223563;
const n = f / (2 - f);
const e = Math.sqrt(f * (2 - f));
const k0 = 0.9996;
const rad = Math.PI / 180;
const A = a / (1 + n) * (1 + n ** 2 / 4 + n ** 4 / 64 + n ** 6 / 256);
// Coefficients from Karney (2011), equations 35 and 36.
const alpha = [0,
  n / 2 - 2 * n ** 2 / 3 + 5 * n ** 3 / 16 + 41 * n ** 4 / 180 - 127
    * n ** 5 / 288 + 7891 * n ** 6 / 37800,
  13 * n ** 2 / 48 - 3 * n ** 3 / 5 + 557 * n ** 4 / 1440 + 281 * n ** 5
    / 630 - 1983433 * n ** 6 / 1935360,
  61 * n ** 3 / 240 - 103 * n ** 4 / 140 + 15061 * n ** 5 / 26880 + 167603
    * n ** 6 / 181440,
  49561 * n ** 4 / 161280 - 179 * n ** 5 / 168 + 6601661 * n ** 6 / 7257600,
  34729 * n ** 5 / 80640 - 3418889 * n ** 6 / 1995840,
  212378941 * n ** 6 / 319334400,
];
const beta = [0,
  n / 2 - 2 * n ** 2 / 3 + 37 * n ** 3 / 96 - n ** 4 / 360 - 81 * n ** 5
    / 512 + 96199 * n ** 6 / 604800,
  n ** 2 / 48 + n ** 3 / 15 - 437 * n ** 4 / 1440 + 46 * n ** 5 / 105
    - 1118711 * n ** 6 / 3870720,
  17 * n ** 3 / 480 - 37 * n ** 4 / 840 - 209 * n ** 5 / 4480 + 5569
    * n ** 6 / 90720,
  4397 * n ** 4 / 161280 - 11 * n ** 5 / 504 - 830251 * n ** 6 / 7257600,
  4583 * n ** 5 / 161280 - 108847 * n ** 6 / 3991680,
  20648693 * n ** 6 / 638668800,
];
/** Select a UTM zone from longitude and latitude in degrees.
 * Norway and Svalbard special zones are unsupported. */
export function utmZone(lon: number, lat: number): {
  zone: number;
  south: boolean;
} {
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 84
    || lon < -180 || lon > 180)
    throw new RangeError("Invalid longitude or latitude");
  if ((lat >= 56 && lat < 64 && lon >= 3 && lon < 12) ||
    (lat >= 72 && lat <= 84 && lon >= 0 && lon < 42))
    throw new RangeError("Special zones are unsupported");
  return {
    zone: Math.min(60, Math.floor((lon + 180) / 6) + 1),
    south: lat < 0,
  };
}
/** Return the EPSG CRS code for a UTM zone and hemisphere. */
export function utmEpsg(zone: number, south: boolean): number {
  if (!Number.isInteger(zone) || zone < 1 || zone > 60)
    throw new RangeError("Invalid UTM zone");
  return (south ? 32700 : 32600) + zone;
}
/** Project longitude and latitude in degrees to x and y in metres.
 * Uses EPSG ellipsoid 7030 and k0 = 0.9996; conversion 16119 is
 * the checked example. */
export function tmForward(lon: number, lat: number, lon0: number): {
  x: number;
  y: number;
} {
  const phi = lat * rad, lambda = (lon - lon0) * rad;
  const tau = Math.tan(phi);
  const sigma = Math.sinh(e * Math.atanh(e * tau / Math.hypot(1, tau)));
  const taup = tau * Math.hypot(1, sigma) - sigma * Math.hypot(1, tau);
  const xi = Math.atan2(taup, Math.cos(lambda));
  const eta = Math.asinh(Math.sin(lambda) / Math.hypot(taup, Math.cos(lambda)));
  let xp = xi, ep = eta;
  for (let j = 1; j <= 6; j++) {
    xp += alpha[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    ep += alpha[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  return { x: k0 * A * ep, y: k0 * A * xp };
}
/** Invert transverse Mercator metres to longitude and latitude in degrees.
 * Uses EPSG ellipsoid 7030 and k0 = 0.9996. */
export function tmInverse(x: number, y: number, lon0: number): {
  lon: number;
  lat: number;
} {
  const xi = y / (k0 * A), eta = x / (k0 * A);
  let xp = xi, ep = eta;
  for (let j = 1; j <= 6; j++) {
    xp -= beta[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    ep -= beta[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const taup = Math.sin(xp) / Math.hypot(Math.sinh(ep), Math.cos(xp));
  let tau = taup / (1 - e * e);
  for (let i = 0; i < 8; i++) {
    const sigma = Math.sinh(e * Math.atanh(e * tau / Math.hypot(1, tau)));
    const calculated = tau * Math.hypot(1, sigma) - sigma * Math.hypot(1, tau);
    const delta = (taup - calculated) * (1 + (1 - e * e) * tau * tau) /
      ((1 - e * e) * Math.hypot(1, tau) * Math.hypot(1, calculated));
    tau += delta;
    if (Math.abs(delta) < 1e-14)
      break;
  }
  return {
    lon: lon0 + Math.atan2(Math.sinh(ep), Math.cos(xp)) / rad,
    lat: Math.atan(tau) / rad,
  };
}
/** Convert longitude and latitude in degrees to UTM easting and northing
 * in metres, using k0 = 0.9996 and EPSG ellipsoid 7030. */
export function toUtm(lon: number, lat: number, zone: number, south: boolean): {
  easting: number;
  northing: number;
} {
  utmEpsg(zone, south);
  const p = tmForward(lon, lat, -183 + 6 * zone);
  return { easting: p.x + 500000, northing: p.y + (south ? 10000000 : 0) };
}
/** Convert UTM easting and northing in metres to longitude and latitude
 * in degrees, using k0 = 0.9996 and EPSG ellipsoid 7030. */
export function fromUtm(easting: number, northing: number, zone: number,
  south: boolean): {
  lon: number;
  lat: number;
} {
  utmEpsg(zone, south);
  return tmInverse(easting - 500000, northing - (south ? 10000000 : 0), -183
    + 6 * zone);
}
