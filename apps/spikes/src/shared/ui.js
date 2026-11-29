// Shared controls, HUD, render loop and benchmark. Each engine spike passes in an adapter:
//
//   label                      e.g. 'Three.js r187'
//   setWorld(world)            draw a world from buildWorld()
//   setYusianColors(list)      body/skin colours for every Yusian slot
//   setYusians(buf, n)         per-frame Yusian positions (x, y, z, rotY stride 4)
//   setQuality(quality)        a QUALITY entry; also resize to the window
//   frameCamera(bounds)        orbit camera framing the whole Yuhome
//   setView(view)              'overview' or 'street'
//   followCamera(follow, dt)   street camera behind Yusian 0
//   render()                   draw one frame
//   stats()                    { draws, tris } for the last frame, shadow pass included
//   gpu                        GPU name string
//   canvasSize()               [width, height] in device pixels
//
// Optional:
//   loadStage(id)              async; streams the world itself and returns { bounds, stats, label, done }
//                              (used instead of buildWorld + setWorld)
//   controls                   extra chip rows: [{ legend, options: [[value, label]], value, onChange }]
//   reportLines()              extra lines for the copied benchmark text
import { STAGES, YUSIAN_COUNTS, QUALITY, VIEWS, MAX_YUSIANS, buildWorld, createYusians, stepYusians } from '@yuverse/world';

const el = (id) => document.getElementById(id);
const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n.toLocaleString());
const BENCH_STAGES = ['hamlet', 'village', 'town', 'city', 'metropolis'];

