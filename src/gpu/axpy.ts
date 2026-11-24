import { axpy } from "../cpu/axpy";
import shader from "./axpy.wgsl?raw";

export async function runSmoke(device: GPUDevice): Promise<void> {
  const x = new Float32Array([1, -2, 3, 4]);
  const y = new Float32Array([5, 6, -7, 8]);
  const expected = axpy(2, Float64Array.from(x), Float64Array.from(y));
  const inputX = device.createBuffer({
    size: x.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const inputY = device.createBuffer({
    size: y.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
  });
  const output = device.createBuffer({
    size: x.byteLength,
    usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
  });
  const readback = device.createBuffer({
    size: x.byteLength,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  try {
    device.queue.writeBuffer(inputX, 0, x);
    device.queue.writeBuffer(inputY, 0, y);
    const pipeline = device.createComputePipeline({
      layout: "auto",
      compute: {
        module: device.createShaderModule({ code: shader }),
        entryPoint: "main",
      },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: inputX } },
        { binding: 1, resource: { buffer: inputY } },
        { binding: 2, resource: { buffer: output } },
      ],
    });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(1);
    pass.end();
    encoder.copyBufferToBuffer(output, 0, readback, 0, x.byteLength);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const actual = new Float32Array(readback.getMappedRange());
    if (
      !expected.every((value, index) => Math.abs(value - actual[index]) <= 1e-6)
    )
      throw new Error("GPU smoke result differs from CPU");
    readback.unmap();
  } finally {
    inputX.destroy();
    inputY.destroy();
    output.destroy();
    readback.destroy();
  }
}
