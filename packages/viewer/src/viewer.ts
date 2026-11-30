// The Yuverse viewer: Babylon.js scene that streams a world snapshot chunk by chunk, draws it
// with thin instances, and swaps detailed glTF models in near the camera (level of detail).
//
// Loading order is the point of this module:
//   1. manifest   – bounds and the chunk list, so the camera, ground and sky are right at once
//   2. chunks     – nearest the camera first, drawn with cheap placeholder shapes as they land
//   3. details    – glTF models, fetched after the first view so they never delay it
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator.js';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { Frustum } from '@babylonjs/core/Maths/math.frustum.js';
import type { Plane } from '@babylonjs/core/Maths/math.plane.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import '@babylonjs/core/Meshes/thinInstanceMesh.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder.js';
import { CreatePolyhedron } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder.js';
import { CreateCapsule } from '@babylonjs/core/Meshes/Builders/capsuleBuilder.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder.js';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation.js';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import {
  PARTS,
  STATIC_PARTS,
  STRIDE,
  SKY,
  GROUND,
  OUTLINE,
  hexToRgb,
  decodeChunk,
  type Bounds,
  type FollowTarget,
  type Manifest,
  type PartName,
  type Quality,
  type StageId,
  type StaticPart,
  type World,
  type Yusian,
} from '@yuverse/world';
import { toonMaterial, outlineMaterial } from './materials.ts';
import { Network, NETWORKS, type NetworkId } from './network.ts';
import { parseGlb } from './glb.ts';
import { sphereVisible } from './culling.ts';

export type Milestone = 'engine' | 'manifest' | 'firstView' | 'details' | 'complete';
export interface ViewerEvent {
  milestone: Milestone;
  /** ms since navigation start */
  at: number;
  /** ms since this stage started loading */
  sinceLoad: number;
  stage: StageId | null;
}
export interface ViewerOptions {
  canvas: HTMLCanvasElement;
  /** Base URL that holds world/ and models/. */
  assetsBase?: string;
  network?: NetworkId;
  onEvent?: (e: ViewerEvent) => void;
}
export interface StageLoad {
  bounds: Bounds;
  stats: World['stats'];
  label: string;
  /** Resolves when every chunk is in. */
  done: Promise<void>;
}

/** Detail models, fetched in this order: Yusians first, then the commonest things on screen. */
const MODELS: { file: string; parts: PartName[] }[] = [
  { file: 'yusian', parts: ['yBody', 'yHead'] },
  { file: 'cottage', parts: ['cottageBody', 'cottageRoof'] },
  { file: 'tree', parts: ['trunk', 'canopy'] },
  { file: 'shop', parts: ['shopBody', 'shopRoof'] },
  { file: 'tower', parts: ['towerBody', 'towerRoof'] },
];
const CHUNK_RADIUS = 80; // ~ half-diagonal of a 112-unit chunk
/** Bounding sphere of a chunk for view culling: covers its footprint and the tallest towers. */
const CHUNK_SPHERE = { y: 15, r: 82 } as const;
const YUSIAN_SPHERE = { y: 0.8, r: 1.2 } as const;
/** Things switch to detail inside the LOD distance but only back beyond it times this, so they don't flip back and forth at the edge. */
const LOD_HYSTERESIS = 1.2;
const STREAM_CONCURRENCY = 4;

