# Contributing to ASU Simulator

Thanks for wanting to help. Bug reports, ideas, landmark fixes, performance work and docs are all welcome.

By taking part you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Ways to help

- **Report a bug:** open an issue with the **Bug report** form. Include your browser, device and, if you can, a screenshot and any errors from the browser console.
- **Make a landmark more accurate:** open an issue with the **Landmark accuracy** form and link a public photo of what's wrong. Photos you link should be ones you can share; we only use them as reference, never as textures.
- **Suggest a feature:** open an issue with the **Feature idea** form.
- **Pick something up:** issues labelled `good first issue` are small and well scoped. The [roadmap](README.md#roadmap-and-known-issues) lists the bigger jobs.
- **Security problems:** please don't open a public issue. See [SECURITY.md](SECURITY.md).

## Set up

You need Node.js LTS (`.nvmrc` pins it if you use nvm) and a browser with WebGL 2.

```bash
git clone https://github.com/hashwnath/asu-simulator.git
cd asu-simulator
npm install
npm run dev          # http://localhost:5173
```

Useful URL flags: `?lab=1` opens the studio scene (`?lab=1&landmark=gammage` for one landmark), and `?nosw` turns off the service worker so you always get fresh files.

## Before you open a pull request

Run the same checks CI runs:

```bash
npm run typecheck    # 0 type errors
npm run test:unit    # Vitest
npm run build        # also checks the size and critical-path budgets
npm run test:e2e     # Playwright, optional locally but runs in CI
```

If you change anything on screen, add a before and after screenshot to the pull request. If you change loading or rendering, include the numbers `npm run build` prints and, if you can, `npm run perf`.

## Project conventions

- **TypeScript strict.** No `any` unless there is no other way, and then say why in a comment.
- **Keep the draw-call budget.** Desktop stays under 150 draw calls. Merge static meshes with `MeshBuilder` (`src/engine/meshBuilder.ts`) and instance repeated props.
- **Keep the critical path small.** Nothing heavy loads before the first frame. New features that aren't needed to show the campus belong in a lazily imported chunk (see `src/main.ts` and [PERF.md](PERF.md)).
- **Colours and lighting come from `src/config/styleGuide.ts`.** Don't hard-code new colours elsewhere.
- **Coordinates are metres** on the tangent plane described in the README (`src/world/projection.ts`). Use the projection helpers, not hand-typed offsets, when placing things from map coordinates.
- **Assets must be openly licensed** (CC0 preferred). Add every new asset or dataset to [CREDITS.md](CREDITS.md) with its source and licence. No ASU logos or artwork.
- **Data stays build-time.** The site makes no runtime calls to outside services. New map data goes through `scripts/fetch-campus-data.mjs` into `public/data/`.
- **Formatting:** follow `.editorconfig` (2 spaces, LF, final newline), single quotes and semicolons, as in the existing code.

## Pull requests

1. Fork the repository and create a branch from `main`, for example `fix/hayden-spawn` or `feat/library-interior`.
2. Keep each pull request to one change. Small pull requests get reviewed faster.
3. Write commit messages in the imperative ("Turn the Hayden spawn toward the entrance").
4. Fill in the pull request template, including screenshots for visual changes.
5. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) for anything a player would notice.

By contributing, you agree that your contribution is released under the project's [MIT License](LICENSE).
