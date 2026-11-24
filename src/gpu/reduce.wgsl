struct Params {
  count: u32, mode: u32, gravity: f32, dry: f32
};
@group(0) @binding(0) var<storage, read> input: array<f32>;
@group(0) @binding(1) var<storage, read_write> output: array<f32>;
@group(0) @binding(2) var<uniform> p: Params;
var<workgroup> scratch: array<f32,64>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) localIndex: u32, @builtin(workgroup_id) group: vec3u) {
  var value=0.0;
  if (id.x<p.count) {
    if (p.mode==0u) {
      let h=input[4u*id.x];
      value=sqrt(p.gravity*max(0.0,h));
      if (h>p.dry) {
        value+=max(abs(input[4u*id.x+1u]),abs(input[4u*id.x+2u]))/h;
      }
    } else {
      value=input[id.x];
    }
  }
  scratch[localIndex]=value;
  workgroupBarrier();
  var stride=32u;
  loop {
    if (localIndex<stride) {
      scratch[localIndex]=max(scratch[localIndex],scratch[localIndex+stride]);
    }
    workgroupBarrier();
    if (stride==1u) {
      break;
    }
    stride/=2u;
  }
  if (localIndex==0u) {
    output[group.x]=scratch[0];
  }
}
