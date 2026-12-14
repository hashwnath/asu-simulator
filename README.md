<h1 align="center">ASU Simulator</h1>

<p align="center">
  Walk, run or fly across Arizona State University's Tempe campus in your browser, as Sparky the Sun Devil.<br>
  Real OpenStreetMap buildings, real USGS terrain, real transit timetables. No install, no sign-up.
</p>

<p align="center">
  <a href="https://hashwnath.github.io/asu-simulator/"><strong>Play it in your browser</strong></a>
  &nbsp;·&nbsp;
  <a href="#controls">Controls</a>
  &nbsp;·&nbsp;
  <a href="#quick-start">Run it locally</a>
  &nbsp;·&nbsp;
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <a href="https://github.com/hashwnath/asu-simulator/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/hashwnath/asu-simulator/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/hashwnath/asu-simulator/actions/workflows/deploy.yml"><img alt="Deploy" src="https://github.com/hashwnath/asu-simulator/actions/workflows/deploy.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="three.js r187" src="https://img.shields.io/badge/three.js-r187-black.svg">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178c6.svg">
</p>

<p align="center">
  <img src="docs/media/hero-golden-hour.jpg" alt="Sparky walking down a palm-lined campus path at golden hour, with students around and the mini-map in the corner" width="900">
</p>

<!--
  DEMO VIDEO SLOT (fill in after the demo is recorded)
  1. Short loop: save a 15-30 s GIF under 5 MB as docs/media/demo.gif and put this line here:
       <p align="center"><img src="docs/media/demo.gif" alt="30-second tour of ASU Simulator" width="900"></p>
  2. Full video: GitHub only plays video uploaded through its own editor. Edit this file on github.com,
     drag demo.mp4 (under 10 MB on a free account) onto the editor, and paste the
     https://github.com/user-attachments/assets/... link it gives on its own line here.
-->

> **Unofficial fan project.** Not affiliated with, endorsed by or sponsored by Arizona State University. "Sparky", "Sun Devils", "ASU" and the ASU logos are trademarks of the Arizona Board of Regents. The mascot model here is built from a CC0 character, not from ASU artwork.

## Why

Most campus tours are a photo gallery or a slow 360° viewer. This one is a place you can walk around: the buildings sit where OpenStreetMap says they are, "A" Mountain has its real slope, and the light rail runs to Valley Metro's timetable. It is for prospective students, alumni who miss Tempe, and anyone curious how far a static three.js site can go on a phone.

## Features

| | |
|---|---|
| **Real campus** | Every building footprint and height from OpenStreetMap, terrain and the Tempe Butte trail from USGS 3DEP, baked into static files. No runtime API calls. |
| **Hand-built landmarks** | Old Main, Palm Walk, Hayden Library, Memorial Union, ASU Gammage, Sun Devil Stadium, Fulton Engineering and Biodesign, fitted to their OSM outlines. |
| **Play as Sparky** | A rigged, animated mascot with horns, trident and a switchable jersey. Walk, run, fly or switch to first person. |
| **A living campus** | Valley Metro buses, the A Line light rail and Tempe Streetcar on real routes and timetables, crowds on Palm Walk, delivery robots, scooters and game-day lights at the stadium. |
| **"A" Mountain hike** | A trail to the summit with slope-aware pace and the lit "A" at night. |
| **Four times of day** | Noon, golden hour, dusk and night, with PBR materials, ambient occlusion, bloom, fog and lit windows. |
| **Runs on phones** | Touch controls, adaptive quality and a service worker for instant repeat visits. |

## Gallery

<table>
  <tr>
    <td><img src="docs/media/stadium-game-day.jpg" alt="Sun Devil Stadium from above at dusk on game day"></td>
    <td><img src="docs/media/campus-aerial.jpg" alt="Aerial view of the campus with A Mountain in the distance"></td>
  </tr>
  <tr>
    <td align="center">Sun Devil Stadium on game day, at dusk</td>
    <td align="center">Flying over campus toward "A" Mountain</td>
  </tr>
  <tr>
    <td><img src="docs/media/gammage.jpg" alt="ASU Gammage at golden hour"></td>
    <td><img src="docs/media/tempe-towers-dusk.jpg" alt="Lit towers at dusk"></td>
  </tr>
  <tr>
    <td align="center">ASU Gammage at golden hour</td>
    <td align="center">Tempe lights up at dusk</td>
  </tr>
  <tr>
    <td><img src="docs/media/palm-walk-night.jpg" alt="Sparky on campus at night with lit windows"></td>
    <td><img src="docs/media/a-mountain.jpg" alt="Sparky on the A Mountain trail at golden hour"></td>
  </tr>
  <tr>
    <td align="center">Night, with lit windows and palms</td>
    <td align="center">On the "A" Mountain trail</td>
  </tr>
</table>

## Controls

| Action | Desktop | Phone |
|---|---|---|
| Move | WASD or arrow keys | Left joystick |
| Look | Drag (or `L` for pointer lock), scroll to zoom | Drag on the right half |
| Speed 1x / 2x / 5x (5, 12, 25 m/s) | `R` or the pills | Pills |
| Fly (40 m/s) | `F`, then Space up / Shift down | Fly pill, then the up/down buttons |
| First person | `V` | |
| Time of day: noon, golden hour, dusk, night | `1` `2` `3` `4` | Pills |
| Jersey colour | `J` or the jersey menu | Jersey menu |
| Mini-map | `M` | Map button |
| Hide the HUD (photo mode) | `H` | Photo button |
| Fast travel | Top-right menu: 8 landmarks plus the "A" Mountain summit | Same |

`?lab=1` opens a studio scene with the plants, the fountain shader, all four lighting presets side by side and a landmark turntable (`?lab=1&landmark=gammage`). `?nosw` turns the service worker off.

