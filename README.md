# ASU Simulator

Walk, run or fly across a 3D model of Arizona State University's Tempe campus, right in the browser, as Sparky the Sun Devil. Buildings, paths, palms and the slopes of "A" Mountain come from real OpenStreetMap and USGS elevation data, and the campus is alive: Valley Metro buses, the A Line light rail and Tempe Streetcar run to their real timetables, crowds fill Palm Walk, and Sun Devil Stadium lights up on game day.

**Play it:** https://hashwnath.github.io/asu-simulator/ (live once GitHub Pages is switched on, see [Deploy](#deploy-free))

<!-- Demo video and GIF go here, for example:
![ASU Simulator: golden hour on Palm Walk](docs/media/demo.gif)
[Watch the 60-second tour](docs/media/demo.mp4)
-->

> **Unofficial fan project.** Not affiliated with, endorsed by or sponsored by Arizona State University. "Sparky", "Sun Devils", "ASU" and the ASU logos are trademarks of the Arizona Board of Regents and belong to ASU. The mascot model here is built from a CC0 character, not from ASU artwork.

## Features

- **Real campus:** footprints and heights for every building from OpenStreetMap, terrain and the Tempe Butte trail from USGS 3DEP, all baked into static files with no runtime API calls.
- **Hand-built landmarks:** Old Main, Palm Walk, Hayden Library, Memorial Union, ASU Gammage, Sun Devil Stadium, Fulton Engineering and Biodesign, rebuilt from reference photos and fitted to their OSM outlines.
- **Sparky:** a rigged, animated mascot with horns, trident, tail and a switchable jersey; walk, run, fly or switch to first person.
- **City life:** traffic, Valley Metro buses, A Line light rail, Tempe Streetcar, Orbit and FLASH shuttles, pedestrians, delivery robots, scooters and ambient sound, all on real routes.
- **"A" Mountain hike:** a trail to the summit with slope-aware pace and the lit "A" at night.
- **Four times of day:** noon, golden hour, dusk and night, with PBR materials, ambient occlusion, bloom, height fog and lit windows.
- **Runs on phones:** touch controls, adaptive quality, a 415 KB critical path and a service worker for instant repeat visits.

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
npm run build        # type-check, build to dist/, print the gzipped size
npm run preview      # serve dist/ on http://localhost:4173
```

`dist/` is fully static (relative asset paths), so it deploys as-is to GitHub Pages, Cloudflare Pages or any static host. There are no runtime calls to outside services: all map data is baked into `public/data/`.

## Controls

| Action | Desktop | Phone |
|---|---|---|
| Move | WASD or arrow keys | Left joystick |
| Look | Drag (or `L` for pointer lock), scroll to zoom | Drag on the right half |
| Speed 1x / 2x / 5x (5, 12, 25 m/s) | `R` or the pills | Pills |
| Fly (40 m/s) | `F`, then Space up / Shift down | Fly pill, then the up/down buttons |
| First person | `V` | |
| Time of day: Noon, Golden hour, Dusk, Night | `1` `2` `3` `4` | Pills |
| Jersey colour | `J` or the jersey menu | Jersey menu |
| Mini-map | `M` | Map button |
| Hide the HUD (photo mode) | `H` | Photo button |
| Fast travel | Top-right menu: 8 landmarks plus the "A" Mountain summit | Same |

`?lab=1` opens a studio scene with the palm, palo verde, saguaro, the fountain shader, all four lighting presets side by side, and a landmark turntable (`?lab=1&landmark=gammage`).

## Campus data

```bash
npm run data:build      # fetch OpenStreetMap + USGS elevation, fall back if offline
npm run data:fallback   # skip the network and write the built-in approximation
```

`scripts/fetch-campus-data.mjs` writes `buildings.json`, `paths.json`, `vegetation.json`, `terrain.json` and `meta.json` to `public/data/`:

- **OpenStreetMap (Overpass):** buildings (height from `height`, else `building:levels` x 3.8 m, else 11 m), footways and roads, parks and pitches, water, trees and fountains inside the bounding box S 33.4125, W -111.9410, N 33.4315, E -111.9220. Landmark buildings are matched by name.
- **Elevation:** a 64 x 64 grid from USGS 3DEP, with Open-Elevation and OpenTopoData as fallbacks.
- **Fallback:** if a source can't be reached, a deterministic hand-placed approximation of the campus and a modelled Tempe Butte are used instead. Raw downloads are cached in `data-cache/` so later runs work offline.

`meta.json` records which source each layer came from, and the title screen says so when the fallback is in use.

**Committed data:** `public/data/` is baked from live OpenStreetMap (Overpass) and USGS 3DEP; `meta.json` records the source of each layer. If a source is down when you rebuild, the baker keeps the cached download or, as a last resort, writes a hand-placed approximation, and the title screen says so.

Map data © OpenStreetMap contributors (ODbL), when baked from OSM. Elevation: USGS 3DEP (public domain).

## Projection

A flat tangent plane centred on Old Main / Palm Walk (33.4212, -111.9332): `x = (lon - lon0) * 111320 * cos(lat0)`, `z = -(lat - lat0) * 111320`. +X is east, -Z is north, +Y is up, units are metres. The same code lives in `src/world/projection.ts` and `scripts/lib/projection.mjs`, and a unit test checks they agree.

## Layout

```
scripts/            data baker, size report, e2e runner
src/config/         styleGuide.ts (palette, lighting presets), landmarks.ts
src/engine/         shared materials (night glow, lit windows), MeshBuilder (merges parts into 1-3 draw calls)
src/world/          terrain, sky, buildings, paths + streetlamps, vegetation, campus assembly
src/world/landmarks Old Main, Palm Walk, Hayden Library, Memorial Union, ASU Gammage,
                    Sun Devil Stadium + Gold "A", Fulton Engineering, Biodesign
