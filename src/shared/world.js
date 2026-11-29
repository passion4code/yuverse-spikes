// Engine-agnostic Yuhome: layout, palettes and Yusian movement.
// Both engine spikes draw exactly what this file produces, so their benchmarks compare like for like.

export const STAGES = [
  { id: 'cottage', label: 'Cottage', plots: 1 },
  { id: 'hamlet', label: 'Hamlet', plots: 40 },
  { id: 'village', label: 'Village', plots: 300 },
  { id: 'town', label: 'Town', plots: 2500 },
  { id: 'city', label: 'City', plots: 10000 },
  { id: 'metropolis', label: 'Metropolis', plots: 20000 },
];
export const YUSIAN_COUNTS = [10, 50, 200, 500, 1000, 2000];
export const QUALITY = {
  low: { label: 'Low', pixelRatio: 1, shadows: false, outlines: false, shadowMap: 0 },
  medium: { label: 'Medium', pixelRatio: 1.5, shadows: true, outlines: false, shadowMap: 1024 },
  high: { label: 'High', pixelRatio: 2, shadows: true, outlines: true, shadowMap: 2048 },
};
export const VIEWS = { overview: 'Orbit', street: 'Follow a Yusian' };

export const PLOT = 3; // plot width
export const ROAD = 2; // road width
export const BLOCK = 4; // plots per block side
export const SPAN = BLOCK * PLOT + ROAD; // 14: distance between road centre lines
const GRID_HALF = 72; // plots from centre to edge, (2*72)^2 = 20,736 plots
export const MAX_PLOTS = (GRID_HALF * 2) ** 2;
export const MAX_TREES = 40000;
export const MAX_YUSIANS = 2000;
export const STRIDE = 10; // x, y, z, sx, sy, sz, rotY, r, g, b

export const SKY = '#bcdde6';
export const GROUND = '#93c46f';
export const OUTLINE = '#2b2440';

// Every instanced part, its capacity, and whether it casts shadows / gets an outline.
export const PARTS = {
  cottageBody: { cap: MAX_PLOTS, shadow: true, outline: true },
  cottageRoof: { cap: MAX_PLOTS, shadow: true, outline: true },
  shopBody: { cap: MAX_PLOTS, shadow: true, outline: true },
  shopRoof: { cap: MAX_PLOTS, shadow: true, outline: true },
  towerBody: { cap: MAX_PLOTS, shadow: true, outline: true },
  towerRoof: { cap: MAX_PLOTS, shadow: true, outline: true },
  trunk: { cap: MAX_TREES, shadow: true, outline: false },
  canopy: { cap: MAX_TREES, shadow: true, outline: true },
  road: { cap: 200, shadow: false, outline: false },
  hill: { cap: 400, shadow: false, outline: false },
  yBody: { cap: MAX_YUSIANS, shadow: true, outline: true },
  yHead: { cap: MAX_YUSIANS, shadow: true, outline: true },
};
export const STATIC_PARTS = Object.keys(PARTS).filter((p) => p !== 'yBody' && p !== 'yHead');

// ---------- Helpers ----------
export const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const pick = (arr, t) => arr[Math.floor(t * arr.length) % arr.length];
const plotCoord = (i) => {
  const b = Math.floor(i / BLOCK);
  const w = i - b * BLOCK;
  return b * SPAN + ROAD / 2 + PLOT / 2 + w * PLOT;
};
export const hexToRgb = (hex) => {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};
const P = (list) => list.map(hexToRgb);

// sRGB colours. Each engine converts as it needs.
const PAL = {
  wall: P(['#f7ecd9', '#f3e2c4', '#ead7c0', '#fbf3e6', '#e9dccb']),
  roof: P(['#d9694f', '#4f7fb8', '#3f9c94', '#7b8f3a', '#b2507a', '#e39a3b']),
  shop: P(['#f2b8a0', '#a9d3c9', '#f5d58a', '#c3b5e3', '#f0c4d8']),
  shopRoof: P(['#5b4a6b', '#3d5a6c', '#6b4a3d']),
  tower: P(['#cfc6e0', '#d8d0c4', '#bcc9d9']),
  towerRoof: P(['#3b5fa8', '#e0a93a', '#3f8f7a', '#8c4fb0']),
  leaf: P(['#4f9a4a', '#5fae52', '#3f8a52', '#79b84a', '#e38f4a']),
  trunk: hexToRgb('#7a5639'),
  road: hexToRgb('#e6d2a6'),
  hill: P(['#6fa85a', '#7fb565', '#5e9a58']),
  yusian: P(['#ff6b8b', '#ffb84a', '#5ad0ff', '#9b7bff', '#47e0a1', '#ff8f4a', '#f2f05a']),
  skin: P(['#ffe0c7', '#f1c39a', '#c98e62', '#8d5a3b', '#d9f0ff', '#e6d6ff']),
};

