import { describe, expect, it } from 'vitest';
import { parseGlb } from './glb.ts';

/** Build a one-triangle GLB the way our exporter lays it out (strided views, uint16 indices, vec4 colours). */
function triangleGlb(extra: Record<string, unknown> = {}): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 1]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const colors = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
  const indices = new Uint16Array([0, 1, 2, 0]); // padded to 4-byte alignment
  const parts = [positions, normals, colors, indices];
  const offsets: number[] = [];
  let len = 0;
  for (const p of parts) {
    offsets.push(len);
    len += p.byteLength;
  }
  const bin = new Uint8Array(len);
  parts.forEach((p, i) => bin.set(new Uint8Array(p.buffer), offsets[i]));
  const json = {
    asset: { version: '2.0' },
    nodes: [{ name: 'cottageBody', mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, indices: 3, mode: 4 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: 36, byteStride: 12 },
      { buffer: 0, byteOffset: offsets[1], byteLength: 36, byteStride: 12 },
      { buffer: 0, byteOffset: offsets[2], byteLength: 48, byteStride: 16 },
      { buffer: 0, byteOffset: offsets[3], byteLength: 6 },
    ],
    buffers: [{ byteLength: len }],
    ...extra,
  };
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const jsonBytes = new TextEncoder().encode(text);
  const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
  const out = new ArrayBuffer(total);
  const v = new DataView(out);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, jsonBytes.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out, 20).set(jsonBytes);
  const b = 20 + jsonBytes.length;
  v.setUint32(b, bin.length, true);
  v.setUint32(b + 4, 0x004e4942, true);
  new Uint8Array(out, b + 8).set(bin);
  return out;
}

describe('parseGlb', () => {
  it('reads named meshes with positions, normals, colours and indices', () => {
    const [m] = parseGlb(triangleGlb(), { leftHanded: false });
    expect(m!.name).toBe('cottageBody');
    expect(Array.from(m!.positions)).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 1]);
    expect(Array.from(m!.normals!)).toEqual([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect(Array.from(m!.colors!.slice(0, 4))).toEqual([1, 0, 0, 1]);
    expect(Array.from(m!.indices)).toEqual([0, 1, 2]);
  });

  it('converts to left-handed space by mirroring Z and keeping the index order', () => {
    const [m] = parseGlb(triangleGlb());
    expect(m!.positions[8]).toBe(-1);
    expect(m!.normals![2]).toBe(-1);
    expect(Array.from(m!.indices)).toEqual([0, 1, 2]);
  });

  it('indexes non-indexed primitives in order', () => {
    const glb = triangleGlb({
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 }, mode: 4 }] }],
    });
    expect(Array.from(parseGlb(glb, { leftHanded: false })[0]!.indices)).toEqual([0, 1, 2]);
  });

  it('rejects files it cannot represent', () => {
    expect(() => parseGlb(new ArrayBuffer(16))).toThrow('Not a GLB');
    expect(() => parseGlb(triangleGlb({ extensionsRequired: ['KHR_draco_mesh_compression'] }))).toThrow('Unsupported glTF extensions');
    expect(() => parseGlb(triangleGlb({ nodes: [{ name: 'x', mesh: 0, translation: [1, 0, 0] }] }))).toThrow('has a transform');
  });
});
