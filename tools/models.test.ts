import { describe, expect, it } from 'vitest';
import { PARTS, type PartName } from '@yuverse/world';
import { parseGlb } from '../packages/viewer/src/glb.ts';
import { buildModels } from './models.ts';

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
        seen.add(m.name);
      }
    }
    // Every part except the flat road and hill tiles has a detail model.
    const detailed = (Object.keys(PARTS) as PartName[]).filter((p) => p !== 'road' && p !== 'hill');
    expect([...seen].sort()).toEqual(detailed.sort());
  }, 30_000);
});
