// Three.js adapter for the shared Yuhome spike.
// Every repeated thing is an InstancedMesh, so draw calls stay flat as the Yuhome grows.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PARTS, STATIC_PARTS, STRIDE, SKY, GROUND, OUTLINE } from '../shared/world.js';
import { startSpike } from '../shared/ui.js';

const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.info.autoReset = false;

const sky = new THREE.Color(SKY);
const scene = new THREE.Scene();
scene.background = sky;
scene.fog = new THREE.Fog(sky, 100, 400);

const camera = new THREE.PerspectiveCamera(45, 1, 0.3, 5000);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.46;
controls.minDistance = 4;
controls.autoRotate = true;
controls.autoRotateSpeed = 0.6;

scene.add(new THREE.HemisphereLight('#e8f4ff', '#6f8f55', 1.6));
const sun = new THREE.DirectionalLight('#fff1d6', 2.4);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

// Three-step toon ramp.
const ramp = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
ramp.needsUpdate = true;
const toon = new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap: ramp });

// Inverted-hull outline: back faces pushed out along the normal, sharing the instance matrices.
const outlineMat = new THREE.MeshBasicMaterial({ color: OUTLINE, side: THREE.BackSide });
outlineMat.onBeforeCompile = (shader) => {
  shader.vertexShader = shader.vertexShader.replace(
    '#include <begin_vertex>',
    'vec3 transformed = position + normalize(normal) * 0.035;'
  );
};

const box = () => new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const GEO = {
  cottageBody: box(),
  cottageRoof: new THREE.ConeGeometry(0.78, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0),
  shopBody: box(),
  shopRoof: box(),
  towerBody: new THREE.CylinderGeometry(0.5, 0.56, 1, 8).translate(0, 0.5, 0),
  towerRoof: new THREE.ConeGeometry(0.62, 1, 8).translate(0, 0.5, 0),
  trunk: new THREE.CylinderGeometry(0.12, 0.16, 1, 5).translate(0, 0.5, 0),
  canopy: new THREE.IcosahedronGeometry(0.8, 0),
  road: box(),
  hill: new THREE.DodecahedronGeometry(1, 0),
  yBody: new THREE.CapsuleGeometry(0.26, 0.42, 3, 8).translate(0, 0.55, 0),
  yHead: new THREE.SphereGeometry(0.24, 12, 8).translate(0, 1.2, 0),
};

const meshes = {};
const outlines = [];
for (const [name, cfg] of Object.entries(PARTS)) {
  const m = new THREE.InstancedMesh(GEO[name], toon, cfg.cap);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.setColorAt(0, new THREE.Color());
  m.count = 0;
  m.castShadow = cfg.shadow;
  m.receiveShadow = true;
  m.frustumCulled = false;
  scene.add(m);
  meshes[name] = m;
  if (cfg.outline) {
    const o = new THREE.InstancedMesh(GEO[name], outlineMat, cfg.cap);
    o.instanceMatrix = m.instanceMatrix;
    o.count = 0;
    o.frustumCulled = false;
    o.userData.source = m;
    scene.add(o);
    outlines.push(o);
  }
}

const ground = new THREE.Mesh(
  new THREE.CircleGeometry(1, 64).rotateX(-Math.PI / 2),
  new THREE.MeshToonMaterial({ color: GROUND, gradientMap: ramp })
);
ground.receiveShadow = true;
scene.add(ground);

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const s = new THREE.Vector3();
const yAxis = new THREE.Vector3(0, 1, 0);
const col = new THREE.Color();

let bounds = null;
const camGoal = new THREE.Vector3();
const lookGoal = new THREE.Vector3();
let view = 'overview';