// ---------- Plots, sorted so the Yuhome grows outward from the first cottage ----------
const plots = [];
for (let i = -GRID_HALF; i < GRID_HALF; i++) {
  for (let j = -GRID_HALF; j < GRID_HALF; j++) {
    const x = plotCoord(i);
    const z = plotCoord(j);
    const d = Math.hypot(x, z) * (0.85 + hash(i, j) * 0.3); // a little organic unevenness
    plots.push({ i, j, x, z, d });
  }
}
plots.sort((a, b) => a.d - b.d);

// Reused buffers: one Float32Array per static part.
const buffers = Object.fromEntries(STATIC_PARTS.map((p) => [p, new Float32Array(PARTS[p].cap * STRIDE)]));

/**
 * Lay out the Yuhome for a stage.
 * @returns {{parts: Record<string, {data: Float32Array, count: number}>, bounds, stats}}
 */
export function buildWorld(stageId) {
  const stage = STAGES.find((st) => st.id === stageId);
  const n = stage.plots;
  const counts = Object.fromEntries(STATIC_PARTS.map((p) => [p, 0]));
  const put = (name, x, y, z, sx, sy, sz, rot, c) => {
    const o = counts[name]++ * STRIDE;
    const b = buffers[name];
    b[o] = x; b[o + 1] = y; b[o + 2] = z;
    b[o + 3] = sx; b[o + 4] = sy; b[o + 5] = sz;
    b[o + 6] = rot;
    b[o + 7] = c[0]; b[o + 8] = c[1]; b[o + 9] = c[2];
  };
  const addTree = (x, z, t) => {
    const h = 0.9 + t * 0.9;
    const sc = 0.8 + t * 0.7;
    put('trunk', x, 0, z, 1, h, 1, 0, PAL.trunk);
    put('canopy', x, h + 0.5 * sc, z, sc, sc * 1.15, sc, t * 6, pick(PAL.leaf, t));
  };

  let buildings = 0;
  let minC = Infinity;
  let maxC = -Infinity;
  for (let k = 0; k < n; k++) {
    const p = plots[k];
    const h1 = hash(p.i, p.j);
    const h2 = hash(p.j + 7, p.i - 3);
    const h3 = hash(p.i * 3 + 1, p.j * 5 + 2);
    const r = k / n;
    minC = Math.min(minC, p.x, p.z);
    maxC = Math.max(maxC, p.x, p.z);
    const rot = Math.floor(h2 * 4) * (Math.PI / 2);

    if (k > 0 && h1 < 0.1) {
      const t = 1 + Math.floor(h2 * 3); // park plot: a few trees
      for (let u = 0; u < t; u++) addTree(p.x + (hash(k, u) - 0.5) * 2, p.z + (hash(u, k) - 0.5) * 2, hash(k + u, 9));
      continue;
    }
    buildings++;
    if (n >= 2500 && r < 0.06) {
      const h = 4 + (1 - r / 0.06) * Math.min(14, 4 + n / 1500) + h3 * 3;
      put('towerBody', p.x, 0, p.z, 2, h, 2, rot, pick(PAL.tower, h1));
      put('towerRoof', p.x, h, p.z, 2.2, 2 + h3 * 1.5, 2.2, rot, pick(PAL.towerRoof, h3));
    } else if (n >= 300 && r < 0.3) {
      const h = 1.6 + h3 * 1.4;
      put('shopBody', p.x, 0, p.z, 2.3, h, 2.3, rot, pick(PAL.shop, h1));
      put('shopRoof', p.x, h, p.z, 2.6, 0.28, 2.6, rot, pick(PAL.shopRoof, h3));
    } else {
      const h = 1.0 + h3 * 0.5;
      const w = 1.5 + h1 * 0.4;
      put('cottageBody', p.x, 0, p.z, w, h, w * 0.9, rot, pick(PAL.wall, h1));
      put('cottageRoof', p.x, h, p.z, w * 1.05, 0.9 + h2 * 0.5, w * 0.95, rot, pick(PAL.roof, h2));
      if (h3 > 0.55) addTree(p.x + 1.2, p.z - 1.2, h3);
    }
  }

  // Roads: one stretched box per road line, covering the occupied blocks.
  const lo = Math.floor(minC / SPAN) * SPAN;
  const hi = Math.ceil(maxC / SPAN) * SPAN;
  for (let c = lo; c <= hi; c += SPAN) {
    put('road', c, 0, (lo + hi) / 2, ROAD, 0.04, hi - lo + ROAD, 0, PAL.road);
    put('road', (lo + hi) / 2, 0, c, hi - lo + ROAD, 0.04, ROAD, 0, PAL.road);
  }
  const bounds = { lo, hi, center: (lo + hi) / 2, radius: Math.max(hi - lo, SPAN) * 0.72 };

  // Forest ring and hills beyond the edge: the world past the Yuhome.
  const cx = bounds.center;
  const inner = bounds.radius + 6;
  const forest = Math.min(12000, 120 + Math.floor(inner * 22));
  for (let k = 0; k < forest; k++) {
    const a = hash(k, 1.3) * Math.PI * 2;
    const rr = inner + Math.pow(hash(2.7, k), 0.7) * (30 + inner * 0.5);
    addTree(cx + Math.cos(a) * rr, cx + Math.sin(a) * rr, hash(k, 4.4));
  }
  const hills = 120;
  for (let k = 0; k < hills; k++) {
    const a = (k / hills) * Math.PI * 2 + hash(k, 8) * 0.05;
    const rr = inner + 40 + inner * 0.6 + hash(k, 3) * 40;
    const sz = 14 + hash(3, k) * 26 + inner * 0.12;
    put('hill', cx + Math.cos(a) * rr, -sz * 0.35, cx + Math.sin(a) * rr, sz * 1.4, sz, sz * 1.2, hash(k, 5) * 6, pick(PAL.hill, hash(k, 6)));
  }

  const parts = Object.fromEntries(STATIC_PARTS.map((p) => [p, { data: buffers[p], count: counts[p] }]));
  return { parts, bounds, stats: { buildings, trees: counts.trunk }, label: stage.label };
}

