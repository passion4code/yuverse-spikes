// Bootstrap: tiny on purpose. The HTML shell is already painted; this only fills in the loading
// steps and pulls in the 3D engine as a separate code chunk.
const params = new URLSearchParams(location.search);
const net = ['4g', 'slow'].includes(params.get('net')) ? params.get('net') : 'real';

// Rough engine + app chunk size, used only to simulate its download on a throttled connection.
const ENGINE_KB = 330;
const BPS = { real: 0, '4g': 9e6, slow: 1.5e6 }[net];

const firstOf = {};
const shell = {
  done(step, at = performance.now()) {
    if (step in firstOf) return;
    firstOf[step] = at;
    const li = document.querySelector(`#shell li[data-step="${step}"]`);
    if (!li) return;
    li.className = 'done';
    li.querySelector('time').textContent = `${(at / 1000).toFixed(2)} s`;
    li.nextElementSibling?.classList.add('active');
    if (step === 'firstView') document.getElementById('shell').classList.add('docked');
    if (step === 'complete' && 'details' in firstOf) setTimeout(() => document.getElementById('shell').classList.add('gone'), 2500);
    if (step === 'details' && 'complete' in firstOf) setTimeout(() => document.getElementById('shell').classList.add('gone'), 2500);
  },
  firstOf,
};

// "Page" is the browser's first contentful paint of this shell.
try {
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') shell.done('page', e.startTime);
  }).observe({ type: 'paint', buffered: true });
} catch {
  shell.done('page');
}

if (net !== 'real') document.getElementById('shell-note').textContent = `Opening a Yuhome on a simulated ${net === 'slow' ? 'slow 3G' : '4G'} connection…`;

const wait = BPS ? new Promise((r) => setTimeout(r, ((ENGINE_KB * 1024 * 8) / BPS) * 1000 + 150)) : Promise.resolve();
wait
  .then(() => import('./app.js'))
  .then((m) => m.start({ net, shell }))
  .catch((err) => {
    document.getElementById('shell-note').textContent = `The 3D view couldn't start: ${err.message}`;
    console.error(err);
  });