// ---------- Placeholder geometry: cheap shapes drawn until (and beyond) the detail range ----------
// There are tens of thousands of these, so every triangle counts: cylinder caps that are never seen
// (roof undersides, tower and trunk ends hidden by roofs, canopies and the ground) are left off.
type GeoFactory = (name: string, scene: Scene) => Mesh;
const shift = (m: Mesh, y: number) => (m.bakeTransformIntoVertices(Matrix.Translation(0, y, 0)), m);
const spin = (m: Mesh, a: number) => (m.bakeTransformIntoVertices(Matrix.RotationY(a)), m);
const flat = (m: Mesh) => (m.convertToFlatShadedMesh(), m);
const PLACEHOLDER: Record<PartName, GeoFactory> = {
  cottageBody: (n, s) => shift(CreateBox(n, { size: 1 }, s), 0.5),
  cottageRoof: (n, s) => flat(shift(spin(CreateCylinder(n, { height: 1, diameterTop: 0, diameterBottom: 1.56, tessellation: 4, cap: Mesh.NO_CAP }, s), Math.PI / 4), 0.5)),
  shopBody: (n, s) => shift(CreateBox(n, { size: 1 }, s), 0.5),
  shopRoof: (n, s) => shift(CreateBox(n, { size: 1 }, s), 0.5),
  towerBody: (n, s) => shift(CreateCylinder(n, { height: 1, diameterTop: 1, diameterBottom: 1.12, tessellation: 8, cap: Mesh.NO_CAP }, s), 0.5),
  towerRoof: (n, s) => flat(shift(CreateCylinder(n, { height: 1, diameterTop: 0, diameterBottom: 1.24, tessellation: 8, cap: Mesh.NO_CAP }, s), 0.5)),
  trunk: (n, s) => shift(CreateCylinder(n, { height: 1, diameterTop: 0.24, diameterBottom: 0.32, tessellation: 5, cap: Mesh.NO_CAP }, s), 0.5),
  canopy: (n, s) => flat(CreateIcoSphere(n, { radius: 0.8, subdivisions: 1, flat: true }, s)),
  road: (n, s) => shift(CreateBox(n, { size: 1 }, s), 0.5),
  hill: (n, s) => flat(CreatePolyhedron(n, { type: 2, size: 0.62 }, s)),
  yBody: (n, s) => shift(CreateCapsule(n, { radius: 0.26, height: 0.94, tessellation: 8, capSubdivisions: 3 }, s), 0.55),
  yHead: (n, s) => shift(CreateSphere(n, { diameter: 0.48, segments: 4 }, s), 1.2),
};

/** A mesh drawn with thin instances, plus its outline twin, backed by growable buffers. */
class InstanceSet {
  matrices = new Float32Array(0);
  colors = new Float32Array(0);
  count = 0;
  readonly tris: number;
  readonly outline: Mesh | null;
  readonly mesh: Mesh;
  readonly part: PartName;

  constructor(mesh: Mesh, part: PartName, outlineMat: StandardMaterial) {
    this.mesh = mesh;
    this.part = part;
    const cfg = PARTS[part];
    mesh.receiveShadows = true;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.isPickable = false;
    mesh.doNotSyncBoundingInfo = true;
    this.tris = mesh.getTotalIndices() / 3;
    if (cfg.outline) {
      // Own copy of the geometry: thin-instance buffers live on the geometry, so it can't be shared.
      const o = new Mesh(`${mesh.name}-outline`, mesh.getScene());
      VertexData.ExtractFromMesh(mesh).applyToMesh(o);
      o.material = outlineMat;
      o.alwaysSelectAsActiveMesh = true;
      o.isPickable = false;
      this.outline = o;
    } else {
      this.outline = null;
    }
    this.ensure(64);
  }

  ensure(n: number) {
    if (n * 16 <= this.matrices.length) return;
    const cap = Math.max(n, (this.matrices.length / 16) * 2);
    const m = new Float32Array(cap * 16);
    const c = new Float32Array(cap * 4).fill(1);
    m.set(this.matrices);
    c.set(this.colors);
    this.matrices = m;
    this.colors = c;
    this.mesh.thinInstanceSetBuffer('matrix', m, 16, false);
    this.mesh.thinInstanceSetBuffer('color', c, 4, false);
    this.outline?.thinInstanceSetBuffer('matrix', m, 16, false);
  }

  /**
   * Upload the first n instances. Colours are re-set rather than updated: in Babylon 9.36,
   * thinInstanceBufferUpdated('color') didn't reach the GPU in our tests, while re-setting the buffer does.
   */
  commit(n: number, colorsChanged = true) {
    this.count = n;
    if (colorsChanged) this.mesh.thinInstanceSetBuffer('color', this.colors, 4, false);
    this.mesh.thinInstanceCount = n;
    this.mesh.thinInstanceBufferUpdated('matrix');
    if (this.outline) {
      this.outline.thinInstanceCount = n;
      this.outline.thinInstanceBufferUpdated('matrix');
    }
  }

