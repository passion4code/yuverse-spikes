// World snapshots: the Yuhome split into square chunks, each a small quantised binary file.
// This is the shape a simulation server would stream to viewers: a manifest first (so the viewer
// knows the bounds and what's coming), then chunks nearest the camera first.
import { STATIC_PARTS, STRIDE, type Bounds, type StaticPart, type World, type StageId } from './world.ts';

/** Chunk edge length in world units: 8 blocks of 14. */
export const CHUNK_SIZE = 112;
/** Bytes per instance on the wire (vs 40 as raw floats). */
export const RECORD_BYTES = 16;
const POS_SCALE = 16; // 1/16 unit precision, ±2047 units of range
const SCALE_SCALE = 50; // 1/50 unit precision, up to 1310 units
const TAU = Math.PI * 2;

export interface ChunkInfo {
  key: string;
  cx: number;
  cz: number;
  /** File name relative to the manifest. */
  file: string;
  bytes: number;
  /** Instance counts per part, in manifest.parts order. */
  counts: number[];
}
export interface Manifest {
  version: 1;
  stage: StageId;
  label: string;
  bounds: Bounds;
  stats: World['stats'];
  chunkSize: number;
  parts: StaticPart[];
  /** Sorted nearest-to-centre first. */
  chunks: ChunkInfo[];
}

export const chunkOf = (x: number, z: number): [number, number] => [
  Math.floor(x / CHUNK_SIZE),
  Math.floor(z / CHUNK_SIZE),
];

/** Split a world into chunks and encode each one. Roads span the whole Yuhome, so they go in the centre chunk. */
export function encodeWorld(world: World, stage: StageId): { manifest: Manifest; files: Map<string, Uint8Array> } {
  const [ccx, ccz] = chunkOf(world.bounds.center, world.bounds.center);
  // key -> part -> record indices
  const groups = new Map<string, { cx: number; cz: number; idx: number[][] }>();
  STATIC_PARTS.forEach((part, pi) => {
    const { data, count } = world.parts[part];
    for (let k = 0; k < count; k++) {
      const [cx, cz] = part === 'road' ? [ccx, ccz] : chunkOf(data[k * STRIDE]!, data[k * STRIDE + 2]!);
      const key = `${cx}_${cz}`;
      let g = groups.get(key);
      if (!g) {
        g = { cx, cz, idx: STATIC_PARTS.map(() => []) };
        groups.set(key, g);
      }
      g.idx[pi]!.push(k);
    }
  });

  const files = new Map<string, Uint8Array>();
  const chunks: ChunkInfo[] = [];
  for (const [key, g] of groups) {
    const total = g.idx.reduce((s, list) => s + list.length, 0);
    const bytes = new Uint8Array(total * RECORD_BYTES);
    const view = new DataView(bytes.buffer);
    let r = 0;
    STATIC_PARTS.forEach((part, pi) => {
      const src = world.parts[part].data;
      for (const k of g.idx[pi]!) writeRecord(view, r++ * RECORD_BYTES, src, k * STRIDE);
    });
    const file = `${key}.bin`;
    files.set(file, bytes);
    chunks.push({ key, cx: g.cx, cz: g.cz, file, bytes: bytes.byteLength, counts: g.idx.map((l) => l.length) });
  }
  const d = (c: ChunkInfo) => Math.hypot(c.cx - ccx, c.cz - ccz);
  chunks.sort((a, b) => d(a) - d(b));

  return {
    manifest: {
      version: 1,
      stage,
      label: world.label,
      bounds: world.bounds,
      stats: world.stats,
      chunkSize: CHUNK_SIZE,
      parts: [...STATIC_PARTS],
      chunks,
    },
    files,
  };
}

function writeRecord(view: DataView, o: number, src: Float32Array, s: number): void {
  const q16 = (v: number) => Math.max(-32768, Math.min(32767, Math.round(v * POS_SCALE)));
  const u16 = (v: number) => Math.max(0, Math.min(65535, Math.round(v * SCALE_SCALE)));
  const u8 = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  view.setInt16(o, q16(src[s]!), true);
  view.setInt16(o + 2, q16(src[s + 1]!), true);
  view.setInt16(o + 4, q16(src[s + 2]!), true);
  view.setUint16(o + 6, u16(src[s + 3]!), true);
  view.setUint16(o + 8, u16(src[s + 4]!), true);
  view.setUint16(o + 10, u16(src[s + 5]!), true);
  const rot = ((src[s + 6]! % TAU) + TAU) % TAU;
  view.setUint8(o + 12, Math.round((rot / TAU) * 256) & 255);
  view.setUint8(o + 13, u8(src[s + 7]!));
  view.setUint8(o + 14, u8(src[s + 8]!));
  view.setUint8(o + 15, u8(src[s + 9]!));
}

/** Decode one chunk into per-part float records (STRIDE floats each), in manifest.parts order. */
export function decodeChunk(buffer: ArrayBuffer, counts: number[], parts: StaticPart[]): Map<StaticPart, Float32Array> {
  const view = new DataView(buffer);
  const out = new Map<StaticPart, Float32Array>();
  let o = 0;
  parts.forEach((part, pi) => {
    const n = counts[pi] ?? 0;
    const data = new Float32Array(n * STRIDE);
    for (let k = 0; k < n; k++, o += RECORD_BYTES) {
      const d = k * STRIDE;
      data[d] = view.getInt16(o, true) / POS_SCALE;
      data[d + 1] = view.getInt16(o + 2, true) / POS_SCALE;
      data[d + 2] = view.getInt16(o + 4, true) / POS_SCALE;
      data[d + 3] = view.getUint16(o + 6, true) / SCALE_SCALE;
      data[d + 4] = view.getUint16(o + 8, true) / SCALE_SCALE;
      data[d + 5] = view.getUint16(o + 10, true) / SCALE_SCALE;
      data[d + 6] = (view.getUint8(o + 12) / 256) * TAU;
      data[d + 7] = view.getUint8(o + 13) / 255;
      data[d + 8] = view.getUint8(o + 14) / 255;
      data[d + 9] = view.getUint8(o + 15) / 255;
    }
    out.set(part, data);
  });
  return out;
}
