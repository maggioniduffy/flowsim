@group(0) @binding(4) var<storage, read> base: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> draining: array<f32>;

fn minmod(a: f32, b: f32) -> f32 {
  if (a*b <= 0.0) { return 0.0; }
  return sign(a)*min(abs(a),abs(b));
}
fn primitive(index: u32) -> vec4f {
  let s=input[index];
  return vec4f(s.w,s.x,velocity(s.y,s.x),velocity(s.z,s.x));
}
struct FaceState { state: vec4f, etaBase: f32, etaOffset: f32 }
// The state contains h, hu, hv and the bed offset from the cell centre.
fn reconstruct(index: u32, axis: u32, side: i32) -> FaceState {
  let x=index%p.nx; let y=index/p.nx;
  let center=primitive(index);
  var slope=vec4f(0.0);
  if ((axis==0u && x>0u && x+1u<p.nx) || (axis==1u && y>0u && y+1u<p.ny)) {
    var stride=1u;
    if (axis==1u) { stride=p.nx; }
    let left=primitive(index-stride); let right=primitive(index+stride);
    for (var k=1u; k<4u; k++) { slope[k]=minmod(center[k]-left[k],right[k]-center[k]); }
    slope.x=minmod((aux[index].w-aux[index-stride].w)+(center.x-left.x), (aux[index+stride].w-aux[index].w)+(right.x-center.x));
  }
  let face=center+0.5*f32(side)*slope;
  let depth=max(0.0,face.y);
  return FaceState(vec4f(depth,depth*face.z,depth*face.w,0.5*f32(side)*(slope.x-slope.y)),aux[index].w,face.x);
}
fn second_flux(l: vec3f, r: vec3f, zl: f32, zr: f32, el: vec2f, er: vec2f) -> mat3x3f {
  let z=max(zl,zr);
  let hl=max(0.0,(el.x-z)+el.y); let hr=max(0.0,(er.x-z)+er.y);
  let ls=vec3f(hl,hl*velocity(l.y,l.x),hl*velocity(l.z,l.x));
  let rs=vec3f(hr,hr*velocity(r.y,r.x),hr*velocity(r.z,r.x));
  return mat3x3f(hllc(ls,rs),vec3f(0.0,0.5*p.gravity*(l.x*l.x-hl*hl),0.0),vec3f(0.0,0.5*p.gravity*(r.x*r.x-hr*hr),0.0));
}
fn face(index: u32, axis: u32, side: i32, limit: bool) -> vec3f {
  let x=index%p.nx; let y=index/p.nx;
  var neighbor=index; var outside=false; var boundary=p.west; var position=y;
  if (axis==0u) {
    if (side<0) { if (x==0u) { outside=true; boundary=p.west; } else { neighbor=index-1u; } }
    else { if (x+1u==p.nx) { outside=true; boundary=p.east; } else { neighbor=index+1u; } }
  } else {
    position=x;
    if (side<0) { if (y==0u) { outside=true; boundary=p.south; } else { neighbor=index-p.nx; } }
    else { if (y+1u==p.ny) { outside=true; boundary=p.north; } else { neighbor=index+p.nx; } }
  }
  let own=reconstruct(index,axis,side);
  let s=local(own.state,axis);
  var otherFace=reconstruct(neighbor,axis,-side);
  var other=local(otherFace.state,axis);
  if (outside) {
    otherFace=own; other=s;
    let inSegment = f32(position) >= boundary.y && f32(position) < boundary.z;
    if (boundary.x == 2.0 && inSegment) {
      let q=boundary.w; let h=max(max(s.x,p.dry),pow(q*q/p.gravity,1.0/3.0));
      return global(vec3f(-f32(side)*q,q*q/h+0.5*p.gravity*s.x*s.x,0.0),axis);
    }
    if (boundary.x >= 3.0 && inSegment) {
      if (s.x <= p.dry) { return vec3f(0.0); }
      other=controlled_ghost(s,side,boundary,aux[index].y);
      // Same bed and surface datum. Only the depth changes.
      otherFace.etaOffset+=other.x-s.x;
    } else if (boundary.x != 1.0 || !inSegment) { other.y=-other.y; }
  }
  let ownBed=aux[index].x+own.state.w;
  var otherBed=aux[neighbor].x+otherFace.state.w;
  if (outside) { otherBed=ownBed; }
  var f: mat3x3f;
  var correction: vec3f;
  if (side<0) { f=second_flux(other,s,otherBed,ownBed,vec2f(otherFace.etaBase,otherFace.etaOffset),vec2f(own.etaBase,own.etaOffset)); correction=f[2]; }
  else { f=second_flux(s,other,ownBed,otherBed,vec2f(own.etaBase,own.etaOffset),vec2f(otherFace.etaBase,otherFace.etaOffset)); correction=f[1]; }
  var factor=1.0;
  if (limit) {
    if (f[0].x*f32(side)>0.0) { factor=draining[index]; }
    else if (!outside && f[0].x*f32(side)<0.0) { factor=draining[neighbor]; }
  }
  return global(f[0]*factor+correction,axis);
}
fn euler(index: u32) -> vec3f {
  let old=input[index].xyz;
  var u=old-p.dt/p.dx*(face(index,0u,1,true)-face(index,0u,-1,true))-p.dt/p.dy*(face(index,1u,1,true)-face(index,1u,-1,true));
  let xleft=reconstruct(index,0u,-1); let xright=reconstruct(index,0u,1);
  let yleft=reconstruct(index,1u,-1); let yright=reconstruct(index,1u,1);
  u.y-=p.dt*p.gravity*old.x*(xright.state.w-xleft.state.w)/p.dx;
  u.z-=p.dt*p.gravity*old.x*(yright.state.w-yleft.state.w)/p.dy;
  u.x=max(0.0,u.x+p.dt*p.rain*aux[index].z);
  if (u.x<=p.dry) { u.y=0.0; u.z=0.0; }
  return u;
}
@compute @workgroup_size(64)
fn rk1(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=p.nx*p.ny) { return; }
  let u=euler(id.x);
  let eta=max(aux[id.x].x-aux[id.x].w,input[id.x].w+(u.x-input[id.x].x));
  output[id.x]=vec4f(u,eta);
}
@compute @workgroup_size(64)
fn rk2(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=p.nx*p.ny) { return; }
  let eu=euler(id.x);
  var u=0.5*(base[id.x].xyz+eu);
  if(u.x<=p.dry) { u.y=0.0; u.z=0.0; }
  let eta=max(aux[id.x].x-aux[id.x].w,base[id.x].w+0.5*((input[id.x].w-base[id.x].w)+(eu.x-input[id.x].x)));
  output[id.x]=vec4f(u,eta);
}
@compute @workgroup_size(64)
fn friction(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=p.nx*p.ny) { return; }
  var u=input[id.x].xyz;
  if(u.x<=p.dry) { u.y=0.0; u.z=0.0; }
  else { let speed=length(u.yz)/u.x; let factor=1.0+0.5*p.dt*p.gravity*aux[id.x].y*aux[id.x].y*speed/pow(u.x,4.0/3.0); u.yz/=factor; }
  output[id.x]=vec4f(u,input[id.x].w);
}

// Outgoing depth rate (m/s), excluding rain and prescribed inbound discharge.
// A shared donor factor limits each face on both cells, preserving volume.
@compute @workgroup_size(64)
fn drain(@builtin(global_invocation_id) id: vec3u) {
  let i=id.x;
  if (i>=p.nx*p.ny) { return; }
  let outgoing=(max(0.0,face(i,0u,1,false).x)+max(0.0,-face(i,0u,-1,false).x))/p.dx
    +(max(0.0,face(i,1u,1,false).x)+max(0.0,-face(i,1u,-1,false).x))/p.dy;
  var factor=1.0;
  if (outgoing>0.0) { factor=min(1.0,input[i].x/(p.dt*outgoing)); }
  draining[i]=factor;
}