  dispose() {
    this.mesh.dispose();
    this.outline?.dispose();
  }
}

interface ChunkData {
  cx: number;
  cz: number;
  near: boolean;
  /** In view (with a margin); chunks out of view aren't drawn. */
  visible: boolean;
  parts: Map<StaticPart, { matrices: Float32Array; colors: Float32Array; count: number }>;
}

const tmpM = new Matrix();
const tmpQ = new Quaternion();
const tmpP = new Vector3();
const tmpS = new Vector3();
const UP = Vector3.Up();
function compose(out: Float32Array, k: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, rot: number) {
  Quaternion.RotationAxisToRef(UP, rot, tmpQ);
  Matrix.ComposeToRef(tmpS.set(sx, sy, sz), tmpQ, tmpP.set(x, y, z), tmpM);
  tmpM.copyToArray(out, k * 16);
}

export class Viewer {
  readonly engine: Engine;
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;
  readonly network: Network;
  readonly label = `Babylon.js ${Engine.Version}`;
  readonly gpu: string;
  /** Detailed models near the camera. Off = placeholders everywhere, for comparison. */
  lodEnabled = true;

  private readonly canvas: HTMLCanvasElement;
  private readonly base: string;
  private readonly onEvent: (e: ViewerEvent) => void;
  private readonly sun: DirectionalLight;
  private readonly ground: Mesh;
  private readonly toon: StandardMaterial;
  /** Same look as toon, nudged towards the camera in depth so roofs always cover the wall tops they sit on. */
  private readonly roofToon: StandardMaterial;
  private readonly outlineMat: StandardMaterial;
  private readonly instr: SceneInstrumentation;
  private shadowGen: ShadowGenerator | null = null;
  private quality: Quality | null = null;

  private readonly low = new Map<PartName, InstanceSet>();
  private readonly high = new Map<PartName, InstanceSet>();
  private chunks = new Map<string, ChunkData>();
  private bounds: Bounds | null = null;
  private stage: StageId | null = null;
  private loadStart = 0;
  private generation = 0;
  private abort: AbortController | null = null;
  private dirty = false;
  private lastRebuild = 0;
  private lastLodCheck = 0;
  private pendingFirstView = false;
  private detailsStarted = false;
  private view: 'overview' | 'street' = 'overview';
  private interacting = false;
  private lastT = performance.now();
  private yusianColors: Yusian[] = [];
  /** Per Yusian: 0 out of view, 1 placeholder, 2 detail. A change reorders instances, so colours re-upload. */
  private yusianState = new Uint8Array(0);
  private planes: Plane[] = [];
  private yusianColorsDirty = true;

