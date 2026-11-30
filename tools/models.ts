// Builds the detailed glTF models the streaming viewer swaps in near the camera.
// Stand-ins for real art: each part keeps the placeholder's conventions (pivot at the base,
// about one unit across) so instance transforms work for both. Tintable surfaces are white,
// because the viewer multiplies vertex colours by each instance's colour.
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js';
import { Scene } from '@babylonjs/core/scene.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js';
import { Matrix } from '@babylonjs/core/Maths/math.vector.js';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder.js';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder.js';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder.js';
import { CreateCapsule } from '@babylonjs/core/Meshes/Builders/capsuleBuilder.js';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder.js';
import { GLTF2Export } from '@babylonjs/serializers/glTF/2.0/index.js';

type Rgb = [number, number, number];
const WHITE: Rgb = [1, 1, 1];
const DOOR: Rgb = [0.42, 0.3, 0.22];
const GLASS: Rgb = [0.36, 0.48, 0.62];
const TRIM: Rgb = [0.72, 0.68, 0.64];
const BRICK: Rgb = [0.62, 0.42, 0.36];
const DARK: Rgb = [0.12, 0.1, 0.16];
const CLOTH: Rgb = [0.95, 0.35, 0.35];

let scene: Scene;

/** Bake a transform and a flat colour into a fresh mesh. */
function piece(mesh: Mesh, color: Rgb, m: Matrix = Matrix.Identity()): Mesh {
  mesh.bakeTransformIntoVertices(m);
  const n = mesh.getTotalVertices();
  const colors = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) colors.set([...color, 1], i * 4);
  mesh.setVerticesData(VertexBuffer.ColorKind, colors);
  mesh.removeVerticesData(VertexBuffer.UVKind); // untextured: keeps every piece's attributes the same for merging
  return mesh;
}
const T = (x: number, y: number, z: number) => Matrix.Translation(x, y, z);
const S = (x: number, y: number, z: number) => Matrix.Scaling(x, y, z);
const box = (c: Rgb, sx: number, sy: number, sz: number, x: number, y: number, z: number) =>
  piece(CreateBox('b', { size: 1 }, scene), c, S(sx, sy, sz).multiply(T(x, y, z)));

/** Triangular prism along x: a gable roof with base 1×1 at y=0 and ridge at y=1. */
function gable(c: Rgb, overhang = 1.12): Mesh {
  const w = overhang / 2;
  const P = [
    [-w, 0, -w], [w, 0, -w], [w, 1, 0], [-w, 1, 0], // slope -z
    [-w, 0, w], [-w, 1, 0], [w, 1, 0], [w, 0, w], // slope +z
    [-w, 0, -w], [-w, 1, 0], [-w, 0, w], // gable -x
    [w, 0, -w], [w, 0, w], [w, 1, 0], // gable +x
    [-w, 0, -w], [-w, 0, w], [w, 0, w], [w, 0, -w], // bottom
  ];
  const positions = P.flat();
  // Clockwise seen from outside, Babylon's front-face convention.
  const indices = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 14, 16, 17];
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const vd = new VertexData();
  vd.positions = positions;
  vd.indices = indices;
  vd.normals = normals;
  const mesh = new Mesh('gable', scene);
  vd.applyToMesh(mesh);
  mesh.convertToFlatShadedMesh();
  return piece(mesh, c);
}

function merge(name: string, parts: Mesh[], flat = false): Mesh {
  const merged = Mesh.MergeMeshes(parts, true, true)!;
  if (flat) merged.convertToFlatShadedMesh();
  merged.name = name;
  return merged;
}

function cottage() {
  merge('cottageBody', [
    box(WHITE, 1, 1, 1, 0, 0.5, 0),
    box(TRIM, 1.04, 0.12, 1.04, 0, 0.06, 0), // plinth
    box(DOOR, 0.24, 0.46, 0.04, 0, 0.23, 0.51),
    box(GLASS, 0.2, 0.2, 0.04, -0.3, 0.6, 0.51),
    box(GLASS, 0.2, 0.2, 0.04, 0.3, 0.6, 0.51),
    box(GLASS, 0.04, 0.2, 0.2, 0.51, 0.6, 0),
    box(GLASS, 0.04, 0.2, 0.2, -0.51, 0.6, 0),
  ]);
  merge('cottageRoof', [gable(WHITE), box(BRICK, 0.14, 0.5, 0.14, 0.28, 0.55, -0.18)]);
}

function shop() {
  const awning: Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const m = CreateBox('a', { size: 1 }, scene);
    awning.push(piece(m, i % 2 ? WHITE : CLOTH, S(1 / 6, 0.04, 0.3).multiply(Matrix.RotationX(0.35)).multiply(T(-0.5 + (i + 0.5) / 6, 0.5, 0.6))));
  }
  merge('shopBody', [
    box(WHITE, 1, 1, 1, 0, 0.5, 0),
    box(GLASS, 0.7, 0.3, 0.04, 0, 0.25, 0.51),
    box(DOOR, 0.5, 0.12, 0.05, 0, 0.62, 0.52), // sign
    box(GLASS, 0.2, 0.18, 0.04, -0.28, 0.82, 0.51),
    box(GLASS, 0.2, 0.18, 0.04, 0.28, 0.82, 0.51),
    ...awning,
  ]);
  merge('shopRoof', [
    box(WHITE, 1, 1, 1, 0, 0.5, 0),
    box(WHITE, 1, 1.6, 0.06, 0, 0.8, 0.47),
    box(WHITE, 1, 1.6, 0.06, 0, 0.8, -0.47),
  ]);
}

