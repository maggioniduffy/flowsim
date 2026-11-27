struct Params { nx: u32, ny: u32, maximum: f32, dry: f32, stops: array<vec4f, 4>, corners: array<vec4f, 4> };
@group(0) @binding(0) var<storage, read> depth: array<f32>;
@group(0) @binding(1) var<storage, read> activeMask: array<u32>;
@group(0) @binding(2) var<uniform> params: Params;
struct Vertex { @builtin(position) position: vec4f, @location(0) uv: vec2f };
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Vertex {
  let ids = array<u32, 6>(0, 1, 2, 0, 2, 3);
  let uv = array<vec2f, 4>(vec2f(0, 1), vec2f(0, 0), vec2f(1, 0), vec2f(1, 1));
  let i = ids[index];
  var out: Vertex;
  out.position = vec4f(params.corners[i].xy, 0, 1); out.uv = uv[i]; return out;
}
@fragment fn fragment(in: Vertex) -> @location(0) vec4f {
  let x = min(u32(clamp(in.uv.x, 0, 1) * f32(params.nx)), params.nx - 1);
  let y = min(u32(clamp(in.uv.y, 0, 1) * f32(params.ny)), params.ny - 1);
  let k = (params.ny - 1 - y) * params.nx + x;
  let h = depth[k];
  if (activeMask[k] == 0 || !(h > params.dry) || h > 3.402823e38) { return vec4f(0); }
  var ratio = 0.0;
  if (params.maximum > 0) { ratio = h / params.maximum; }
  let p = clamp(ratio, 0, 1) * 3;
  let lo = u32(floor(p)); let hi = min(lo + 1, 3u);
  return vec4f(mix(params.stops[lo].rgb, params.stops[hi].rgb, p - f32(lo)), 1);
}