const adapter = {
  label: `Three.js r${THREE.REVISION}`,

  setWorld(world) {
    bounds = world.bounds;
    for (const name of STATIC_PARTS) {
      const { data, count } = world.parts[name];
      const mesh = meshes[name];
      for (let k = 0; k < count; k++) {
        const o = k * STRIDE;
        q.setFromAxisAngle(yAxis, data[o + 6]);
        m4.compose(v.set(data[o], data[o + 1], data[o + 2]), q, s.set(data[o + 3], data[o + 4], data[o + 5]));
        mesh.setMatrixAt(k, m4);
        mesh.setColorAt(k, col.setRGB(data[o + 7], data[o + 8], data[o + 9], THREE.SRGBColorSpace));
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
    }
    const cx = bounds.center;
    const r = bounds.radius;
    ground.scale.setScalar(r * 6 + 400);
    ground.position.set(cx, 0, cx);
    scene.fog.near = r * 1.2;
    scene.fog.far = r * 5 + 120;
    sun.position.set(cx + r * 0.6 + 20, r * 1.1 + 40, cx + r * 0.35 + 10);
    sun.target.position.set(cx, 0, cx);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -(r + 12);
    sc.right = sc.top = r + 12;
    sc.near = 1;
    sc.far = r * 4 + 120;
    sc.updateProjectionMatrix();
  },

  setYusianColors(list) {
    for (let k = 0; k < list.length; k++) {
      const [br, bg, bb] = list[k].body;
      const [sr, sg, sb] = list[k].skin;
      meshes.yBody.setColorAt(k, col.setRGB(br, bg, bb, THREE.SRGBColorSpace));
      meshes.yHead.setColorAt(k, col.setRGB(sr, sg, sb, THREE.SRGBColorSpace));
    }
    meshes.yBody.instanceColor.needsUpdate = meshes.yHead.instanceColor.needsUpdate = true;
  },

  setYusians(buf, n) {
    const yb = meshes.yBody;
    const yh = meshes.yHead;
    for (let k = 0; k < n; k++) {
      const o = k * 4;
      q.setFromAxisAngle(yAxis, buf[o + 3]);
      m4.compose(v.set(buf[o], buf[o + 1], buf[o + 2]), q, s.set(1.25, 1.25, 1.25));
      yb.setMatrixAt(k, m4);
      yh.setMatrixAt(k, m4);
    }
    yb.count = yh.count = n;
    yb.instanceMatrix.needsUpdate = yh.instanceMatrix.needsUpdate = true;
  },

  setQuality(qy) {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, qy.pixelRatio));
    renderer.shadowMap.enabled = qy.shadows;
    sun.castShadow = qy.shadows;
    if (qy.shadows && sun.shadow.mapSize.x !== qy.shadowMap) {
      sun.shadow.mapSize.set(qy.shadowMap, qy.shadowMap);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    for (const o of outlines) o.visible = qy.outlines;
    toon.needsUpdate = true;
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
  },

  frameCamera(b) {
    const cx = b.center;
    const d = b.radius * 1.9 + 14;
    controls.target.set(cx, 0, cx);
    camera.position.set(cx + d * 0.7, d * 0.62, cx + d * 0.7);
    controls.maxDistance = d * 3;
    camera.far = d * 8 + 800;
    camera.updateProjectionMatrix();
    controls.update();
  },

  setView(next) {
    view = next;
    controls.enabled = next === 'overview';
  },

  followCamera(f, dt) {
    camGoal.set(f.x - f.dx * 8, 4.5, f.z - f.dz * 8);
    camera.position.lerp(camGoal, 1 - Math.pow(0.02, dt));
    camera.lookAt(lookGoal.set(f.x + f.dx * 4, 1, f.z + f.dz * 4));
  },

  render() {
    if (view === 'overview') controls.update();
    for (const o of outlines) o.count = o.userData.source.count;
    renderer.info.reset();
    renderer.render(scene, camera);
  },

  stats: () => ({ draws: renderer.info.render.calls, tris: renderer.info.render.triangles }),

  gpu: (() => {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  })(),

  canvasSize: () => [canvas.width, canvas.height],
};

startSpike(adapter);
