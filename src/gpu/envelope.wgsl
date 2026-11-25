struct EnvelopeParams {
  nx: u32, ny: u32, dryThreshold: f32, time: f32,
};
@group(0) @binding(0) var<storage, read> state: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> envelope: array<vec4f>;
@group(0) @binding(2) var<uniform> params: EnvelopeParams;

fn values(s: vec4f) -> vec2f {
  let q = length(s.yz);
  var speed = 0.0;
  if (s.x > params.dryThreshold) { speed = q / s.x; }
  return vec2f(speed, q);
}

@compute @workgroup_size(64)
fn initialize(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.nx * params.ny) { return; }
  let s = state[id.x];
  let v = values(s);
  envelope[id.x] = vec4f(s.x, v.x, v.y, params.time);
}

@compute @workgroup_size(64)
fn update(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= params.nx * params.ny) { return; }
  let s = state[id.x];
  let v = values(s);
  var e = envelope[id.x];
  if (s.x > e.x) { e.x = s.x; e.w = params.time; }
  e.y = max(e.y, v.x);
  e.z = max(e.z, v.y);
  envelope[id.x] = e;
}
