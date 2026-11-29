import { describe, expect, it } from 'vitest';
import { PARTS, type PartName } from '@yuverse/world';
import { parseGlb, type GlbMesh } from '../packages/viewer/src/glb.ts';
import { buildModels } from './models.ts';

/**
 * Share of triangles whose winding agrees with their vertex normals under Babylon's default
 * (left-handed, clockwise front faces): there, cross(b - a, c - a) points into the surface.
 * A model read inside-out scores near 0 and renders hollow, with its outline drawn over it.
 */
function outwardFacing(m: GlbMesh): number {
  const p = m.positions;
  const n = m.normals!;
  let ok = 0;
  let counted = 0;
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t]! * 3, m.indices[t + 1]! * 3, m.indices[t + 2]! * 3];
    const u = [p[b]! - p[a]!, p[b + 1]! - p[a + 1]!, p[b + 2]! - p[a + 2]!];
    const v = [p[c]! - p[a]!, p[c + 1]! - p[a + 1]!, p[c + 2]! - p[a + 2]!];
    const x = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const dot = x[0]! * (n[a]! + n[b]! + n[c]!) + x[1]! * (n[a + 1]! + n[b + 1]! + n[c + 1]!) + x[2]! * (n[a + 2]! + n[b + 2]! + n[c + 2]!);
    if (Math.abs(dot) < 1e-9) continue; // zero-area triangles, e.g. at a sphere's poles
    counted++;
    if (dot < 0) ok++;
  }
  return ok / counted;
}

// Contract between the model exporter and the viewer's GLB reader.
describe('detail models', () => {
  it('parse into one coloured mesh per known part', async () => {
    const models = await buildModels();
    const seen = new Set<string>();
    for (const [file, bytes] of models) {
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      for (const m of parseGlb(buffer)) {
        expect(m.name in PARTS, `${file}: ${m.name}`).toBe(true);
        expect(m.normals?.length).toBe(m.positions.length);
        expect(m.colors?.length).toBe((m.positions.length / 3) * 4);
        expect(m.indices.length % 3).toBe(0);
        expect(Math.max(...m.indices)).toBeLessThan(m.positions.length / 3);
        expect(outwardFacing(m), `${file}: ${m.name} faces outward`).toBeGreaterThan(0.99);
        seen.add(m.name);
      }
    }
    // Every part except the flat road and hill tiles has a detail model.
    const detailed = (Object.keys(PARTS) as PartName[]).filter((p) => p !== 'road' && p !== 'hill');
    expect([...seen].sort()).toEqual(detailed.sort());
  }, 30_000);

  it('keep the colours they were authored with', async () => {
    // The exporter writes linear colours; read back in gamma space they must match the source.
    const bytes = (await buildModels()).get('cottage.glb')!;
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const body = parseGlb(buffer, { colorSpace: 'gamma' }).find((m) => m.name === 'cottageBody')!;
    const trim = [0.72, 0.68, 0.64]; // TRIM in models.ts
    const found = Array.from({ length: body.colors!.length / 4 }, (_, i) => body.colors!.slice(i * 4, i * 4 + 3)).some((c) =>
      c.every((v, k) => Math.abs(v - trim[k]!) < 0.01)
    );
    expect(found).toBe(true);
  }, 30_000);
});
