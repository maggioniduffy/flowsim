// First-order hydrostatic reconstruction (Audusse et al., 2004) and HLLC.
struct Params {
  nx: u32, ny: u32, dx: f32, dy: f32,
  dt: f32, gravity: f32, dry: f32, rain: f32,
  // Per edge: type (0 wall, 1 outflow, 2 inflow), start, end, discharge per unit width.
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
// flux through one face as seen by this cell; side -1 or +1.
fn face(index: u32, axis: u32, side: i32) -> vec3f {
  let x = index % p.nx;
  let y = index / p.nx;
  var outside = false;
  var neighborIndex = index;
  var boundary = p.west;
  var edgePosition = y;
  if (axis==0u) {
    if (side<0) {
      if (x==0u) {
        outside=true;
        boundary=p.west;
      }
      else{
        neighborIndex=index-1u;
      }
    } else {
      if (x+1u==p.nx) {
        outside=true;
        boundary=p.east;
      }
      else{
        neighborIndex=index+1u;
      }
    }
  } else {
    edgePosition=x;
    if (side<0) {
      if (y==0u) {
        outside=true;
        boundary=p.south;
      }
      else{
        neighborIndex=index-p.nx;
      }
    } else {
      if (y+1u==p.ny) {
        outside=true;
        boundary=p.north;
      }
      else{
        neighborIndex=index+p.nx;
      }
    }
  }
  let s = local(input[index],axis);
  var other = local(input[neighborIndex],axis);
  var neighborBed = aux[neighborIndex].x;
  if (outside) {
    neighborBed=aux[index].x;
    if (boundary.x == 2.0 && f32(edgePosition)>=boundary.y && f32(edgePosition)<boundary.z) {
      let q=boundary.w;
      let h=max(max(s.x,p.dry),pow(q*q/p.gravity,1.0/3.0));
      return global(vec3f(-f32(side)*q,q*q/h+0.5*p.gravity*s.x*s.x,0.0),axis);
    }
    if (boundary.x != 1.0) {
      other.y = -other.y;
    }
  }
  if (side<0) {
    let f=face_flux(other,s,neighborBed,aux[index].x);
    return global(f[0]+f[2],axis);
  }
  let f=face_flux(s,other,aux[index].x,neighborBed);
  return global(f[0]+f[1],axis);
}
@compute @workgroup_size(64)
fn step(@builtin(global_invocation_id) id: vec3u) {
  let i=id.x;
  if (i>=p.nx*p.ny) {
    return;
  }
  let old=input[i].xyz;
  var u=old-p.dt/p.dx*(face(i,0u,1)-face(i,0u,-1))-p.dt/p.dy*(face(i,1u,1)-face(i,1u,-1));
  u.x=max(0.0,u.x+p.dt*p.rain*aux[i].z);
  if (u.x<=p.dry) {
    u.y=0.0;
    u.z=0.0;
  } else {
    let speed=length(u.yz)/u.x;
    let factor=1.0+p.dt*p.gravity*aux[i].y*aux[i].y*speed/pow(u.x,4.0/3.0);
    u.yz/=factor;
  }
  output[i]=vec4f(u,0.0);
}
