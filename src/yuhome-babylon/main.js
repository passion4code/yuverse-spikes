// Babylon.js adapter for the shared Yuhome spike: the same scene as the Three.js version.
// Thin instances play the role of InstancedMesh. Imports are per-module so the bundle is
// tree-shaken the way Babylon recommends for production.
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder';
import { CreatePolyhedron } from '@babylonjs/core/Meshes/Builders/polyhedronBuilder';
import { CreateCapsule } from '@babylonjs/core/Meshes/Builders/capsuleBuilder';
import { CreateSphere } from '@babylonjs/core/Meshes/Builders/sphereBuilder';
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { PARTS, STATIC_PARTS, STRIDE, SKY, GROUND, OUTLINE, hexToRgb } from '../shared/world.js';
import { startSpike } from '../shared/ui.js';

const VERSION = '9.36.0'; // keep in step with package.json

// ---------- Toon and outline shader plugins for StandardMaterial ----------
class ToonPlugin extends MaterialPluginBase {
  constructor(material) {
    super(material, 'Toon', 200, { TOON: false });
    this._enable(true);
  }
  getClassName() { return 'ToonPlugin'; }
  prepareDefines(defines) { defines.TOON = true; }
  getCustomCode(shaderType, language) {
    if (shaderType !== 'fragment' || language === 1) return null; // GLSL only
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        vec3 toonRamp(vec3 d) {
          float l = max(max(d.r, d.g), d.b);
          float q = l < 0.55 ? 0.5 : (l < 0.85 ? 0.75 : 1.0);
          return d * (q / max(l, 0.001));
        }`,
      // Quantise the summed light just before it's applied: the same three bands as Three's gradientMap.
      '!vec3 finalDiffuse=': 'diffuseBase=toonRamp(diffuseBase);vec3 finalDiffuse=',
    };
  }
}
class OutlinePlugin extends MaterialPluginBase {
  constructor(material) {
    super(material, 'Outline', 200, { OUTLINEHULL: false });
    this._enable(true);
  }
  getClassName() { return 'OutlinePlugin'; }
  prepareDefines(defines) { defines.OUTLINEHULL = true; }
  getCustomCode(shaderType, language) {
    if (shaderType !== 'vertex' || language === 1) return null;
    return { CUSTOM_VERTEX_UPDATE_POSITION: 'positionUpdated += normalize(normalUpdated) * 0.035;' };
  }
}

// ---------- Engine, scene, camera, lights ----------
const canvas = document.getElementById('scene');
const engine = new Engine(canvas, true, { powerPreference: 'high-performance', adaptToDeviceRatio: false, stencil: false });
const scene = new Scene(engine);
scene.skipPointerMovePicking = true;
const c3 = (hex) => new Color3(...hexToRgb(hex));
const skyC = c3(SKY);
scene.clearColor = new Color4(skyC.r, skyC.g, skyC.b, 1);
scene.fogMode = Scene.FOGMODE_LINEAR;
scene.fogColor = skyC;
scene.ambientColor = new Color3(0, 0, 0);

const camera = new ArcRotateCamera('cam', 0, 1, 50, Vector3.Zero(), scene);
camera.fov = (45 * Math.PI) / 180;
camera.minZ = 0.3;
camera.upperBetaLimit = Math.PI * 0.46;
camera.lowerRadiusLimit = 4;
camera.wheelDeltaPercentage = 0.01;
camera.pinchDeltaPercentage = 0.004;
camera.panningSensibility = 60;
camera.attachControl(canvas, true);
let interacting = false;
canvas.addEventListener('pointerdown', () => (interacting = true));
window.addEventListener('pointerup', () => (interacting = false));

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
let shadowGen = null;

// ---------- Materials ----------
const toon = new StandardMaterial('toon', scene);
toon.diffuseColor = Color3.White();
toon.specularColor = Color3.Black();
new ToonPlugin(toon);
const outlineMat = new StandardMaterial('outline', scene);
// Lighting stays on so the shader keeps normals for the hull push; black diffuse leaves only the emissive colour.
outlineMat.emissiveColor = c3(OUTLINE);
outlineMat.diffuseColor = Color3.Black();
outlineMat.specularColor = Color3.Black();
outlineMat.cullBackFaces = false; // cull front faces: the inverted hull
new OutlinePlugin(outlineMat);

// ---------- Geometry: same shapes as the Three.js version, pivot at the base ----------
const shift = (mesh, y) => {
  mesh.bakeTransformIntoVertices(Matrix.Translation(0, y, 0));
  return mesh;
};
const spin = (mesh, a) => {
  mesh.bakeTransformIntoVertices(Matrix.RotationY(a));
  return mesh;
};
const flat = (mesh) => {
  mesh.convertToFlatShadedMesh();
  return mesh;
};
const GEO = {
  cottageBody: (n) => shift(CreateBox(n, { size: 1 }, scene), 0.5),
  cottageRoof: (n) => flat(shift(spin(CreateCylinder(n, { height: 1, diameterTop: 0, diameterBottom: 1.56, tessellation: 4 }, scene), Math.PI / 4), 0.5)),
  shopBody: (n) => shift(CreateBox(n, { size: 1 }, scene), 0.5),
  shopRoof: (n) => shift(CreateBox(n, { size: 1 }, scene), 0.5),
  towerBody: (n) => shift(CreateCylinder(n, { height: 1, diameterTop: 1, diameterBottom: 1.12, tessellation: 8 }, scene), 0.5),
  towerRoof: (n) => flat(shift(CreateCylinder(n, { height: 1, diameterTop: 0, diameterBottom: 1.24, tessellation: 8 }, scene), 0.5)),
  trunk: (n) => shift(CreateCylinder(n, { height: 1, diameterTop: 0.24, diameterBottom: 0.32, tessellation: 5 }, scene), 0.5),
  canopy: (n) => flat(CreateIcoSphere(n, { radius: 0.8, subdivisions: 1, flat: true }, scene)),
  road: (n) => shift(CreateBox(n, { size: 1 }, scene), 0.5),
  hill: (n) => flat(CreatePolyhedron(n, { type: 2, size: 0.62 }, scene)),
  yBody: (n) => shift(CreateCapsule(n, { radius: 0.26, height: 0.94, tessellation: 8, capSubdivisions: 3 }, scene), 0.55),
  yHead: (n) => shift(CreateSphere(n, { diameter: 0.48, segments: 4 }, scene), 1.2),
};

const parts = {};
const outlines = [];
const triCount = (mesh) => mesh.getTotalIndices() / 3;
for (const [name, cfg] of Object.entries(PARTS)) {
  const mesh = GEO[name](name);
  mesh.material = toon;
  mesh.receiveShadows = true;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.isPickable = false;
  const matrices = new Float32Array(cfg.cap * 16);
  const colors = new Float32Array(cfg.cap * 4).fill(1);
  mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
  mesh.thinInstanceSetBuffer('color', colors, 4, false);
  mesh.thinInstanceCount = 0;
  const part = { mesh, matrices, colors, cfg, tris: triCount(mesh), outline: null };
  if (cfg.outline) {
    const o = GEO[name](name + '-outline');
    o.material = outlineMat;
    o.alwaysSelectAsActiveMesh = true;
    o.isPickable = false;
    o.thinInstanceSetBuffer('matrix', matrices, 16, false);
    o.thinInstanceCount = 0;
    part.outline = o;
    outlines.push(o);
  }
  parts[name] = part;
}

const ground = CreateDisc('ground', { radius: 1, tessellation: 64 }, scene);
ground.rotation.x = Math.PI / 2;
const groundMat = new StandardMaterial('groundMat', scene);
groundMat.diffuseColor = c3(GROUND);
groundMat.specularColor = Color3.Black();
new ToonPlugin(groundMat);
ground.material = groundMat;
ground.receiveShadows = true;
ground.isPickable = false;

const instr = new SceneInstrumentation(scene);
instr.captureFrameTime = false;

// ---------- Helpers ----------
const m = new Matrix();
const q = new Quaternion();
const pos = new Vector3();
const scl = new Vector3();
const Y = Vector3.Up();
function writeMatrix(buf, k, x, y, z, sx, sy, sz, rot) {
  Quaternion.RotationAxisToRef(Y, rot, q);
  pos.set(x, y, z);
  scl.set(sx, sy, sz);
  Matrix.ComposeToRef(scl, q, pos, m);
  m.copyToArray(buf, k * 16);
}
function flush(part, count) {
  part.mesh.thinInstanceCount = count;
  part.mesh.thinInstanceBufferUpdated('matrix');
  if (part.outline) {
    part.outline.thinInstanceCount = count;
    part.outline.thinInstanceBufferUpdated('matrix');
  }
}

let bounds = null;
let quality = null;
let view = 'overview';
let lastT = performance.now();

function placeSun() {
  if (!bounds) return;
  const cx = bounds.center;
  const r = bounds.radius;
  sun.position.set(cx + r * 0.6 + 20, r * 1.1 + 40, cx + r * 0.35 + 10);
  sun.direction = new Vector3(cx, 0, cx).subtract(sun.position).normalize();
  sun.orthoLeft = sun.orthoBottom = -(r + 12);
  sun.orthoRight = sun.orthoTop = r + 12;
  sun.shadowMinZ = 1;
  sun.shadowMaxZ = r * 4 + 120;
}

const adapter = {
  label: `Babylon.js ${VERSION}`,

  setWorld(world) {
    bounds = world.bounds;
    for (const name of STATIC_PARTS) {
      const { data, count } = world.parts[name];
      const part = parts[name];
      for (let k = 0; k < count; k++) {
        const o = k * STRIDE;
        writeMatrix(part.matrices, k, data[o], data[o + 1], data[o + 2], data[o + 3], data[o + 4], data[o + 5], data[o + 6]);
        part.colors[k * 4] = data[o + 7];
        part.colors[k * 4 + 1] = data[o + 8];
        part.colors[k * 4 + 2] = data[o + 9];
      }
      flush(part, count);
      part.mesh.thinInstanceBufferUpdated('color');
    }
    const cx = bounds.center;
    const r = bounds.radius;
    ground.scaling.setAll(r * 6 + 400);
    ground.position.set(cx, 0, cx);
    scene.fogStart = r * 1.2;
    scene.fogEnd = r * 5 + 120;
    placeSun();
  },

  setYusianColors(list) {
    const b = parts.yBody.colors;
    const h = parts.yHead.colors;
    for (let k = 0; k < list.length; k++) {
      b.set(list[k].body, k * 4);
      h.set(list[k].skin, k * 4);
    }
    parts.yBody.mesh.thinInstanceBufferUpdated('color');
    parts.yHead.mesh.thinInstanceBufferUpdated('color');
  },

  setYusians(buf, n) {
    const yb = parts.yBody;
    for (let k = 0; k < n; k++) {
      const o = k * 4;
      writeMatrix(yb.matrices, k, buf[o], buf[o + 1], buf[o + 2], 1.25, 1.25, 1.25, buf[o + 3]);
    }
    parts.yHead.matrices.set(yb.matrices.subarray(0, n * 16));
    flush(yb, n);
    flush(parts.yHead, n);
  },

  setQuality(qy) {
    quality = qy;
    engine.setHardwareScalingLevel(1 / Math.min(window.devicePixelRatio || 1, qy.pixelRatio));
    engine.resize();
    const size = qy.shadows ? qy.shadowMap : 0;
    if (shadowGen && shadowGen.getShadowMap().getSize().width === size) {
      for (const o of outlines) o.setEnabled(qy.outlines);
      return;
    }
    if (shadowGen) {
      shadowGen.dispose();
      shadowGen = null;
    }
    if (qy.shadows) {
      shadowGen = new ShadowGenerator(qy.shadowMap, sun);
      shadowGen.usePercentageCloserFiltering = true;
      shadowGen.bias = 0.0015;
      shadowGen.normalBias = 0.02;
      for (const p of Object.values(parts)) if (p.cfg.shadow) shadowGen.addShadowCaster(p.mesh, false);
      placeSun();
    }
    for (const o of outlines) o.setEnabled(qy.outlines);
  },

  frameCamera(b) {
    const cx = b.center;
    const d = b.radius * 1.9 + 14;
    camera.setTarget(new Vector3(cx, 0, cx));
    camera.setPosition(new Vector3(cx + d * 0.7, d * 0.62, cx + d * 0.7));
    camera.upperRadiusLimit = d * 3;
    camera.maxZ = d * 8 + 800;
  },

  setView(next) {
    view = next;
    if (next === 'overview') camera.attachControl(canvas, true);
    else camera.detachControl();
  },

  followCamera(f, dt) {
    const goal = new Vector3(f.x - f.dx * 8, 4.5, f.z - f.dz * 8);
    const t = 1 - Math.pow(0.02, dt);
    camera.setPosition(Vector3.Lerp(camera.position, goal, t));
    camera.setTarget(new Vector3(f.x + f.dx * 4, 1, f.z + f.dz * 4));
  },

  render() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - lastT) / 1000);
    lastT = now;
    if (view === 'overview' && !interacting) camera.alpha += 0.0628 * dt; // same spin as Three's autoRotateSpeed 0.6
    engine.beginFrame();
    scene.render();
    engine.endFrame();
  },

  stats() {
    // Same accounting as three.js renderer.info: every instance drawn, shadow pass included.
    let tris = 0;
    const shadows = quality?.shadows;
    for (const p of Object.values(parts)) {
      const drawn = p.mesh.thinInstanceCount * p.tris;
      tris += drawn * (shadows && p.cfg.shadow ? 2 : 1);
      if (p.outline && quality?.outlines) tris += drawn;
    }
    tris += triCount(ground);
    return { draws: instr.drawCallsCounter.current, tris };
  },

  gpu: engine.getGlInfo().renderer,

  canvasSize: () => [canvas.width, canvas.height],
};

startSpike(adapter);
