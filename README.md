# Yuverse spikes

Rendering prototypes for [Yuverse](https://github.com/passion4code/yuverse-shared-context), and
the first packages on the path to the production viewer. Spikes answer one question each about how
the Yuverse looks, loads and runs on real phones, tablets and PCs.

## Layout

```
packages/world/    @yuverse/world   Engine-agnostic: Yuhome layout, Yusian movement, chunked
                                    world snapshot format (TypeScript, unit-tested)
packages/viewer/   @yuverse/viewer  Babylon.js viewer: streams snapshots, culls what is out of view, swaps in detailed
                                    models near the camera, toon + outline materials
apps/spikes/       @yuverse/spikes  The Vite site with every spike page (deployed to Netlify)
tools/             Build-time generators: world snapshots and detail models
```

The packages are the parts meant to graduate. The spike pages are throwaway.

## Spikes

| Path | Question | Stack |
|---|---|---|
| `/yuhome-stream/` | How fast can a free watcher see a Yuhome, and can detail stream in without a stall? | `@yuverse/viewer` (Babylon.js 9.36): loading shell, engine as its own chunk, world streamed nearest-first, GLB detail models with level of detail |

The Three.js and Babylon.js comparison pages that chose the engine were removed once Babylon.js won.
Their results are in the shared-context repo, and the code is in git history (PR #1).

The **Run benchmark** button measures each Yuhome size for 5 seconds once it has fully loaded and
gives a text summary to paste back into the project. The page also shows a cold-open timeline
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
   should be glTF with the same naming (one mesh per part, pivot at the base, transforms baked).
   The viewer reads them with a small GLB reader (`packages/viewer/src/glb.ts`) instead of Babylon's
   glTF loader, which saves about 450 KB of loader and PBR code. Once models need textures,
   skinning or compression (meshopt, Draco, KTX2), switch to `@babylonjs/loaders`.
4. **Before shipping:** publish the packages (private npm or workspace), add visual regression tests
   with Playwright screenshots, and budget the first-view download in CI.

## Hygiene

Each spike that has answered its question is deleted, with its result recorded in the shared-context
repo. `npm run check` fails on unused locals and parameters, so dead code doesn't pile up.
