# Changelog

## Unreleased

### Changed

- Depths near catchment outlets will change compared with 0.1.0. The default
  drain slopes downhill and ends at a normal-depth boundary. Flat or adverse
  terrain falls back to critical depth.
- With zero Manning n at the outlet, the default condition uses critical
  depth and records `conditionFallback: "zero-manning"` in the result.
  Explicit normal depth at zero roughness raises `OUTLET_ZERO_MANNING`.
- Automatic selection ignores holes and routes the drain away from other
  active cells. Each outlet opens one cell of the grid edge.

### Added

- Event hydrology at `/hydrology` with case editing, scenario comparison,
  design tools, and bilingual guides with a loadable synthetic example.
- The Vercel deployment serves GLO-30 elevation to `/viewer` and `/hydrology`
  through its own `/dem` path.

- Scenario v1 accepts `terrain.outletCondition` for normal depth with an
  optional slope, critical depth, or the legacy zero-gradient condition.
  Set `terrain.outlet.snap.maxDistance` in metres to opt into snapping.
- `OUTLET_OUTSIDE_CATCHMENT` identifies outside points and failed snaps.
  `OUTLET_EDGE_CONFLICT` rejects a user boundary on the outlet edge.
- Result v1 includes optional `outlet` metadata with the used cell centre,
  edge, drain length in cells, condition, slope and source, undrained
  component count and any snap details.
