// The streaming spike: @yuverse/viewer driven by the shared spike UI.
import '../shared/style.css';
import { Viewer, NETWORKS } from '@yuverse/viewer';
import { startSpike } from '../shared/ui.js';

const LABELS = { manifest: 'world map', firstView: 'nearby streets', details: 'detailed models', complete: 'whole Yuhome' };

export function start({ net, shell }) {
  const recent = {};
  const viewer = new Viewer({
    canvas: document.getElementById('scene'),
    assetsBase: import.meta.env.BASE_URL,
    network: net,
    onEvent: (e) => {
      shell.done(e.milestone, e.at);
      recent[e.milestone] = e.sinceLoad;
    },
  });

  const s = (ms) => (ms === undefined ? '–' : `${(ms / 1000).toFixed(2)} s`);
  const jsKb = () =>
    Math.round(
      performance
        .getEntriesByType('resource')
        .filter((e) => e.initiatorType === 'script' || e.name.endsWith('.js'))
        .reduce((sum, e) => sum + (e.encodedBodySize || 0), 0) / 1024
    );

  window.__viewer = viewer; // for poking at it from the console
  document.body.classList.add('ready');
  startSpike({
    label: `${viewer.label} · streaming`,
    loadStage: async (id) => {
      for (const k of Object.keys(recent)) delete recent[k];
      return viewer.loadStage(id);
    },
    setYusianColors: (list) => viewer.setYusianColors(list),
    setYusians: (buf, n) => viewer.setYusians(buf, n),
    setQuality: (q) => viewer.setQuality(q),
    frameCamera: (b) => viewer.frameCamera(b),
    setView: (v) => viewer.setView(v),
    followCamera: (f, dt) => viewer.followCamera(f, dt),
    render: () => viewer.render(),
    stats: () => viewer.stats(),
    gpu: viewer.gpu,
    canvasSize: () => viewer.canvasSize(),
    controls: [
      {
        legend: 'Detailed models',
        options: [[true, 'Near the camera'], [false, 'Off']],
        value: true,
        onChange: (on) => viewer.setLod(on),
      },
      {
        legend: 'Network (reloads the page)',
        options: Object.entries(NETWORKS).map(([id, n]) => [id, n.label.replace(/ \(.*\)/, '')]),
        value: net,
        onChange: (id) => {
          const url = new URL(location.href);
          if (id === 'real') url.searchParams.delete('net');
          else url.searchParams.set('net', id);
          location.href = url.toString();
        },
      },
    ],
    reportLines: () => {
      const f = shell.firstOf;
      return [
        `Network: ${NETWORKS[net].label}`,
        `Cold open (from navigation): page ${s(f.page)}, engine ${s(f.engine)}, ${LABELS.manifest} ${s(f.manifest)}, ${LABELS.firstView} ${s(f.firstView)}, ${LABELS.details} ${s(f.details)}, ${LABELS.complete} ${s(f.complete)}`,
        `This stage: ${LABELS.firstView} ${s(recent.firstView)}, ${LABELS.complete} ${s(recent.complete)}`,
        `Data fetched: ${Math.round(viewer.network.bytes / 1024)} KB world + models, ${jsKb()} KB scripts (0 when cached)`,
        `Detailed instances on screen: ${viewer.detailCount()}`,
      ];
    },
  });
}
