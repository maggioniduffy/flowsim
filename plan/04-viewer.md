# Phase 4 — Viewer

State: **pendiente**

## Tasks

1. Animated depth and velocity on a map (basemap choice and its tile
   licence checked at the start of the phase). Depth rendered directly from
   the GPU buffer where possible.
2. Maximum-depth (and maximum velocity, max `h·|u|`) envelope.
3. Time series at user-placed points (depth, velocity, discharge).
4. Cross-sections along a user-drawn line (bed, water surface at time t and
   envelope).
5. Fixed, non-dismissable notice:
   **"Modelo verificado con casos de referencia; sin verificar para sitios
   reales"** (English: "Model verified against reference cases; unverified
   for real sites") — stays until an observed event with mapped flood
   extent exists.
6. Every panel shows data source and period (DEM, storm, Manning).
7. UI Spanish first, English available.

## Exit criteria

- Playwright e2e covering playback, point series, cross-section, notice
  present, language toggle.
