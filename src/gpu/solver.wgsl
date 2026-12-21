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
    let inSegment = f32(edgePosition) >= boundary.y && f32(edgePosition) < boundary.z;
    if (boundary.x == 2.0 && inSegment) {
      let q=boundary.w;
      let h=max(max(s.x,p.dry),pow(q*q/p.gravity,1.0/3.0));
      return global(vec3f(-f32(side)*q,q*q/h+0.5*p.gravity*s.x*s.x,0.0),axis);
    }
    if (boundary.x >= 3.0 && inSegment) {
      if (s.x <= p.dry) { return vec3f(0.0); }
      other = controlled_ghost(s,side,boundary,aux[index].y);
    } else if (boundary.x != 1.0 || !inSegment) {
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
