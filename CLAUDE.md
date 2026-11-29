# yuverse-spikes

Rendering prototypes for Yuverse, and the first packages headed for production. Project context,
decisions and open questions live in `passion4code/yuverse-shared-context`. Read its `STATUS.md`
and `docs/open-questions.md` (Q14, Q15, Q18) before changing direction here, and record results
there as session notes or ADRs.

- Engine: Babylon.js (chosen 2026-11-28 after the Three.js/Babylon benchmark). New viewer work
  goes in `packages/viewer`.
- Delete a spike once it has answered its question, after recording the result in shared-context.
  Don't keep unused code, exports or dependencies; `npm run check` fails on unused locals.
- `packages/*` are written as production code: TypeScript strict, tests for logic, no spike hacks.
  `apps/spikes` pages are throwaway: optimise for answering the question fast.
- TypeScript is run directly by Node (type stripping) and by Vite: use `.ts` import extensions and
  erasable syntax only (no enums, namespaces or parameter properties).
- Each spike is a Vite page: `apps/spikes/<name>/index.html` + `apps/spikes/src/<name>/`,
  registered in `apps/spikes/vite.config.js` and linked from `apps/spikes/index.html`.
- Pin dependency versions exactly. Keep the site static so Netlify can host it.
- Before pushing: `npm run check` and `npm run build`.
- Headless Chromium here renders with SwiftShader (software), so its fps and timing numbers are
  meaningless. Use it only for errors and screenshots. Real numbers come from devices.