export function startSpike(adapter) {
  const state = { stage: 'village', yusians: 200, quality: 'medium', view: 'overview', benchmarking: false };
  let world = null;
  let yusians = [];
  const ybuf = new Float32Array(MAX_YUSIANS * 4);

  el('engine-label').textContent = adapter.label;

  let loadGen = 0;
  /** Resolves when the stage is fully loaded (immediately for locally built worlds). */
  async function loadStage(id) {
    const gen = ++loadGen;
    let next;
    let done = Promise.resolve();
    if (adapter.loadStage) {
      try {
        next = await adapter.loadStage(id);
      } catch (err) {
        if (err?.name === 'AbortError') return;
        throw err;
      }
      if (gen !== loadGen) return;
      done = next.done;
    } else {
      next = buildWorld(id);
      adapter.setWorld(next);
    }
    world = next;
    yusians = createYusians(world.bounds);
    adapter.setYusianColors(yusians);
    if (state.view === 'overview') adapter.frameCamera(world.bounds);
    el('stage-label').textContent = world.label;
    await done;
  }

  // ---------- Controls ----------
  function chips(containerId, options, key, onChange) {
    const box = el(containerId);
    box.replaceChildren();
    for (const [value, label] of options) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.dataset.value = String(value);
      b.setAttribute('aria-pressed', String(state[key] === value));
      b.addEventListener('click', () => {
        if (state.benchmarking) return;
        state[key] = value;
        mark(containerId, value);
        onChange(value);
      });
      box.appendChild(b);
    }
  }
  const mark = (containerId, value) => {
    for (const c of el(containerId).children) c.setAttribute('aria-pressed', String(c.dataset.value === String(value)));
  };
  const setView = (view) => {
    state.view = view;
    mark('view-chips', view);
    adapter.setView(view);
    if (view === 'overview' && world) adapter.frameCamera(world.bounds);
  };
  chips('stage-chips', STAGES.map((st) => [st.id, st.label]), 'stage', loadStage);
  chips('yusian-chips', YUSIAN_COUNTS.map((n) => [n, n.toLocaleString()]), 'yusians', () => {});
  chips('quality-chips', Object.entries(QUALITY).map(([k, q]) => [k, q.label]), 'quality', (q) => adapter.setQuality(QUALITY[q]));
  chips('view-chips', Object.entries(VIEWS), 'view', setView);

  for (const [i, c] of (adapter.controls ?? []).entries()) {
    const fs = document.createElement('fieldset');
    const id = `extra-chips-${i}`;
    fs.innerHTML = `<legend></legend><div class="chips" id="${id}"></div>`;
    fs.querySelector('legend').textContent = c.legend;
    document.querySelector('.bench').before(fs);
    state[id] = c.value;
    chips(id, c.options, id, c.onChange);
  }

  el('panel-toggle').addEventListener('click', () => {
    const body = el('panel-body');
    body.hidden = !body.hidden;
    el('panel-toggle').setAttribute('aria-expanded', String(!body.hidden));
  });
  if (window.innerWidth < 560) el('panel-toggle').click(); // start collapsed on phones
  window.addEventListener('resize', () => adapter.setQuality(QUALITY[state.quality]));

  const platform = navigator.userAgent.match(/(iPhone|iPad|Android|Macintosh|Windows|Linux|CrOS)/)?.[0] ?? 'unknown';
  const device = `${adapter.gpu} · ${screen.width}×${screen.height} @${window.devicePixelRatio}x · ${platform}`;
  el('device').textContent = device;

  // ---------- Load cost: time to first frame and compressed bytes downloaded ----------
  const load = { firstFrameMs: 0, kb: 0 };
  function measureLoad() {
    const entries = performance.getEntriesByType('resource').filter((e) => e.name.startsWith(location.origin));
    const nav = performance.getEntriesByType('navigation')[0];
    const bytes = entries.reduce((sum, e) => sum + (e.encodedBodySize || 0), nav?.encodedBodySize || 0);
    load.kb = Math.round(bytes / 1024);
    el('load').textContent = `${(load.firstFrameMs / 1000).toFixed(2)} s to first frame · ${load.kb.toLocaleString()} KB downloaded (compressed, this site only)`;
  }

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

  // ---------- Benchmark ----------
  const bench = { active: false, loading: false, idx: 0, phaseStart: 0, warm: true, samples: [], results: [] };
  // Benchmark a stage only once it has fully loaded, then warm up for a second.
  const benchLoad = (id) => {
    bench.loading = true;
    loadStage(id).then(() => Object.assign(bench, { loading: false, warm: true, phaseStart: performance.now() }));
  };
  const controlButtons = () => document.querySelectorAll('.chips button, #bench-btn');
  el('bench-btn').addEventListener('click', () => {
    if (state.benchmarking) return;
    state.benchmarking = true;
    setView('overview');
    controlButtons().forEach((b) => (b.disabled = true));
    Object.assign(bench, { active: true, idx: 0, warm: true, samples: [], results: [], phaseStart: performance.now() });
    state.stage = BENCH_STAGES[0];
    mark('stage-chips', state.stage);
    benchLoad(state.stage);
    el('bench-results').hidden = true;
  });

  function benchStep(now, dt, s) {
    const elapsed = now - bench.phaseStart;
    const label = STAGES.find((st) => st.id === BENCH_STAGES[bench.idx]).label;
    if (bench.loading) {
      el('bench-status').textContent = `Loading ${label}… (${bench.idx + 1} of ${BENCH_STAGES.length})`;
      return;
    }
    el('bench-status').textContent = `Measuring ${label}… (${bench.idx + 1} of ${BENCH_STAGES.length})`;
    if (bench.warm) {
      if (elapsed > 1000) Object.assign(bench, { warm: false, phaseStart: now, samples: [] });
      return;
    }
    bench.samples.push(dt);
    if (elapsed < 5000) return;
    const sorted = [...bench.samples].sort((a, b) => b - a);
    const worst = sorted[Math.max(0, Math.floor(sorted.length * 0.01) - 1)] || sorted[0];
    bench.results.push({
      stage: world.label,
      fps: bench.samples.length / (elapsed / 1000),
      low: 1000 / worst,
      buildings: world.stats.buildings,
      draws: s.draws,
      tris: s.tris,
    });
    bench.idx++;
    if (bench.idx >= BENCH_STAGES.length) return finishBench();
    state.stage = BENCH_STAGES[bench.idx];
    mark('stage-chips', state.stage);
    benchLoad(state.stage);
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
    const [w, h] = adapter.canvasSize();
    el('copy-text').value = [
      `Yuhome spike benchmark · ${adapter.label} · quality ${QUALITY[state.quality].label} · ${state.yusians} Yusians`,
      `Device: ${device}`,
      `Canvas: ${w}×${h}`,
      `Load: ${(load.firstFrameMs / 1000).toFixed(2)} s to first frame, ${load.kb} KB downloaded`,
      ...(adapter.reportLines?.() ?? []),
      ...bench.results.map((r) => `${r.stage}: ${r.fps.toFixed(1)} fps avg, ${r.low.toFixed(1)} fps 1% low, ${r.buildings} buildings, ${r.draws} draws, ${fmt(r.tris)} tris`),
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
    const dt = Math.min(0.1, dtMs / 1000);
    last = now;
    if (world) {
      const follow = stepYusians(yusians, state.yusians, dt, now / 1000, world.bounds, ybuf);
      adapter.setYusians(ybuf, state.yusians);
      if (state.view === 'street' && follow) adapter.followCamera(follow, dt);
    }
    adapter.render();
    const s = adapter.stats();
    if (!load.firstFrameMs) {
      load.firstFrameMs = performance.now();
      setTimeout(measureLoad, 1500);
    }
    frameTimes.push(dtMs);
    if (bench.active) benchStep(now, dtMs, s);
    updateHud(now, s);
    requestAnimationFrame(frame);
  }

  loadStage(state.stage);
  adapter.setQuality(QUALITY[state.quality]);
  requestAnimationFrame(frame);
  window.__spike = { state, adapter, bench, load };
}