// ---------- Yusians: walk the roads, turn at crossings ----------
/** Creates every Yusian slot for these bounds, with body and skin colours. */
export function createYusians(bounds) {
  const lines = Math.round((bounds.hi - bounds.lo) / SPAN) + 1;
  const list = [];
  for (let k = 0; k < MAX_YUSIANS; k++) {
    list.push({
      axis: hash(k, 0.5) < 0.5 ? 0 : 1,
      line: bounds.lo + Math.floor(hash(k, 1.5) * lines) * SPAN,
      t: bounds.lo + hash(k, 2.5) * (bounds.hi - bounds.lo),
      dir: hash(k, 3.5) < 0.5 ? -1 : 1,
      speed: 1.1 + hash(k, 4.5) * 0.9,
      lane: (hash(k, 5.5) - 0.5) * 1.2,
      phase: hash(k, 6.5) * 10,
      body: pick(PAL.yusian, hash(k, 7.5)),
      skin: pick(PAL.skin, hash(k, 8.5)),
    });
  }
  return list;
}

/**
 * Moves the first n Yusians and writes x, y, z, rotY per Yusian into out (stride 4).
 * Returns where Yusian 0 is and which way it walks, for the follow camera.
 */
export function stepYusians(list, n, dt, time, bounds, out) {
  const { lo, hi } = bounds;
  let follow = null;
  for (let k = 0; k < n; k++) {
    const y = list[k];
    const before = y.t;
    y.t += y.dir * y.speed * dt;
    if (y.t < lo) { y.t = lo; y.dir = 1; }
    if (y.t > hi) { y.t = hi; y.dir = -1; }
    const cellA = Math.floor((before - lo) / SPAN);
    const cellB = Math.floor((y.t - lo) / SPAN);
    if (cellA !== cellB && Math.random() < 0.4) {
      const cross = lo + Math.max(cellA, cellB) * SPAN;
      const oldLine = y.line;
      y.line = cross;
      y.t = oldLine;
      y.axis = 1 - y.axis;
      y.dir = Math.random() < 0.5 ? -1 : 1;
    }
    const off = y.line + y.lane;
    const x = y.axis === 0 ? y.t : off;
    const z = y.axis === 0 ? off : y.t;
    const bob = Math.abs(Math.sin(time * 9 * y.speed + y.phase)) * 0.12;
    const rot = y.axis === 0 ? (y.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : (y.dir > 0 ? 0 : Math.PI);
    const o = k * 4;
    out[o] = x; out[o + 1] = bob; out[o + 2] = z; out[o + 3] = rot;
    if (k === 0) follow = { x, z, dx: y.axis === 0 ? y.dir : 0, dz: y.axis === 1 ? y.dir : 0 };
  }
  return follow;
}
