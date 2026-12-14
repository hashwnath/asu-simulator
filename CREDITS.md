# Credits and licences

ASU Simulator is built on open data, public-domain art and open-source libraries. Everything that ships in the site or is used to build it is listed here with its source and licence.

## Data

| What | Used for | Source | Licence | Attribution required |
|---|---|---|---|---|
| OpenStreetMap | Building footprints and heights, footways, roads, plants, water, fountains, transit stops, A Mountain trail and fixtures (`public/data/*.json`) | [openstreetmap.org](https://www.openstreetmap.org/copyright), fetched through the Overpass API | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) | Yes: "© OpenStreetMap contributors", visible to users while the map is shown. The baked files are a Derivative Database and stay under ODbL. |
| USGS 3D Elevation Program (3DEP) | Campus terrain and the fine Tempe Butte (A Mountain) elevation patch | [USGS 3DEP](https://www.usgs.gov/3d-elevation-program) ImageServer | US public domain | No (credited anyway) |
| Open-Elevation, OpenTopoData | Fallback elevation when USGS can't be reached (not in the committed data) | [open-elevation.com](https://open-elevation.com), [opentopodata.org](https://www.opentopodata.org) | Data from public-domain SRTM | No |
| Valley Metro GTFS | Bus, A Line light rail and Tempe Streetcar timetables (`public/data/life.json`) | [Valley Metro developer data](https://www.valleymetro.org/developers) | Open Data Commons Attribution (ODC-BY), as recorded in `life.json` | Yes: "Transit schedules: Valley Metro GTFS" |

## Art (all CC0 1.0, public domain)

CC0 needs no credit. We credit every asset anyway.

| Asset | Used for | Source |
|---|---|---|
| red_bricks_04, red_brick_03 | Brick | [Poly Haven](https://polyhaven.com/a/red_bricks_04), [Poly Haven](https://polyhaven.com/a/red_brick_03) |
| beige_wall_001 | Stucco | [Poly Haven](https://polyhaven.com/a/beige_wall_001) |
| smooth_concrete_floor | Concrete | [Poly Haven](https://polyhaven.com/a/smooth_concrete_floor) |
| gravel_embedded_concrete | Aggregate | [Poly Haven](https://polyhaven.com/a/gravel_embedded_concrete) |
| square_concrete_pavers | Pavers | [Poly Haven](https://polyhaven.com/a/square_concrete_pavers) |
| brick_pavement_02 | Brick pavers | [Poly Haven](https://polyhaven.com/a/brick_pavement_02) |
| asphalt_02 | Asphalt | [Poly Haven](https://polyhaven.com/a/asphalt_02) |
| sandy_gravel | Granite | [Poly Haven](https://polyhaven.com/a/sandy_gravel) |
| dry_ground_rocks | Rocky ground | [Poly Haven](https://polyhaven.com/a/dry_ground_rocks) |
| tarred_gravel | Roof gravel | [Poly Haven](https://polyhaven.com/a/tarred_gravel) |
| box_profile_metal_sheet | Metal | [Poly Haven](https://polyhaven.com/a/box_profile_metal_sheet) |
| Grass004 | Grass | [ambientCG](https://ambientcg.com/view?id=Grass004) |
| KayKit Adventurers, Knight, by Kay Lousberg | Base mesh and rig for Sparky (`public/assets/models/sparky.glb`, rebuilt by `scripts/assets/build-sparky-model.mjs`) | [KayKit](https://kaylousberg.itch.io/kaykit-adventurers) |
| RobotExpressive by Tomás Laulhé (Quaternius), modifications by Don McCurdy | Earlier stand-in avatar (`public/assets/models/robot.glb`) | [three.js examples](https://github.com/mrdoob/three.js/tree/dev/examples/models/gltf/RobotExpressive) |

The sky, water, fountain, plants, vehicles, people and every landmark are modelled in code (`src/`). Landmark proportions come from public reference pages cited in each landmark's source file.

## Fonts

| Font | Source | Licence |
|---|---|---|
| Inter (Light 300) | [@fontsource/inter](https://fontsource.org/fonts/inter) | SIL Open Font License 1.1 |

## Libraries shipped in the site

| Package | Licence |
|---|---|
| [three](https://github.com/mrdoob/three.js) | MIT |
| [postprocessing](https://github.com/pmndrs/postprocessing) | Zlib |
| [n8ao](https://github.com/N8python/n8ao) | ISC |
| [@fontsource/inter](https://github.com/fontsource/font-files) | OFL-1.1 (font), MIT (package) |

## Build and test tools (not shipped)

| Package | Licence |
|---|---|
| vite, vitest | MIT |
| typescript | Apache-2.0 |
| @playwright/test | Apache-2.0 |
| @sparticuz/chromium | MIT |
| @gltf-transform/core, extensions, functions | MIT |
| meshoptimizer | MIT |
| sharp | Apache-2.0 (bundles libvips, LGPL-3.0, used only at build time) |
| geotiff | MIT |
| fflate | MIT |

The machine-readable list of shipped art is `public/assets/CREDITS.json`, written by `scripts/fetch-assets.mjs`.

## Trademarks

ASU Simulator is an unofficial fan project. It is not affiliated with, endorsed by or sponsored by Arizona State University. "Arizona State University", "ASU", "Sun Devils", "Sparky" and the ASU logos and marks are trademarks of the Arizona Board of Regents. They are used here only to describe the real campus the simulator depicts. Building names are those of the real buildings.