src/player/         Sun Devil avatar, controller (walk/run/fly/first person, touch), 2D collision
src/ui/             HUD, mini-map, styles (Inter Light 300 only)
src/lab/            ?lab=1 studio
tests/unit          projection, terrain, collision, OSM parsing (Vitest)
tests/e2e           full walk-through, lab and phone checks (Playwright)
```

## Performance budget

- Desktop: 60 FPS with fewer than 150 draw calls. The campus renders in about 60-80 draw calls: every landmark, the generic buildings and the paths are merged into vertex-coloured meshes, and plants and streetlamps are instanced.
- Phone: pixel ratio capped at 1.5, smaller shadow map, touch controls.
- Initial payload under 8 MB gzipped (we hold 6.5 MB total and 700 KB on desktop and 450 KB on phones before the first frame); the build prints both. Load-time targets, how they're measured and the results are in [PERF.md](PERF.md).
- Measured (PERF.md): whole site 5.04 MB gzipped, down from 9.39 MB; static critical path 591 KB on desktop and 415 KB on phones; repeat visits download 0 KB thanks to the service worker.

## Deploy (free)

`dist/` uses relative paths, so the same build works at a sub-path or a domain root.

**GitHub Pages** (`.github/workflows/deploy.yml`, deploys every push to `main`):

1. Make the repository public: Settings > General > Danger Zone > Change visibility. On a free GitHub account Pages only publishes from a public repository (GitHub Pro can publish a private one).
2. Settings > Pages > Source: **GitHub Actions**.
3. Push to `main`. The site is at `https://hashwnath.github.io/asu-simulator/`.

**Vercel** (works with a private repository on the free Hobby plan; `vercel.json` is already set up):

1. On vercel.com: Add New > Project > import `hashwnath/asu-simulator` from GitHub.
2. Keep the detected settings (Vite, `npm run build`, output `dist`). No environment variables are needed.
3. Deploy. Every push to `main` redeploys, and every other branch gets a preview URL.

Vercel also sends year-long cache headers for the hashed JS, CSS and fonts, which GitHub Pages can't. Both hosts get the service worker (`dist/sw.js`) for instant repeat visits. Details in [PERF.md](PERF.md).

## Tests

```bash
npm run test:unit   # Vitest
npm run test:e2e    # Playwright; builds, serves dist/ and saves screenshots to test-results/screenshots/
```

The e2e suite checks for zero console or page errors and a non-blank canvas, fast-travels to all 8 landmarks (checking coordinates and the zone label), switches Noon to Night, walks a few steps, and checks the draw-call budget. It also loads the lab, and loads a phone-sized touch viewport. If Playwright's own browsers aren't installed, `scripts/run-e2e.mjs` falls back to the `@sparticuz/chromium` build, which renders WebGL in software, so FPS from that run is not meaningful.

## Credits and licences

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, ODbL 1.0.
- Elevation: USGS 3DEP (public domain). Transit schedules: Valley Metro GTFS (ODC-BY).
- Textures and models: CC0 1.0, from Poly Haven, ambientCG, KayKit (Kay Lousberg) and the three.js examples.
- Font: Inter, SIL Open Font License 1.1. Libraries: three.js (MIT), postprocessing (Zlib), n8ao (ISC).

Every asset, dataset and library with its source and licence is in [CREDITS.md](CREDITS.md) and [ASSETS.md](ASSETS.md).

## Licence

The code in this repository is released under the [MIT License](LICENSE). Third-party data and assets keep their own licences (see [CREDITS.md](CREDITS.md)); in particular the baked map data in `public/data/` is derived from OpenStreetMap and stays under ODbL 1.0.
