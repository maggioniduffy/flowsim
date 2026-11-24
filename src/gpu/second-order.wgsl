@group(0) @binding(4) var<storage, read> base: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> draining: array<f32>;

fn minmod(a: f32, b: f32) -> f32 {
  if (a*b <= 0.0) { return 0.0; }
  return sign(a)*min(abs(a),abs(b));
}
fn primitive(index: u32) -> vec4f {
  let s=input[index];
  return vec4f(0.0,s.x,velocity(s.y,s.x),velocity(s.z,s.x));
}
// Reconstructed h, hu, hv, bed at the requested side of a cell.
fn reconstruct(index: u32, axis: u32, side: i32) -> vec4f {
  let x=index%p.nx; let y=index/p.nx;
  let center=primitive(index);
  var slope=vec4f(0.0);
  if ((axis==0u && x>0u && x+1u<p.nx) || (axis==1u && y>0u && y+1u<p.ny)) {
    var stride=1u;
    if (axis==1u) { stride=p.nx; }
    let left=primitive(index-stride); let right=primitive(index+stride);
    for (var k=1u; k<4u; k++) { slope[k]=minmod(center[k]-left[k],right[k]-center[k]); }
    slope[0]=minmod((center.y-left.y)+(aux[index].x-aux[index-stride].x), (right.y-center.y)+(aux[index+stride].x-aux[index].x));
  }
  let face=center+0.5*f32(side)*slope;
  let depth=max(0.0,face.y);
  return vec4f(depth,depth*face.z,depth*face.w,face.x - (depth-center.y));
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
  let s=local(own,axis);
  var otherFace=reconstruct(neighbor,axis,-side);
  var other=local(otherFace,axis);
  if (outside) {
    otherFace=own; other=s;
    if (boundary.x==2.0 && f32(position)>=boundary.y && f32(position)<boundary.z) {
      let q=boundary.w; let h=max(max(s.x,p.dry),pow(q*q/p.gravity,1.0/3.0));
      return global(vec3f(-f32(side)*q,q*q/h+0.5*p.gravity*s.x*s.x,0.0),axis);
    }
    if (boundary.x!=1.0) { other.y=-other.y; }
  }
  var bedDifference=(aux[neighbor].x-aux[index].x)+(otherFace.w-own.w);
  if (outside) { bedDifference=0.0; }
  var f: mat3x3f;
  var correction: vec3f;
  if (side<0) { f=face_flux(other,s,bedDifference,0.0); correction=f[2]; }
  else { f=face_flux(s,other,0.0,bedDifference); correction=f[1]; }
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
  u.y-=p.dt*p.gravity*old.x*(xright.w-xleft.w)/p.dx;
  u.z-=p.dt*p.gravity*old.x*(yright.w-yleft.w)/p.dy;
  u.x=max(0.0,u.x+p.dt*p.rain*aux[index].z);
  if (u.x<=p.dry) { u.y=0.0; u.z=0.0; }
  return u;
}
@compute @workgroup_size(64)
fn rk1(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=p.nx*p.ny) { return; }
  output[id.x]=vec4f(euler(id.x),0.0);
}
@compute @workgroup_size(64)
fn rk2(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=p.nx*p.ny) { return; }
  var u=0.5*(base[id.x].xyz+euler(id.x));
  if(u.x<=p.dry) { u.y=0.0; u.z=0.0; }
  output[id.x]=vec4f(u,0.0);
}
@compute @workgroup_size(64)
fn friction(@builtin(global_invocation_id) id: vec3u) {
  if(id.x>=p.nx*p.ny) { return; }
  var u=input[id.x].xyz;
  if(u.x<=p.dry) { u.y=0.0; u.z=0.0; }
  else { let speed=length(u.yz)/u.x; let factor=1.0+0.5*p.dt*p.gravity*aux[id.x].y*aux[id.x].y*speed/pow(u.x,4.0/3.0); u.yz/=factor; }
  output[id.x]=vec4f(u,0.0);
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
