// Build-time data for the streaming spike:
//   public/world/<stage>/manifest.json + <chunk>.bin   chunked world snapshots
//   public/models/<name>.glb                           detailed models
// Runs before every build (npm prebuild). In production a simulation server would serve the
// snapshots and an art pipeline would produce the models.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { STAGES, buildWorld } from '../packages/world/src/index.ts';
import { encodeWorld } from '../packages/world/src/snapshot.ts';
import { buildModels } from './models.ts';

const root = join(import.meta.dirname, '../apps/spikes/public');

const kb = (n: number) => `${(n / 1024).toFixed(0)} KB`;

await rm(join(root, 'world'), { recursive: true, force: true });
for (const stage of STAGES) {
  const { manifest, files } = encodeWorld(buildWorld(stage.id), stage.id);
  const dir = join(root, 'world', stage.id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
  let total = 0;
  for (const [name, bytes] of files) {
    await writeFile(join(dir, name), bytes);
    total += bytes.byteLength;
  }
  console.log(`world/${stage.id}: ${manifest.chunks.length} chunks, ${kb(total)}`);
}

await rm(join(root, 'models'), { recursive: true, force: true });
await mkdir(join(root, 'models'), { recursive: true });
for (const [name, bytes] of await buildModels()) {
  await writeFile(join(root, 'models', name), bytes);
  console.log(`models/${name}: ${kb(bytes.byteLength)}`);
}
