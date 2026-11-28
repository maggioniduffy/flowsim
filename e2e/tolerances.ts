/** Seconds. One demo snapshot interval for near-tied maxima in Float32 GPU and Float64 CPU runs. */
export const DEMO_TIME_OF_MAX_ERROR_S = 60;

/** m²/s. Permits residual Float32 roundoff in nominally stationary water. */
export const LAKE_AT_REST_UNIT_DISCHARGE_M2_S = 1e-6;

/** Metres. Allows Float32 roundoff in depth or surface height against the initial lake. */
export const LAKE_AT_REST_HEIGHT_ERROR_M = 1e-6;

/** m²/s. Ensures the Float64 reference discharge signal exceeds the comparison margin. */
export const ELEVATED_RAIN_MIN_CPU_UNIT_DISCHARGE_M2_S = 1e-7;

/** m²/s. Allows Float32 rounding of the small rain-driven discharge against the Float64 reference. */
export const ELEVATED_RAIN_UNIT_DISCHARGE_ERROR_M2_S = 1e-7;

/** Metres for h, m²/s for hu and hv. Shared absolute limit for Float32 GPU versus Float64 CPU fields. */
export const FIELD_MAX_ABSOLUTE_ERROR = 1e-4;

/** Dimensionless. Relative L1 depth limit for accumulated Float32 error against the Float64 reference. */
export const DEPTH_RELATIVE_L1_ERROR = 1e-4;

/** Decimal places in seconds. Allows Float32 CFL reduction to round differently from Float64. */
export const CFL_TIME_DECIMAL_PLACES = 5;

/** Metres. Requires the scheme-order difference to exceed Float32 roundoff on the smooth case. */
export const MIN_ORDER_DEPTH_DIFFERENCE_M = 1e-6;

/** Decimal places in m³. Allows Float64 roundoff in the CPU closed-basin volume sum. */
export const CPU_WET_DRY_VOLUME_DECIMAL_PLACES = 7;

/** Decimal places in m³. Allows the larger Float32 roundoff in the GPU closed-basin volume sum. */
export const GPU_WET_DRY_VOLUME_DECIMAL_PLACES = 5;

/** Decimal places in seconds. The GPU advance clock stores its target time as a JavaScript Float64. */
export const ADVANCE_TIME_DECIMAL_PLACES = 12;

/** Decimal places in m³. Allows Float32 GPU rounding against the analytic inlet volume. */
export const ADVANCE_VOLUME_DECIMAL_PLACES = 6;

/** Metres. Allows Float32 envelope maximum depth rounding against the Float64 CPU maximum. */
export const ENVELOPE_MAX_DEPTH_ERROR_M = 1e-4;

/** m²/s. Allows Float32 envelope maximum unit discharge rounding against the Float64 CPU maximum. */
export const ENVELOPE_MAX_UNIT_DISCHARGE_ERROR_M2_S = 1e-4;

/** m/s. Allows Float32 roundoff in the GPU velocity maximum against the Float64 CPU maximum. */
export const ENVELOPE_MAX_SPEED_ERROR_M_S = 1e-3;

/** Metres. The GPU buffer and CPU copy share a Float32 source, so only a small readback margin is needed. */
export const DEPTH_FRAME_READBACK_ERROR_M = 1e-6;
