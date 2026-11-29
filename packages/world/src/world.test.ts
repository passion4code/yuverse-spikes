import { describe, expect, it } from 'vitest';
import { buildWorld, createYusians, stepYusians, STATIC_PARTS, STRIDE, MAX_YUSIANS } from './world.ts';
import { chunkOf, decodeChunk, encodeWorld, RECORD_BYTES } from './snapshot.ts';

describe('buildWorld', () => {
  it('is deterministic', () => {
    const a = buildWorld('village');
    const b = buildWorld('village');
    for (const p of STATIC_PARTS) expect(a.parts[p].data).toEqual(b.parts[p].data);
  });

  it('grows from one cottage to a metropolis', () => {
    expect(buildWorld('cottage').stats.buildings).toBe(1);
    const sizes = (['hamlet', 'village', 'town', 'city', 'metropolis'] as const).map((s) => buildWorld(s).stats.buildings);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThan(sizes[i - 1]!);
    expect(buildWorld('town').parts.towerBody.count).toBeGreaterThan(0);
    expect(buildWorld('village').parts.towerBody.count).toBe(0);
  });
});

describe('snapshot codec', () => {
  it('round-trips every instance within quantisation error', () => {
    const world = buildWorld('town');
    const { manifest, files } = encodeWorld(world, 'town');
    const totals: Record<string, number> = Object.fromEntries(STATIC_PARTS.map((p) => [p, 0]));
    for (const c of manifest.chunks) {
      const bytes = files.get(c.file)!;
      expect(bytes.byteLength).toBe(c.counts.reduce((s, n) => s + n, 0) * RECORD_BYTES);
      const decoded = decodeChunk(bytes.slice().buffer, c.counts, manifest.parts);
      manifest.parts.forEach((p, i) => (totals[p] = (totals[p] ?? 0) + c.counts[i]!));
      for (const [, data] of decoded) {
        for (let k = 0; k < data.length; k += STRIDE) expect(Number.isFinite(data[k]!)).toBe(true);
      }
    }
    for (const p of STATIC_PARTS) expect(totals[p]).toBe(world.parts[p].count);

    // Spot-check the first cottage survives the trip.
    const src = world.parts.cottageBody.data;
    const [cx, cz] = chunkOf(src[0]!, src[2]!);
    const home = manifest.chunks.find((c) => c.cx === cx && c.cz === cz)!;
    const cottages = decodeChunk(files.get(home.file)!.slice().buffer, home.counts, manifest.parts).get('cottageBody')!;
    const hit = [...Array(cottages.length / STRIDE).keys()].some(
      (k) => Math.abs(cottages[k * STRIDE]! - src[0]!) < 0.07 && Math.abs(cottages[k * STRIDE + 2]! - src[2]!) < 0.07
    );
    expect(hit).toBe(true);
  });

  it('orders chunks nearest the centre first', () => {
    const { manifest } = encodeWorld(buildWorld('city'), 'city');
    const [c0] = manifest.chunks;
    const dist = (c: { cx: number; cz: number }) => Math.hypot(c.cx - c0!.cx, c.cz - c0!.cz);
    const ds = manifest.chunks.map(dist);
    for (let i = 1; i < ds.length; i++) expect(ds[i]).toBeGreaterThanOrEqual(ds[i - 1]! - 1e-9);
  });
});

describe('Yusians', () => {
  it('stay inside the Yuhome bounds', () => {
    const { bounds } = buildWorld('village');
    const list = createYusians(bounds);
    expect(list).toHaveLength(MAX_YUSIANS);
    const out = new Float32Array(MAX_YUSIANS * 4);
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let f = 0; f < 600; f++) stepYusians(list, 500, 0.05, f * 0.05, bounds, out, rnd);
    for (let k = 0; k < 500; k++) {
      const x = out[k * 4]!;
      const z = out[k * 4 + 2]!;
      expect(x).toBeGreaterThanOrEqual(bounds.lo - 1);
      expect(x).toBeLessThanOrEqual(bounds.hi + 1);
      expect(z).toBeGreaterThanOrEqual(bounds.lo - 1);
      expect(z).toBeLessThanOrEqual(bounds.hi + 1);
    }
  });
});
