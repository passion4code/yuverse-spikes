// A minimal GLB reader for Yuverse detail models: triangle meshes with POSITION, NORMAL, COLOR_0
// and indices, one node per part, no textures or compression. It replaces Babylon's full glTF
// loader, which brought ~450 KB (uncompressed) of loader and PBR material code we don't use.
// If models start needing textures, skins or mesh compression, switch to @babylonjs/loaders.

export interface GlbMesh {
  name: string;
  positions: Float32Array;
  normals: Float32Array | null;
  /** RGBA, one per vertex, in the colour space asked for (linear by default, as glTF stores it). */
  colors: Float32Array | null;
  indices: Uint32Array;
}

interface Accessor {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: 'SCALAR' | 'VEC3' | 'VEC4';
}
interface GltfJson {
  nodes: { name?: string; mesh?: number; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors: Accessor[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  extensionsRequired?: string[];
}

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const COMPONENTS = { SCALAR: 1, VEC3: 3, VEC4: 4 } as const;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;

export interface ParseOptions {
  /**
   * Convert from glTF's right-handed space to Babylon's left-handed default by mirroring Z.
   * The mirror also turns glTF's counter-clockwise front faces into Babylon's clockwise ones,
   * so the index order must stay as it is.
   */
  leftHanded?: boolean;
  /**
   * glTF stores vertex colours in linear space. Babylon's StandardMaterial works in gamma space,
   * so viewers using it should ask for 'gamma', or models render too dark.
   */
  colorSpace?: 'linear' | 'gamma';
}

const GAMMA = 1 / 2.2; // matches Babylon's Color3.toGammaSpace

export function parseGlb(buffer: ArrayBuffer, { leftHanded = true, colorSpace = 'linear' }: ParseOptions = {}): GlbMesh[] {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== GLB_MAGIC) throw new Error('Not a GLB file');
  if (view.getUint32(4, true) !== 2) throw new Error('Only glTF 2.0 is supported');

  let json: GltfJson | null = null;
  let bin: DataView | null = null;
  for (let o = 12; o < view.byteLength; ) {
    const length = view.getUint32(o, true);
    const type = view.getUint32(o + 4, true);
    if (type === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, o + 8, length))) as GltfJson;
    else if (type === CHUNK_BIN) bin = new DataView(buffer, o + 8, length);
    o += 8 + length;
  }
  if (!json || !bin) throw new Error('GLB is missing its JSON or binary chunk');
  if (json.extensionsRequired?.length) throw new Error(`Unsupported glTF extensions: ${json.extensionsRequired.join(', ')}`);
  const gltf = json;
  const data = bin;

  const read = (index: number): Float32Array | Uint32Array => {
    const a = gltf.accessors[index];
    if (!a) throw new Error(`Missing accessor ${index}`);
    const bv = gltf.bufferViews[a.bufferView];
    if (!bv) throw new Error(`Missing buffer view ${a.bufferView}`);
    const n = COMPONENTS[a.type];
    const size = a.componentType === FLOAT || a.componentType === UNSIGNED_INT ? 4 : 2;
    const stride = bv.byteStride ?? n * size;
    const base = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out = a.componentType === FLOAT ? new Float32Array(a.count * n) : new Uint32Array(a.count * n);
    for (let i = 0; i < a.count; i++) {
      for (let c = 0; c < n; c++) {
        const at = base + i * stride + c * size;
        out[i * n + c] =
          a.componentType === FLOAT
            ? data.getFloat32(at, true)
            : a.componentType === UNSIGNED_SHORT
              ? data.getUint16(at, true)
              : a.componentType === UNSIGNED_INT
                ? data.getUint32(at, true)
                : NaN;
      }
    }
    if (a.componentType !== FLOAT && a.componentType !== UNSIGNED_SHORT && a.componentType !== UNSIGNED_INT) {
      throw new Error(`Unsupported component type ${a.componentType}`);
    }
    return out;
  };

  const meshes: GlbMesh[] = [];
  for (const node of gltf.nodes) {
    if (node.mesh === undefined) continue;
    if (node.matrix || node.translation || node.rotation || node.scale) {
      throw new Error(`Node ${node.name ?? '?'} has a transform; bake transforms into the mesh when exporting`);
    }
    const mesh = gltf.meshes[node.mesh];
    const prim = mesh?.primitives[0];
    if (!prim || mesh.primitives.length !== 1) throw new Error(`Node ${node.name ?? '?'} must have exactly one primitive`);
    if ((prim.mode ?? 4) !== 4) throw new Error('Only triangle lists are supported');
    if (prim.attributes.POSITION === undefined) throw new Error(`Node ${node.name ?? '?'} has no positions`);

    const positions = read(prim.attributes.POSITION) as Float32Array;
    const normals = prim.attributes.NORMAL !== undefined ? (read(prim.attributes.NORMAL) as Float32Array) : null;
    let colors: Float32Array | null = null;
    if (prim.attributes.COLOR_0 !== undefined) {
      const raw = read(prim.attributes.COLOR_0) as Float32Array;
      const n = COMPONENTS[gltf.accessors[prim.attributes.COLOR_0]!.type];
      colors = new Float32Array((raw.length / n) * 4).fill(1);
      for (let i = 0; i < raw.length / n; i++) for (let c = 0; c < n; c++) {
          const v = raw[i * n + c]!;
          colors[i * 4 + c] = colorSpace === 'gamma' && c < 3 ? Math.pow(v, GAMMA) : v;
        }
    }
    // Non-indexed primitives (allowed by glTF) are plain triangle lists: index them in order.
    const indices =
      prim.indices !== undefined ? Uint32Array.from(read(prim.indices)) : Uint32Array.from({ length: positions.length / 3 }, (_, i) => i);

    if (leftHanded) {
      for (let i = 2; i < positions.length; i += 3) positions[i] = -positions[i]!;
      if (normals) for (let i = 2; i < normals.length; i += 3) normals[i] = -normals[i]!;
    }
    meshes.push({ name: node.name ?? `mesh${node.mesh}`, positions, normals, colors, indices });
  }
  return meshes;
}
