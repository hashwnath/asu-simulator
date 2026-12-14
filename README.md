# ASU Simulator

A walkable, low-poly 3D model of the Arizona State University Tempe campus that runs in the browser. You play as an original stylized Sun Devil mascot (maroon skin, gold horns, pitchfork, pointed tail and a switchable jersey) and can walk, run or fly between campus landmarks under four lighting presets.

> Unofficial fan project. Not affiliated with, endorsed by or sponsored by Arizona State University. "Sparky" and ASU marks belong to ASU; the mascot model here is an original low-poly design.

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

**Current state of `public/data/`:** the committed data is the **fallback approximation**. It was generated in an environment that could not reach Overpass or the USGS services. The street grid, building footprints and terrain shape are plausible but not surveyed. Run `npm run data:build` on a machine with internet access and commit the result to get the real campus. Landmark positions come from `src/config/landmarks.ts` and snap to the real OSM building centroids once real data is present.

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
- Initial payload under 8 MB gzipped; the build prints the actual size (about 0.4 MB).

## Tests

```bash
npm run test:unit   # Vitest
npm run test:e2e    # Playwright; builds, serves dist/ and saves screenshots to test-results/screenshots/
```

The e2e suite checks for zero console or page errors and a non-blank canvas, fast-travels to all 8 landmarks (checking coordinates and the zone label), switches Noon to Night, walks a few steps, and checks the draw-call budget. It also loads the lab, and loads a phone-sized touch viewport. If Playwright's own browsers aren't installed, `scripts/run-e2e.mjs` falls back to the `@sparticuz/chromium` build, which renders WebGL in software, so FPS from that run is not meaningful.
