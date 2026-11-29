# Yuverse spikes

Rendering prototypes for [Yuverse](https://github.com/passion4code/yuverse-shared-context), and
the first packages on the path to the production viewer. Spikes answer one question each about how
the Yuverse looks, loads and runs on real phones, tablets and PCs.

## Layout

```
packages/world/    @yuverse/world   Engine-agnostic: Yuhome layout, Yusian movement, chunked
                                    world snapshot format (TypeScript, unit-tested)
packages/viewer/   @yuverse/viewer  Babylon.js viewer: streams snapshots, swaps in detailed
                                    glTF models near the camera, toon + outline materials
apps/spikes/       @yuverse/spikes  The Vite site with every spike page (deployed to Netlify)
tools/             Build-time generators: world snapshots and detail models
```

The packages are the parts meant to graduate. The spike pages are throwaway.

## Spikes

| Path | Question | Stack |
|---|---|---|
| `/yuhome-stream/` | How fast can a free watcher see a Yuhome, and can detail stream in without a stall? | `@yuverse/viewer` (Babylon.js 9.36): loading shell, engine as its own chunk, world streamed nearest-first, glTF detail models with level of detail |
| `/yuhome/` | Can a stylized Yuhome scale to ~20,000 buildings and stay smooth on a phone? | Three.js r187, InstancedMesh |
| `/yuhome-babylon/` | The same scene in Babylon.js, for the engine comparison | Babylon.js 9.36, thin instances |

Every spike has a **Run benchmark** button that measures each Yuhome size for 5 seconds and gives a
text summary to paste back into the project. The streaming spike adds a cold-open timeline
(page, engine, world map, nearby streets, detailed models, whole Yuhome) and can simulate a 4G or
slow 3G connection with `?net=4g` or `?net=slow`.

## Commands

```sh
npm install
npm run dev        # spike site on http://localhost:5173 (run `node tools/generate.ts` once first)
npm run check      # typecheck + unit tests
npm run build      # generates world/models, then builds apps/spikes/dist
```

Node 22.18 or newer runs the TypeScript tools directly (type stripping), so there is no compile step.

## Deploy

Netlify builds from `netlify.toml` (`npm run build`, publish `apps/spikes/dist`) on every push to
`main` and makes a preview for each pull request. GitHub Actions runs typecheck, tests and build.

## Path to production

How these pieces are meant to graduate (a proposal, to be confirmed as an ADR in the shared-context repo):

1. **Packages stay, spikes go.** `@yuverse/world` and `@yuverse/viewer` move into the production
   monorepo unchanged. A real `apps/web` (the watcher site) replaces `apps/spikes`.
2. **The snapshot format becomes a contract.** Today `tools/generate.ts` writes the world chunks;
   in production the simulation server streams the same manifest + chunk format. Version it
   (`manifest.version`) and keep the codec in `@yuverse/world`, shared by server and client.
3. **Models come from an art pipeline.** `tools/models.ts` stands in for real art. Production models
   should be glTF with the same naming (one mesh per part, pivot at the base) and compressed
   (meshopt or Draco, KTX2 textures) once textures exist.
4. **Before shipping:** publish the packages (private npm or workspace), add visual regression tests
   with Playwright screenshots, budget the first-view download in CI, and trim the glTF loader
   (it currently pulls in PBR material code we don't use, about 100 KB compressed, after the first view).