## Quick start

Needs Node.js LTS (see `.nvmrc`).

```bash
git clone https://github.com/hashwnath/asu-simulator.git
cd asu-simulator
npm install
npm run dev          # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm run build` | Type-check, build to `dist/`, print gzipped size and critical-path budgets |
| `npm run preview` | Serve `dist/` on http://localhost:4173 |
| `npm run typecheck` | Type-check only |
| `npm run test:unit` | Vitest unit tests |
| `npm run test:e2e` | Playwright: builds, serves `dist/`, visits every landmark, saves screenshots to `test-results/` |
| `npm run perf` | Measure load time and critical-path bytes |
| `npm run data:build` | Re-bake campus data from OpenStreetMap and USGS (falls back if offline) |

`dist/` is fully static with relative paths, so it deploys as-is to GitHub Pages, Vercel, Cloudflare Pages or any static host.

## How it works

```
OpenStreetMap (Overpass) ─┐
USGS 3DEP elevation ──────┼─► scripts/fetch-campus-data.mjs ─► public/data/*.json ─┐
Valley Metro GTFS ────────┘        (build time, cached)                            │
                                                                                    ▼
                         Vite + TypeScript + three.js ─► dist/ (static) ─► GitHub Pages / Vercel
```

- **Projection:** a flat tangent plane centred on Old Main / Palm Walk (33.4212, -111.9332). +X is east, -Z is north, units are metres. The same code lives in `src/world/projection.ts` and `scripts/lib/projection.mjs`, and a unit test checks they agree.
- **Few draw calls:** every landmark, the generic buildings and the paths are merged into vertex-coloured meshes, and plants and streetlamps are instanced.
- **Fast first frame:** only the HTML, entry JS, one font file and the campus data sit on the critical path. Textures, the Sparky model, city life and post-processing stream in after the first frame. Details in [PERF.md](PERF.md).
- **Campus data:** `npm run data:build` writes `public/data/` and records the source of each layer in `meta.json`. If a source is down, it keeps the cached download or, as a last resort, writes a hand-placed approximation, and the title screen says so.

```
scripts/       data baker, asset optimiser, size report, e2e and perf runners
src/config/    style guide (palette, lighting presets), landmark list
src/engine/    post-processing, adaptive quality, shared materials, textures, mesh merging
src/world/     terrain, sky, buildings, paths, vegetation, signs, landmarks
src/life/      traffic, rail, crowds, scooters, ambient sound, "A" Mountain hike
src/player/    Sparky, controller (walk, run, fly, first person, touch), collision
src/ui/        HUD, mini-map, building labels
src/sw/        service worker
src/lab/       ?lab=1 studio
tests/         Vitest unit tests and Playwright end-to-end tests
```

## Performance

Targets and how they're measured are in [PERF.md](PERF.md). Latest measurements, from the Dec 14, 2026 build of commit `6509f4d` (software WebGL in a headless browser, so no frame rates):

| Check | Target | Measured |
|---|---|---|
| Whole site, gzipped | under 8 MB | 5.41 MB |
| Draw calls at landmarks (desktop, high quality) | under 150 | 89 to 113 |
| Phone critical path (code, CSS and font) before the first frame | under 450 KB | 434 KB, plus about 225 KB of campus data files |
| Unit tests | all pass | 141 of 141 |
| Frame rate on a real GPU | 60 fps desktop, 30 fps phone | not yet measured on real hardware |

## Roadmap and known issues

This is an early public version (0.1.0). What's next, roughly in order:

- [ ] Old Main's fast-travel arrival is framed between buildings; a wider shot from the north lawn would read better.
- [ ] The phone's first download also waits on the city-life and hike data (about 225 KB), so the true first load is about 660 KB. Moving those after the first frame would bring it under 450 KB.
- [ ] Landmark detail: Hayden, Biodesign, Old Main, Memorial Union, Fulton and the gold "A" still read as blocky next to photos. Rebuilding them from reference photos is the biggest visual job left.
- [ ] Frame-rate checks on real phones and desktop GPUs.
- [ ] ESLint and Prettier, once the MVP code settles.

Ideas and bug reports are welcome in [Issues](https://github.com/hashwnath/asu-simulator/issues).

## Contributing

Contributions are welcome, from fixing a typo to rebuilding a landmark. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues go through [SECURITY.md](SECURITY.md), not public issues. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL 1.0.
- Elevation: USGS 3DEP (public domain). Transit schedules: Valley Metro GTFS (ODC-BY).
- Textures and models: CC0 1.0, from Poly Haven, ambientCG, KayKit (Kay Lousberg) and the three.js examples.
- Font: Inter, SIL Open Font License 1.1. Libraries: [three.js](https://threejs.org) (MIT), postprocessing (Zlib), n8ao (ISC).

Every asset, dataset and library, with its source and licence, is listed in [CREDITS.md](CREDITS.md) and [ASSETS.md](ASSETS.md).

## Deploy your own copy

**GitHub Pages** (`.github/workflows/deploy.yml` deploys every push to `main`):

1. Make the repository public (on a free account, Pages only publishes public repositories).
2. Settings > Pages > Source: **GitHub Actions**.
3. Push to `main`. The site appears at `https://<user>.github.io/asu-simulator/`.

**Vercel** (works with a private repository; `vercel.json` is set up): import the repository, keep the detected Vite settings and deploy. Vercel also sends long cache headers for hashed files, which GitHub Pages can't.

## License

The code is released under the [MIT License](LICENSE). Third-party data and assets keep their own licences (see [CREDITS.md](CREDITS.md)). In particular, the baked map data in `public/data/` is derived from OpenStreetMap and stays under ODbL 1.0.
