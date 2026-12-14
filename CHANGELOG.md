# Changelog

All notable changes to this project are listed here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Contributor guide, code of conduct, security policy, issue forms and pull request template.
- Showcase README with gallery, roadmap and known issues.

## [0.1.0] - 2026-12-14

First public version.

### Added

- Walkable 3D model of the ASU Tempe campus built from OpenStreetMap buildings and paths and USGS 3DEP terrain, baked at build time.
- Eight hand-built landmarks: Old Main, Palm Walk, Hayden Library, Memorial Union, ASU Gammage, Sun Devil Stadium, Fulton Engineering and Biodesign.
- Sparky as the player, with walk, run, fly and first-person modes, a switchable jersey and touch controls.
- City life on real routes: Valley Metro buses, A Line light rail, Tempe Streetcar, traffic, crowds, scooters and delivery robots, plus game day at the stadium.
- "A" Mountain hike with the lit "A" at night.
- Four lighting presets (noon, golden hour, dusk, night), post-processing and adaptive quality.
- Fast travel, mini-map, photo mode and the `?lab=1` studio.
- GitHub Pages and Vercel deploys, a service worker for repeat visits, and CI with unit, end-to-end and load-time checks.

### Known issues

- Fast travel to some landmarks can face a wall.
- The phone critical path is over its 450 KB budget.
- Several landmarks are still blocky next to reference photos.

[Unreleased]: https://github.com/hashwnath/asu-simulator/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/hashwnath/asu-simulator/releases/tag/v0.1.0