function tower() {
  const body = [piece(CreateCylinder('t', { height: 1, diameterTop: 1, diameterBottom: 1.12, tessellation: 12 }, scene), WHITE, T(0, 0.5, 0))];
  // Trim rings stand ~0.03 proud of the tapered body wherever they sit, so they never z-fight with it.
  for (const y of [0.03, 0.5, 0.96]) {
    const bodyDiameter = 1.12 - 0.12 * y;
    body.push(piece(CreateCylinder('r', { height: 0.03, diameter: bodyDiameter + 0.06, tessellation: 12 }, scene), TRIM, T(0, y, 0)));
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    for (const y of [0.25, 0.75]) {
      body.push(piece(CreateBox('w', { size: 1 }, scene), GLASS, S(0.1, 0.12, 0.04).multiply(Matrix.RotationY(-a)).multiply(T(Math.sin(a) * 0.53, y, Math.cos(a) * 0.53))));
    }
  }
  merge('towerBody', body);
  merge(
    'towerRoof',
    [
      piece(CreateCylinder('c', { height: 1, diameterTop: 0, diameterBottom: 1.24, tessellation: 12 }, scene), WHITE, T(0, 0.5, 0)),
      piece(CreateCylinder('p', { height: 0.5, diameter: 0.03, tessellation: 4 }, scene), DARK, T(0, 1.2, 0)),
      box(CLOTH, 0.22, 0.12, 0.01, 0.12, 1.36, 0),
    ],
    true
  );
}

function tree() {
  merge('trunk', [
    piece(CreateCylinder('t', { height: 1, diameterTop: 0.22, diameterBottom: 0.34, tessellation: 7 }, scene), WHITE, T(0, 0.5, 0)),
    piece(CreateCylinder('b', { height: 0.3, diameterTop: 0.0, diameterBottom: 0.14, tessellation: 4 }, scene), WHITE, Matrix.RotationZ(0.9).multiply(T(0.14, 0.75, 0))),
  ]);
  merge(
    'canopy',
    [
      piece(CreateIcoSphere('a', { radius: 0.62, subdivisions: 1, flat: true }, scene), WHITE, T(0, -0.1, 0)),
      piece(CreateIcoSphere('b', { radius: 0.45, subdivisions: 1, flat: true }, scene), [0.9, 0.95, 0.88], T(0.3, 0.25, 0.15)),
      piece(CreateIcoSphere('c', { radius: 0.4, subdivisions: 1, flat: true }, scene), [0.85, 0.9, 0.85], T(-0.25, 0.3, -0.2)),
    ],
    true
  );
}

function yusian() {
  merge('yBody', [
    piece(CreateCapsule('b', { radius: 0.26, height: 0.94, tessellation: 12, capSubdivisions: 4 }, scene), WHITE, T(0, 0.55, 0)),
    piece(CreateCapsule('l', { radius: 0.08, height: 0.5, tessellation: 6, capSubdivisions: 2 }, scene), WHITE, Matrix.RotationZ(0.35).multiply(T(-0.3, 0.6, 0))),
    piece(CreateCapsule('r', { radius: 0.08, height: 0.5, tessellation: 6, capSubdivisions: 2 }, scene), WHITE, Matrix.RotationZ(-0.35).multiply(T(0.3, 0.6, 0))),
    piece(CreateCylinder('belt', { height: 0.06, diameter: 0.58, tessellation: 12 }, scene), DARK, T(0, 0.48, 0)),
  ]);
  merge('yHead', [
    piece(CreateSphere('h', { diameter: 0.48, segments: 10 }, scene), WHITE, T(0, 1.2, 0)),
    piece(CreateSphere('e1', { diameter: 0.07, segments: 4 }, scene), DARK, T(-0.08, 1.24, 0.21)),
    piece(CreateSphere('e2', { diameter: 0.07, segments: 4 }, scene), DARK, T(0.08, 1.24, 0.21)),
    piece(CreateSphere('tuft', { diameter: 0.16, segments: 4 }, scene), WHITE, S(1, 1.6, 1).multiply(T(0, 1.46, -0.02))),
  ]);
}

/** Model files in the order a viewer should fetch them: Yusians first, then the commonest buildings. */
export const MODEL_FILES = {
  yusian: yusian,
  cottage: cottage,
  tree: tree,
  shop: shop,
  tower: tower,
} as const;

export async function buildModels(): Promise<Map<string, Uint8Array>> {
  const engine = new NullEngine();
  const out = new Map<string, Uint8Array>();
  for (const [file, build] of Object.entries(MODEL_FILES)) {
    scene = new Scene(engine);
    build();
    const data = await GLTF2Export.GLBAsync(scene, file);
    const blob = Object.values(data.files)[0] as Blob;
    out.set(`${file}.glb`, new Uint8Array(await blob.arrayBuffer()));
    scene.dispose();
  }
  engine.dispose();
  return out;
}