  constructor(opts: ViewerOptions) {
    this.canvas = opts.canvas;
    this.base = opts.assetsBase ?? '/';
    this.onEvent = opts.onEvent ?? (() => {});
    this.network = new Network(NETWORKS[opts.network ?? 'real']);

    const engine = new Engine(this.canvas, true, { powerPreference: 'high-performance', adaptToDeviceRatio: false, stencil: false });
    const scene = new Scene(engine);
    this.engine = engine;
    this.scene = scene;
    scene.skipPointerMovePicking = true;
    const c3 = (hex: string) => new Color3(...hexToRgb(hex));
    const sky = c3(SKY);
    scene.clearColor = new Color4(sky.r, sky.g, sky.b, 1);
    scene.fogMode = Scene.FOGMODE_LINEAR;
    scene.fogColor = sky;
    scene.ambientColor = Color3.Black();

    const camera = new ArcRotateCamera('cam', 0.8, 0.9, 60, Vector3.Zero(), scene);
    camera.fov = (45 * Math.PI) / 180;
    camera.minZ = 1;
    camera.upperBetaLimit = Math.PI * 0.46;
    camera.lowerRadiusLimit = 4;
    camera.wheelDeltaPercentage = 0.01;
    camera.pinchDeltaPercentage = 0.004;
    camera.panningSensibility = 60;
    camera.attachControl(this.canvas, true);
    this.camera = camera;
    this.canvas.addEventListener('pointerdown', () => (this.interacting = true));
    window.addEventListener('pointerup', () => (this.interacting = false));

    const hemi = new HemisphericLight('hemi', new Vector3(0, 1, 0), scene);
    hemi.diffuse = c3('#e8f4ff');
    hemi.groundColor = c3('#6f8f55');
    hemi.specular = Color3.Black();
    hemi.intensity = 0.65;
    const sun = new DirectionalLight('sun', new Vector3(-0.5, -1, -0.3), scene);
    sun.diffuse = c3('#fff1d6');
    sun.specular = Color3.Black();
    sun.intensity = 0.75;
    sun.autoUpdateExtends = false;
    sun.autoCalcShadowZBounds = false;
    this.sun = sun;

    this.toon = toonMaterial('toon', scene);
    // A wall's top face and its roof's eaves are only a few cm apart. At orbit distance a phone's depth
    // buffer can't tell them apart, so the wall top shows through the roof in flickering patches.
    this.roofToon = toonMaterial('roofToon', scene);
    this.roofToon.zOffset = -1;
    this.roofToon.zOffsetUnits = -4;
    this.outlineMat = outlineMaterial(scene, c3(OUTLINE));
    for (const part of Object.keys(PARTS) as PartName[]) {
      const mesh = PLACEHOLDER[part](`${part}-low`, scene);
      mesh.material = this.materialFor(part);
      this.low.set(part, new InstanceSet(mesh, part, this.outlineMat));
    }

    const ground = CreateDisc('ground', { radius: 1, tessellation: 64 }, scene);
    ground.rotation.x = Math.PI / 2;
    ground.material = toonMaterial('groundMat', scene, c3(GROUND));
    ground.receiveShadows = true;
    ground.isPickable = false;
    this.ground = ground;

    this.instr = new SceneInstrumentation(scene);
    this.gpu = engine.getGlInfo().renderer;
    this.emit('engine');
  }

  private emit(milestone: Milestone) {
    const at = performance.now();
    this.onEvent({ milestone, at, sinceLoad: at - this.loadStart, stage: this.stage });
  }

  // ---------- Streaming ----------
  async loadStage(stage: StageId): Promise<StageLoad> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const gen = ++this.generation;
    this.stage = stage;
    this.loadStart = performance.now();
    this.chunks = new Map();
    this.dirty = true;

