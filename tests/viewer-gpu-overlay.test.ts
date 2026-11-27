import { expect, it } from 'vitest';
import { cornersToClip, packDepthUniforms } from '../src/ui/viewer/gpu-depth-overlay';

it('projects the four bitmap corners into clip coordinates', () => {
  expect(Array.from(cornersToClip([[0, 0], [0, 10], [20, 10], [20, 0]], p => p, 20, 10)))
    .toEqual([-1, 1, -1, -1, 1, -1, 1, 1]);
});

it('packs grid parameters and normalized ramp stops', () => {
  const raw = packDepthUniforms(2, 3, 4, 0.5, [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]);
  expect(Array.from(new Uint32Array(raw, 0, 2))).toEqual([2, 3]);
  expect(Array.from(new Float32Array(raw, 8, 2))).toEqual([4, 0.5]);
  expect(Array.from(new Float32Array(raw, 16, 4))).toEqual([1, 0, 0, 1]);
});

import { vi, afterEach } from 'vitest';
import { GpuDepthOverlay } from '../src/ui/viewer/gpu-depth-overlay';
afterEach(() => vi.unstubAllGlobals());
it('reports asynchronous shader validation errors through the failure callback', async () => {
  const canvas = { className: '', setAttribute: vi.fn(), getContext: () => ({ configure: vi.fn(), unconfigure: vi.fn() }), remove: vi.fn() };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('navigator', { gpu: { getPreferredCanvasFormat: () => 'rgba8unorm' } });
  vi.stubGlobal('GPUTextureUsage', { RENDER_ATTACHMENT: 1, COPY_SRC: 2 });
  vi.stubGlobal('GPUBufferUsage', { STORAGE: 1, COPY_DST: 2, UNIFORM: 4 });
  const buffer = { destroy: vi.fn() };
  const device = { pushErrorScope: vi.fn(), popErrorScope: vi.fn().mockResolvedValue(null),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [{ type: 'error', message: 'bad shader' }] }) }),
    createRenderPipeline: () => ({}), createBuffer: () => buffer, queue: { writeBuffer: vi.fn() }, lost: new Promise(() => {}) };
  const failure = vi.fn();
  new GpuDepthOverlay(device as unknown as GPUDevice, { append: vi.fn() } as unknown as HTMLElement, new Uint8Array([1]), failure);
  await vi.waitFor(() => expect(failure).toHaveBeenCalledWith('bad shader'));
  expect(device.pushErrorScope).toHaveBeenCalledWith('validation');
});

it('reports validation errors from the first draw bind group', async () => {
  const context = { configure: vi.fn(), unconfigure: vi.fn(), getCurrentTexture: () => ({ createView: vi.fn() }) };
  const canvas = { className: '', style: { display: '' }, width: 0, height: 0, parentElement: { clientWidth: 10, clientHeight: 10 },
    setAttribute: vi.fn(), getContext: () => context, remove: vi.fn() };
  vi.stubGlobal('document', { createElement: () => canvas });
  vi.stubGlobal('navigator', { gpu: { getPreferredCanvasFormat: () => 'rgba8unorm' } });
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('GPUTextureUsage', { RENDER_ATTACHMENT: 1, COPY_SRC: 2 });
  vi.stubGlobal('GPUBufferUsage', { STORAGE: 1, COPY_DST: 2, UNIFORM: 4 });
  const buffer = { destroy: vi.fn() };
  const pass = { setPipeline: vi.fn(), setBindGroup: vi.fn(), draw: vi.fn(), end: vi.fn() };
  const device = { pushErrorScope: vi.fn(), popErrorScope: vi.fn().mockResolvedValue(null).mockResolvedValueOnce(null).mockResolvedValueOnce({ message: 'bad binding' }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipeline: () => ({ getBindGroupLayout: vi.fn() }), createBuffer: () => buffer, createBindGroup: vi.fn(),
    createCommandEncoder: () => ({ beginRenderPass: () => pass, finish: vi.fn() }),
    queue: { writeBuffer: vi.fn(), submit: vi.fn() }, lost: new Promise(() => {}) };
  const failure = vi.fn();
  const overlay = new GpuDepthOverlay(device as unknown as GPUDevice, { append: vi.fn() } as unknown as HTMLElement, new Uint8Array([1]), failure);
  overlay.draw(buffer as unknown as GPUBuffer, [[0, 0], [0, 1], [1, 1], [1, 0]], p => p, 1, 1, 1, 0, []);
  await vi.waitFor(() => expect(failure).toHaveBeenCalledWith('bad binding'));
  // Construction, bind group, and draw submission are each scoped.
  expect(device.pushErrorScope).toHaveBeenCalledTimes(3);
  expect(device.popErrorScope).toHaveBeenCalledTimes(3);
});
