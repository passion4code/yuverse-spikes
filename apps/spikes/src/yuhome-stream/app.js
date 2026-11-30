// The streaming spike page: @yuverse/viewer plus controls, HUD and a benchmark.
import './style.css';
import { Viewer, NETWORKS } from '@yuverse/viewer';
import { STAGES, YUSIAN_COUNTS, QUALITY, VIEWS, MAX_YUSIANS, createYusians, stepYusians } from '@yuverse/world';

const el = (id) => document.getElementById(id);
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n.toLocaleString());
const secs = (ms) => (ms === undefined ? '–' : `${(ms / 1000).toFixed(2)} s`);
const BENCH_STAGES = ['hamlet', 'village', 'town', 'city', 'metropolis'];
const LABELS = { manifest: 'world map', firstView: 'nearby streets', details: 'detailed models', complete: 'whole Yuhome' };

export function start({ net, shell }) {
  const state = { stage: 'village', yusians: 200, quality: 'medium', view: 'overview', lod: true, net, benchmarking: false };
  const thisStage = {}; // milestone -> ms since the current stage started loading
  let coldOpenBytes; // world + model bytes when the first Yuhome finished loading
  let world = null;
  let yusians = [];
  const ybuf = new Float32Array(MAX_YUSIANS * 4);

  const viewer = new Viewer({
    canvas: el('scene'),
    assetsBase: import.meta.env.BASE_URL,
    network: net,
    onEvent: (e) => {
      shell.done(e.milestone, e.at);
      thisStage[e.milestone] = e.sinceLoad;
      // Models and the rest of the world arrive in either order; count once both are in.
      if (coldOpenBytes === undefined && shell.firstOf.complete !== undefined && shell.firstOf.details !== undefined) {
        coldOpenBytes = viewer.network.bytes;
      }
    },
  });
  el('engine-label').textContent = viewer.label;
  document.body.classList.add('ready');

  let loadGen = 0;
  /** Resolves when every chunk of the stage is in. */
  async function loadStage(id) {
    const gen = ++loadGen;
    for (const k of Object.keys(thisStage)) delete thisStage[k];
    let load;
    try {
      load = await viewer.loadStage(id);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      throw err;
    }
    if (gen !== loadGen) return;
    world = load;
    yusians = createYusians(world.bounds);
    viewer.setYusianColors(yusians);
    if (state.view === 'overview') viewer.frameCamera(world.bounds);
    el('stage-label').textContent = world.label;
    await load.done;
  }

  // ---------- Controls ----------
  const mark = (containerId, value) => {
    for (const c of el(containerId).children) c.setAttribute('aria-pressed', String(c.dataset.value === String(value)));
  };
  function chips(containerId, key, options, onChange) {
    const box = el(containerId);
    box.replaceChildren();
    for (const [value, label] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.value = String(value);
      b.addEventListener('click', () => {
        if (state.benchmarking) return;
        state[key] = value;
        mark(containerId, value);
        onChange(value);
      });
      box.appendChild(b);
    }
    mark(containerId, state[key]);
  }
  const setView = (view) => {
    state.view = view;
    mark('view-chips', view);
    viewer.setView(view);
    if (view === 'overview' && world) viewer.frameCamera(world.bounds);
  };
  chips('stage-chips', 'stage', STAGES.map((st) => [st.id, st.label]), loadStage);
  chips('yusian-chips', 'yusians', YUSIAN_COUNTS.map((n) => [n, n.toLocaleString()]), () => {});
  chips('quality-chips', 'quality', Object.entries(QUALITY).map(([k, q]) => [k, q.label]), (q) => viewer.setQuality(QUALITY[q]));
  chips('view-chips', 'view', Object.entries(VIEWS), setView);
  chips('lod-chips', 'lod', [[true, 'Near the camera'], [false, 'Off']], (on) => viewer.setLod(on));
  chips('net-chips', 'net', Object.entries(NETWORKS).map(([id, n]) => [id, n.label.replace(/ \(.*\)/, '')]), (id) => {
    const url = new URL(location.href);
    if (id === 'real') url.searchParams.delete('net');
    else url.searchParams.set('net', id);
    location.href = url.toString(); // a cold start is the point
  });

  el('panel-toggle').addEventListener('click', () => {
    const body = el('panel-body');
    body.hidden = !body.hidden;
    el('panel-toggle').setAttribute('aria-expanded', String(!body.hidden));
  });
  if (window.innerWidth < 560) el('panel-toggle').click(); // start collapsed on phones
  window.addEventListener('resize', () => viewer.setQuality(QUALITY[state.quality]));

  const platform = navigator.userAgent.match(/(iPhone|iPad|Android|Macintosh|Windows|Linux|CrOS)/)?.[0] ?? 'unknown';
  const device = `${viewer.gpu} · ${screen.width}×${screen.height} @${window.devicePixelRatio}x · ${platform}`;
  el('device').textContent = device;

  // ---------- HUD ----------
  let frameTimes = [];
  let windowStart = performance.now();
  function updateHud(now, s) {
    if (now - windowStart < 500) return;
    const fps = frameTimes.length / ((now - windowStart) / 1000);
    const avg = frameTimes.reduce((a, b) => a + b, 0) / Math.max(1, frameTimes.length);
    const f = el('fps');
    f.textContent = Math.round(fps);
    f.className = fps >= 50 ? '' : fps >= 28 ? 'warn' : 'bad';
    el('ms').textContent = avg.toFixed(1) + ' ms';
    el('draws').textContent = s.draws;
    el('tris').textContent = fmt(s.tris);
    if (world) el('objects').textContent = fmt(world.stats.buildings + world.stats.trees + state.yusians);
    frameTimes = [];
    windowStart = now;
  }

  // ---------- Benchmark: each size once fully loaded, 1 s warm-up, 5 s measured ----------
  const bench = { active: false, loading: false, idx: 0, phaseStart: 0, warm: true, samples: [], results: [] };
  const controlButtons = () => document.querySelectorAll('.chips button, #bench-btn');
  const benchLoad = (id) => {
    bench.loading = true;
    state.stage = id;
    mark('stage-chips', id);
    loadStage(id).then(() => Object.assign(bench, { loading: false, warm: true, phaseStart: performance.now() }));
  };
  el('bench-btn').addEventListener('click', () => {
    if (state.benchmarking) return;
    state.benchmarking = true;
    setView('overview');
    controlButtons().forEach((b) => (b.disabled = true));
    Object.assign(bench, { active: true, idx: 0, samples: [], results: [] });
    el('bench-results').hidden = true;
    benchLoad(BENCH_STAGES[0]);
  });

  function benchStep(now, dt, s) {
    const label = STAGES.find((st) => st.id === BENCH_STAGES[bench.idx]).label;
    const step = `(${bench.idx + 1} of ${BENCH_STAGES.length})`;
    if (bench.loading) {
      el('bench-status').textContent = `Loading ${label}… ${step}`;
      return;
    }
    el('bench-status').textContent = `Measuring ${label}… ${step}`;
    const elapsed = now - bench.phaseStart;
    if (bench.warm) {
      if (elapsed > 1000) Object.assign(bench, { warm: false, phaseStart: now, samples: [] });
      return;
    }
    bench.samples.push(dt);
    if (elapsed < 5000) return;
    const sorted = [...bench.samples].sort((a, b) => b - a);
    const worst = sorted[Math.max(0, Math.floor(sorted.length * 0.01) - 1)] || sorted[0];
    bench.results.push({
      stage: label,
      fps: bench.samples.length / (elapsed / 1000),
      low: 1000 / worst,
      buildings: world.stats.buildings,
      draws: s.draws,
      tris: s.tris,
      firstView: thisStage.firstView,
    });
    bench.idx++;
    if (bench.idx >= BENCH_STAGES.length) finishBench();
    else benchLoad(BENCH_STAGES[bench.idx]);
  }

  function finishBench() {
    bench.active = false;
    state.benchmarking = false;
    controlButtons().forEach((b) => (b.disabled = false));
    const cls = (f) => (f >= 50 ? 'good' : f >= 28 ? 'warn' : 'bad');
    el('bench-rows').replaceChildren(
      ...bench.results.map((r) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td>${r.stage}</td><td class="${cls(r.fps)}">${r.fps.toFixed(0)}</td><td class="${cls(r.low)}">${r.low.toFixed(0)}</td>`;
        return tr;
      })
    );
    const f = shell.firstOf;
    const [w, h] = viewer.canvasSize();
    el('copy-text').value = [
      `Yuhome streaming benchmark · ${viewer.label} · quality ${QUALITY[state.quality].label} · ${state.yusians} Yusians · detail ${state.lod ? 'on' : 'off'}`,
      `Device: ${device}`,
      `Canvas: ${w}×${h}`,
      `Network: ${NETWORKS[net].label}`,
      `Cold open: page ${secs(f.page)}, engine ${secs(f.engine)}, ${LABELS.manifest} ${secs(f.manifest)}, ${LABELS.firstView} ${secs(f.firstView)}, ${LABELS.details} ${secs(f.details)}, ${LABELS.complete} ${secs(f.complete)}`,
      `Cold-open download (world + models, first Yuhome): ${Math.round((coldOpenBytes ?? 0) / 1024)} KB`,
      ...bench.results.map(
        (r) =>
          `${r.stage}: ${r.fps.toFixed(1)} fps avg, ${r.low.toFixed(1)} fps 1% low, nearby streets in ${secs(r.firstView)}, ${r.buildings} buildings, ${r.draws} draws, ${fmt(r.tris)} tris`
      ),
    ].join('\n');
    el('bench-results').hidden = false;
    el('bench-status').textContent = 'Done. Copy the results and paste them into the Yuverse thread.';
  }

  el('copy-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(el('copy-text').value);
      el('copy-btn').textContent = 'Copied';
    } catch {
      const ta = el('copy-text');
      ta.hidden = false;
      ta.select();
      el('copy-btn').textContent = 'Select the text and copy it';
    }
  });

  // ---------- Loop ----------
  let last = performance.now();
  function frame(now) {
    const dtMs = now - last;
    last = now;
    if (world) {
      const dt = Math.min(0.1, dtMs / 1000);
      const follow = stepYusians(yusians, state.yusians, dt, now / 1000, world.bounds, ybuf);
      viewer.setYusians(ybuf, state.yusians);
      if (state.view === 'street' && follow) viewer.followCamera(follow, dt);
    }
    viewer.render();
    const s = viewer.stats();
    frameTimes.push(dtMs);
    if (bench.active) benchStep(now, dtMs, s);
    updateHud(now, s);
    requestAnimationFrame(frame);
  }

  viewer.setQuality(QUALITY[state.quality]);
  loadStage(state.stage);
  requestAnimationFrame(frame);
}