    const manifest = await this.network.fetchJson<Manifest>(`${this.base}world/${stage}/manifest.json`, abort.signal);
    if (gen !== this.generation) throw new DOMException('Superseded', 'AbortError');
    this.applyBounds(manifest.bounds);
    this.emit('manifest');
    const done = this.streamChunks(manifest, gen, abort.signal).catch((err: unknown) => {
      if ((err as Error)?.name !== 'AbortError') throw err; // a newer stage load replaced this one
    });
    return { bounds: manifest.bounds, stats: manifest.stats, label: manifest.label, done };
  }

  private async streamChunks(manifest: Manifest, gen: number, signal: AbortSignal): Promise<void> {
    const [first] = manifest.chunks;
    // The first view is the centre chunk and its eight neighbours: what the opening camera frames up close.
    const near = new Set(
      manifest.chunks.filter((c) => first && Math.abs(c.cx - first.cx) <= 1 && Math.abs(c.cz - first.cz) <= 1).map((c) => c.key)
    );
    let nearLeft = near.size;
    const queue = [...manifest.chunks];
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const buf = await this.network.fetchBytes(`${this.base}world/${manifest.stage}/${c.file}`, signal);
        if (gen !== this.generation) return;
        this.addChunk(c.key, c.cx, c.cz, decodeChunk(buf, c.counts, manifest.parts));
        if (near.has(c.key) && --nearLeft === 0) this.pendingFirstView = true;
      }
    };
    await Promise.all(Array.from({ length: STREAM_CONCURRENCY }, worker));
    if (gen !== this.generation) return;
    this.emit('complete');
  }

  private addChunk(key: string, cx: number, cz: number, decoded: Map<StaticPart, Float32Array>) {
    const parts: ChunkData['parts'] = new Map();
    for (const [part, data] of decoded) {
      const count = data.length / STRIDE;
      if (!count) continue;
      const matrices = new Float32Array(count * 16);
      const colors = new Float32Array(count * 4);
      for (let k = 0; k < count; k++) {
        const o = k * STRIDE;
        compose(matrices, k, data[o]!, data[o + 1]!, data[o + 2]!, data[o + 3]!, data[o + 4]!, data[o + 5]!, data[o + 6]!);
        colors[k * 4] = data[o + 7]!;
        colors[k * 4 + 1] = data[o + 8]!;
        colors[k * 4 + 2] = data[o + 9]!;
        colors[k * 4 + 3] = 1;
      }
      parts.set(part, { matrices, colors, count });
    }
    const chunk: ChunkData = { cx, cz, near: false, visible: false, parts };
    chunk.near = this.isNear(chunk);
    chunk.visible = this.inView(chunk);
    this.chunks.set(key, chunk);
    this.dirty = true;
  }

  private materialFor(part: PartName): StandardMaterial {
    return part.endsWith('Roof') ? this.roofToon : this.toon;
  }

  private inView(c: ChunkData, wasVisible = false): boolean {
    if (this.planes.length === 0) return true;
    const size = 112;
    return sphereVisible(this.planes, (c.cx + 0.5) * size, CHUNK_SPHERE.y, (c.cz + 0.5) * size, CHUNK_SPHERE.r, wasVisible);
  }

  private isNear(c: ChunkData): boolean {
    if (!this.lodEnabled || !this.quality) return false;
    const size = 112;
    const x = (c.cx + 0.5) * size;
    const z = (c.cz + 0.5) * size;
    const p = this.camera.position;
    const range = this.quality.lodDistance * (c.near ? LOD_HYSTERESIS : 1);
    return Math.hypot(p.x - x, p.y, p.z - z) - CHUNK_RADIUS < range;
  }

  /** Copy every chunk's instances into the low or high set for each part. */
  private rebuild() {
    for (const part of STATIC_PARTS) {
      const hi = this.high.get(part);
      let nLow = 0;
      let nHigh = 0;
      for (const c of this.chunks.values()) {
        const p = c.parts.get(part);
        if (!p || !c.visible) continue;
        if (hi && c.near) nHigh += p.count;
        else nLow += p.count;
      }
      const lo = this.low.get(part)!;
      lo.ensure(nLow);
      hi?.ensure(nHigh);
      let a = 0;
      let b = 0;
      for (const c of this.chunks.values()) {
        const p = c.parts.get(part);
        if (!p || !c.visible) continue;
        if (hi && c.near) {
          hi.matrices.set(p.matrices, b * 16);
          hi.colors.set(p.colors, b * 4);
          b += p.count;
        } else {
          lo.matrices.set(p.matrices, a * 16);
          lo.colors.set(p.colors, a * 4);
          a += p.count;
        }
      }
      lo.commit(nLow);
      hi?.commit(nHigh);
    }
    this.dirty = false;
    this.lastRebuild = performance.now();
  }

  // ---------- Detail models ----------
  private async loadDetails() {
    for (const model of MODELS) {
      const bytes = await this.network.fetchBytes(`${this.base}models/${model.file}.glb`);
      for (const part of parseGlb(bytes, { colorSpace: 'gamma' })) {
        const name = part.name as PartName;
        if (!(name in PARTS)) continue;
        const mesh = new Mesh(name, this.scene);
        const data = new VertexData();
        data.positions = part.positions;
        data.normals = part.normals;
        data.colors = part.colors;
        data.indices = part.indices;
        data.applyToMesh(mesh);
        mesh.material = this.materialFor(name);
        mesh.useVertexColors = !!part.colors;
        mesh.hasVertexAlpha = false;
        const set = new InstanceSet(mesh, name, this.outlineMat);
        if (set.outline) set.outline.setEnabled(!!this.quality?.outlines);
        if (this.shadowGen && PARTS[name].shadow) this.shadowGen.addShadowCaster(mesh, false);
        this.high.get(name)?.dispose();
        this.high.set(name, set);
      }
      this.dirty = true;
    }
    this.emit('details');
  }

  // ---------- Public API ----------
  private applyBounds(b: Bounds) {
    this.bounds = b;
    const cx = b.center;
    const r = b.radius;
    this.ground.scaling.setAll(r * 6 + 400);
    this.ground.position.set(cx, 0, cx);
    this.scene.fogStart = r * 1.2;
    this.scene.fogEnd = r * 5 + 120;
    this.placeSun();
  }

  private placeSun() {
    if (!this.bounds) return;
    const cx = this.bounds.center;
    const r = this.bounds.radius;
    const sun = this.sun;
    sun.position.set(cx + r * 0.6 + 20, r * 1.1 + 40, cx + r * 0.35 + 10);
    sun.direction = new Vector3(cx, 0, cx).subtract(sun.position).normalize();
    sun.orthoLeft = sun.orthoBottom = -(r + 12);
    sun.orthoRight = sun.orthoTop = r + 12;
    sun.shadowMinZ = 1;
    sun.shadowMaxZ = r * 4 + 120;
  }

  setYusianColors(list: Yusian[]) {
    this.yusianColors = list;
    this.yusianColorsDirty = true;
  }

  /** Per-frame Yusian positions (x, y, z, rotY stride 4). Near ones get the detailed model; ones out of view are skipped. */
  setYusians(buf: Float32Array, n: number) {
    const parts = ['yBody', 'yHead'] as const;
    const range = (this.quality?.lodDistance ?? 0) * 0.5;
    const p = this.camera.position;
    // Colours only need re-uploading when the instance order changes: something entered or left
    // the view, or swapped between placeholder and detail.
    const canDetail = this.lodEnabled && this.high.has('yBody');
    if (this.yusianState.length !== n) {
      this.yusianState = new Uint8Array(n);
      this.yusianColorsDirty = true;
    }
    for (let k = 0; k < n; k++) {
      const x = buf[k * 4]!;
      const z = buf[k * 4 + 2]!;
      const was = this.yusianState[k]!;
      let state = 0;
      if (this.planes.length === 0 || sphereVisible(this.planes, x, YUSIAN_SPHERE.y, z, YUSIAN_SPHERE.r, was > 0)) {
        const r = was === 2 ? range * LOD_HYSTERESIS : range;
        state = canDetail && Math.hypot(p.x - x, p.y, p.z - z) < r ? 2 : 1;
      }
      if (state !== was) {
        this.yusianState[k] = state;
        this.yusianColorsDirty = true;
      }
    }
    const colorsChanged = this.yusianColorsDirty;
    this.yusianColorsDirty = false;
    for (const part of parts) {
      const lo = this.low.get(part)!;
      const hi = this.lodEnabled ? this.high.get(part) : undefined;
      lo.ensure(n);
      hi?.ensure(n);
      let a = 0;
      let b = 0;
      for (let k = 0; k < n; k++) {
        const state = this.yusianState[k]!;
        if (state === 0) continue;
        const o = k * 4;
        const x = buf[o]!;
        const z = buf[o + 2]!;
        const near = hi && state === 2;
        const set = near ? hi : lo;
        const i = near ? b++ : a++;
        compose(set.matrices, i, x, buf[o + 1]!, z, 1.25, 1.25, 1.25, buf[o + 3]!);
        if (colorsChanged) {
          const y = this.yusianColors[k];
          const rgb = y ? (part === 'yBody' ? y.body : y.skin) : ([1, 1, 1] as const);
          set.colors[i * 4] = rgb[0];
          set.colors[i * 4 + 1] = rgb[1];
          set.colors[i * 4 + 2] = rgb[2];
          set.colors[i * 4 + 3] = 1;
        }
      }
      lo.commit(a, colorsChanged);
      hi?.commit(b, colorsChanged);
      if (!this.lodEnabled) this.high.get(part)?.commit(0, false);
    }
  }

  setQuality(q: Quality) {
    const prev = this.quality;
    this.quality = q;
    this.engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, q.pixelRatio));
    this.engine.resize();
    for (const set of [...this.low.values(), ...this.high.values()]) set.outline?.setEnabled(q.outlines);
    for (const c of this.chunks.values()) c.near = this.isNear(c);
    this.dirty = true;
    if (prev && prev.shadows === q.shadows && prev.shadowMap === q.shadowMap) return;
    this.shadowGen?.dispose();
    this.shadowGen = null;
    if (q.shadows) {
      const sg = new ShadowGenerator(q.shadowMap, this.sun);
      sg.usePercentageCloserFiltering = true;
      sg.bias = 0.0015;
      sg.normalBias = 0.02;
      for (const set of [...this.low.values(), ...this.high.values()]) if (PARTS[set.part].shadow) sg.addShadowCaster(set.mesh, false);
      this.shadowGen = sg;
      this.placeSun();
    }
  }

  setLod(on: boolean) {
    this.lodEnabled = on;
    for (const c of this.chunks.values()) c.near = this.isNear(c);
    this.dirty = true;
  }

  frameCamera(b: Bounds) {
    const cx = b.center;
    const d = b.radius * 1.9 + 14;
    this.camera.setTarget(new Vector3(cx, 0, cx));
    this.camera.setPosition(new Vector3(cx + d * 0.7, d * 0.62, cx + d * 0.7));
    this.camera.upperRadiusLimit = d * 3;
    this.camera.maxZ = d * 8 + 800;
  }

  setView(next: 'overview' | 'street') {
    this.view = next;
    if (next === 'overview') this.camera.attachControl(this.canvas, true);
    else this.camera.detachControl();
  }

  followCamera(f: FollowTarget, dt: number) {
    const goal = new Vector3(f.x - f.dx * 8, 4.5, f.z - f.dz * 8);
    this.camera.setPosition(Vector3.Lerp(this.camera.position, goal, 1 - Math.pow(0.02, dt)));
    this.camera.setTarget(new Vector3(f.x + f.dx * 4, 1, f.z + f.dz * 4));
  }

  render() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    if (this.view === 'overview' && !this.interacting) this.camera.alpha += 0.0628 * dt;
    // Depth precision depends mostly on the near plane. Phone GPUs have little to spare, so keep it
    // as far out as the view allows: nothing is ever closer than ~2% of the orbit distance.
    this.camera.minZ = this.view === 'overview' ? Math.max(1, this.camera.radius * 0.02) : 1;

    if (now - this.lastLodCheck > 250) {
      this.lastLodCheck = now;
      for (const c of this.chunks.values()) {
        const near = this.isNear(c);
        if (near !== c.near) {
          c.near = near;
          this.dirty = true;
        }
      }
    }
    if (this.dirty && now - this.lastRebuild > 120) this.rebuild();

    this.engine.beginFrame();
    this.scene.render();
    this.engine.endFrame();
    // View culling for the next frame, from the camera as just rendered: a cheap sphere test per chunk.
    // The rebuild it triggers is throttled, and the cull margin covers what the camera turns meanwhile.
    this.planes = Frustum.GetPlanes(this.camera.getTransformationMatrix());
    for (const c of this.chunks.values()) {
      const visible = this.inView(c, c.visible);
      if (visible !== c.visible) {
        c.visible = visible;
        this.dirty = true;
      }
    }

    if (this.pendingFirstView && !this.dirty) {
      this.pendingFirstView = false;
      this.emit('firstView');
      if (!this.detailsStarted) {
        this.detailsStarted = true;
        this.loadDetails().catch((err) => console.error('Detail models failed to load', err));
      }
    }
  }

  stats() {
    let tris = 0;
    const shadows = this.quality?.shadows;
    for (const set of [...this.low.values(), ...this.high.values()]) {
      const drawn = set.mesh.thinInstanceCount * set.tris;
      tris += drawn * (shadows && PARTS[set.part].shadow ? 2 : 1);
      if (set.outline && this.quality?.outlines) tris += drawn;
    }
    return { draws: this.instr.drawCallsCounter.current, tris };
  }

  /** How many instances are drawn with detailed models right now. */
  detailCount(): number {
    let n = 0;
    for (const set of this.high.values()) n += set.count;
    return n;
  }

  canvasSize(): [number, number] {
    return [this.canvas.width, this.canvas.height];
  }
}
