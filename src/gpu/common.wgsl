// First-order hydrostatic reconstruction (Audusse et al., 2004) and HLLC.
struct Params {
  nx: u32, ny: u32, dx: f32, dy: f32,
  dt: f32, gravity: f32, dry: f32, rain: f32,
  // Per edge: type (0 wall, 1 outflow, 2 inflow, 3 normalDepth, 4 criticalDepth),
  // start, exclusive end, discharge per unit width (2) or slope (3).
  west: vec4f, east: vec4f, south: vec4f, north: vec4f,
};
@group(0) @binding(0) var<storage, read> input: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4f>;
// aux = bed, Manning n, rainfall factor, unused
@group(0) @binding(2) var<storage, read> aux: array<vec4f>;
@group(0) @binding(3) var<uniform> p: Params;
fn velocity(q: f32, h: f32) -> f32 {
  if (h <= p.dry) {
    return 0.0;
  }
  return q / h;
}
// State in local coordinates (depth, normal momentum, transverse momentum).
fn physical(s: vec3f) -> vec3f {
  let u = velocity(s.y,s.x);
  let v = velocity(s.z,s.x);
  return vec3f(s.y, s.y*u + 0.5*p.gravity*s.x*s.x, s.y*v);
}
fn hllc(lin: vec3f, rin: vec3f) -> vec3f {
  let l=vec3f(lin.x,lin.x*velocity(lin.y,lin.x),lin.x*velocity(lin.z,lin.x));
  let r=vec3f(rin.x,rin.x*velocity(rin.y,rin.x),rin.x*velocity(rin.z,rin.x));
  if (l.x <= p.dry && r.x <= p.dry) {
    return vec3f(0.0,0.25*p.gravity*(l.x*l.x+r.x*r.x),0.0);
  }
  let ul = velocity(l.y,l.x);
  let ur = velocity(r.y,r.x);
  let cl = sqrt(p.gravity*l.x);
  let cr = sqrt(p.gravity*r.x);
  var sl = min(ul-cl,ur-cr);
  var sr = max(ul+cl,ur+cr);
  if (l.x <= p.dry) {
    sl = ur-2.0*cr;
    sr = ur+cr;
  }
  if (r.x <= p.dry) {
    sl = ul-cl;
    sr = ul+2.0*cl;
  }
  let fl = physical(l);
  let fr = physical(r);
  if (sl >= 0.0) {
    return fl;
  }
  if (sr <= 0.0) {
    return fr;
  }
  let denom = l.x*(sl-ul)-r.x*(sr-ur);
  var sm = 0.0;
  if (abs(denom) > 1e-15) {
    sm = (0.5*p.gravity*(r.x*r.x-l.x*l.x)+l.y*(sl-ul)-r.y*(sr-ur))/denom;
  }
  if (sm >= 0.0) {
    let hs = l.x*(sl-ul)/(sl-sm);
    return fl+sl*(vec3f(hs,hs*sm,hs*velocity(l.z,l.x))-l);
  }
  let hs = r.x*(sr-ur)/(sr-sm);
  return fr+sr*(vec3f(hs,hs*sm,hs*velocity(r.z,r.x))-r);
}
// Return flux and pressure corrections for the left and right cells.
fn face_flux(l0: vec3f, r0: vec3f, zl: f32, zr: f32) -> mat3x3f {
  let z = max(zl,zr);
  let hl = max(0.0,l0.x-(z-zl));
  let hr = max(0.0,r0.x-(z-zr));
  let l = vec3f(hl,hl*velocity(l0.y,l0.x),hl*velocity(l0.z,l0.x));
  let r = vec3f(hr,hr*velocity(r0.y,r0.x),hr*velocity(r0.z,r0.x));
  let f = hllc(l,r);
  return mat3x3f(f,vec3f(0.0,0.5*p.gravity*(l0.x*l0.x-hl*hl),0.0),vec3f(0.0,0.5*p.gravity*(r0.x*r0.x-hr*hr),0.0));
}
fn local(s: vec4f, axis: u32) -> vec3f {
  if (axis==0u) {
    return s.xyz;
  }
  return vec3f(s.x,s.z,s.y);
}
fn global(s: vec3f, axis: u32) -> vec3f {
  if (axis==0u) {
    return s;
  }
  return vec3f(s.x,s.z,s.y);
}

// Mirror boundaryGhost. Derivation sin verificar. The caller skips dry faces.
fn controlled_ghost(s: vec3f, side: i32, boundary: vec4f, n: f32) -> vec3f {
  let u = f32(side)*s.y/s.x;
  let c = sqrt(p.gravity*s.x);
  if (u < 0.0) { return vec3f(s.x,-s.y,s.z); }
  if (u >= c) { return s; }

  // Preserve the outgoing invariant. Start at the critical limit.
  let r = u+2.0*c;
  var v = r/3.0;
  var h = v*v/p.gravity;
  if (boundary.x == 3.0) {
    let k = sqrt(boundary.w)/n;
    if (k*pow(h,2.0/3.0) < v) {
      var lo = h;
      var hi = r*r/(4.0*p.gravity);
      for (var i=0u; i<32u; i++) {
        let mid = (lo+hi)*0.5;
        if (k*pow(mid,2.0/3.0)+2.0*sqrt(p.gravity*mid) < r) { lo=mid; }
        else { hi=mid; }
      }
      h = (lo+hi)*0.5;
      v = k*pow(h,2.0/3.0);
    }
  }
  return vec3f(h,f32(side)*h*v,h*(s.z/s.x));
}
