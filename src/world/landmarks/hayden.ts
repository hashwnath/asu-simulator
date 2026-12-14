import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import { type Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyEdges, prismGeometry, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Charles Trumbull Hayden Library (1966, Weaver & Drover; 2020 reinvention by Ayers Saint Gross).
 * Sources: https://ayerssaintgross.com/ideas/read/asu-hayden-library-reinvention-of-a-mid-century-icon/
 * (moat mostly infilled into a ground-level plaza, new canopies at the ground-level entries, reading rooms
 * along the long west side, opaque mid-century shell retained), https://en.wikipedia.org/wiki/Charles_Trumbull_Hayden_Library,
 * https://news.asu.edu/20200110-sun-devil-life-new-doors-open-hayden-library.
 * Tower footprint and the 1989 underground concourse (now under Hayden Lawn) are from OpenStreetMap.
 */
export function buildHayden({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.hayden;
  const ox = lm.x, oz = lm.z;
  const kit = new LandmarkKit();
  const shell = kit.s('concrete'), metal = kit.s('metal'), paving = kit.s('pavers'), plant = kit.s('granite');
  const tower = offsetPoly(S.footprint, ox, oz);
  const g = groundRange(heightAt, tower);
  const base = g.min - 0.1;
  const x0 = ox - 27.7, x1 = ox + 27.7, z0 = oz - 49.8, z1 = oz + 49.9;
  const W = x1 - x0, D = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const H = 19.5, groundH = 4.6;

  // Ground-level plaza where the moat was (infilled 2020), with native planting beds
  paving.box(W + 18, 0.2, D + 18, cx, base - 0.02, cz, C.CONCRETE_PAVING);
  for (const s of [-1, 1]) {
    for (const t of [-0.32, 0.32]) plant.box(5, 0.5, D * 0.22, cx + s * (W / 2 + 6), base, cz + t * D, C.DG_PATH);
    for (const t of [-0.3, 0.3]) plant.box(W * 0.24, 0.5, 4, cx + t * W, base, cz + s * (D / 2 + 6), C.DG_PATH);
  }
  for (let i = 0; i < 24; i++) {
    // low desert shrubs in the beds
    const s = i % 2 ? 1 : -1, t = ((i >> 1) % 6) / 5 - 0.5;
    const onLong = i < 12;
    const px = onLong ? cx + s * (W / 2 + 6) : cx + t * W * 0.5;
    const pz = onLong ? cz + t * D * 0.55 : cz + s * (D / 2 + 6);
    kit.s('plain').geometry(prismGeometry([[px - 0.8, pz - 0.7], [px + 0.9, pz - 0.5], [px + 0.6, pz + 0.8], [px - 0.7, pz + 0.6]], 0, 0.9), 0, base + 0.4, 0, C.LAWN);
  }

  // Recessed glazed ground floor (the plaza now meets the tower at grade)
  kit.glass(W - 2.4, groundH - 0.4, D - 2.4, cx, base + 0.2, cz, 0.55);
  // Opaque mid-century shell above: precast panels with an angular vertical relief
  shell.box(W - 0.6, H - groundH, D - 0.6, cx, base + groundH, cz, C.HAYDEN_PRECAST);
  shell.box(W + 0.8, 1.6, D + 0.8, cx, base + H - 0.2, cz, C.HAYDEN_PRECAST); // deep fascia
  shell.box(W + 0.4, 0.5, D + 0.4, cx, base + groundH, cz, C.HAYDEN_PRECAST_SHADE); // soffit edge over the base
  const edges = polyEdges(tower);
  let seed = 0;
  for (const e of edges) {
    const westFace = e.nx < -0.7;
    const step = 1.85;
    const n = Math.floor(e.len / step);
    for (let i = 0; i <= n; i++) {
      const t = -e.len / 2 + 0.6 + (i * (e.len - 1.2)) / n;
      // the shell face sits 0.3 m inside the OSM outline; ribs stand on it, glass sits just proud of it
      const fx = e.mx + e.ux * t - e.nx * 0.3, fz = e.mz + e.uz * t - e.nz * 0.3;
      // angular fin: a precast rib turned 45 degrees so it reads as a pointed profile
      shell.box(0.62, H - groundH - 1.4, 0.62, fx, base + groundH + 0.3, fz, C.HAYDEN_PRECAST, { rotY: e.rotY + Math.PI / 4 });
      // narrow slot window between ribs on every floor (the reading-room glazing on the west is full height)
      if (i < n) {
        const sx = fx + e.ux * (step / 2) + e.nx * 0.05, sz = fz + e.uz * (step / 2) + e.nz * 0.05;
        if (westFace) kit.glass(step - 0.7, H - groundH - 2.0, 0.1, sx, base + groundH + 0.6, sz, (seed++ * 0.29) % 1, { rotY: e.rotY });
        else for (let f = 0; f < 3; f++) kit.glass(0.5, 3.2, 0.1, sx, base + groundH + 0.9 + f * 4.5, sz, (seed++ * 0.29) % 1, { rotY: e.rotY });
      }
    }
  }

  // Entry canopies (2020): thin dark steel planes on slender columns at the north, south, east and west entries
  const canopy = (x: number, z: number, w: number, d: number) => {
    metal.box(w, 0.35, d, x, base + groundH + 0.25, z, C.HAYDEN_CANOPY);
    kit.glow(w - 1, 0.06, d - 1, x, base + groundH + 0.2, z, C.SHADE_FABRIC); // downlight strip
    for (const [dx, dz] of [[-w / 2 + 0.5, -d / 2 + 0.5], [w / 2 - 0.5, -d / 2 + 0.5], [-w / 2 + 0.5, d / 2 - 0.5], [w / 2 - 0.5, d / 2 - 0.5]]) {
      metal.cylinder(0.12, 0.12, groundH + 0.25, x + dx, base + (groundH + 0.25) / 2, z + dz, C.HAYDEN_CANOPY, { segments: 8 });
    }
  };
  canopy(cx, z0 - 4, 16, 8.5);
  canopy(cx, z1 + 4, 16, 8.5);
  canopy(x0 - 3.5, cz, 7, 14);
  canopy(x1 + 3.5, cz, 7, 14);

  // Reflective photovoltaic roof: rows of tilted panels
  shell.box(W - 1.2, 0.2, D - 1.2, cx, base + H + 1.2, cz, C.HAYDEN_PRECAST_SHADE);
  for (let r = 0; r < 14; r++) {
    const pz = z0 + 6 + r * ((D - 12) / 13);
    metal.box(W - 8, 0.08, 3.2, cx, base + H + 2.0, pz, C.PV_PANEL, { rotX: -0.3 });
  }
  shell.box(10, 3.2, 8, cx - 8, base + H + 1.4, cz + 10, C.HAYDEN_PRECAST_SHADE); // mechanical penthouse

  // Hayden Lawn over the 1989 underground concourse, with its glass entry pavilion and skylights
  const conc = offsetPoly(S.concourse, ox, oz);
  const ly = groundRange(heightAt, conc).min;
  kit.s('grass').geometry(prismGeometry(conc, ly - 0.2, ly + 0.08), 0, 0, 0, C.LAWN);
  const ex = ox - 34, ez = oz - 12;
  kit.glass(8, 3.6, 6, ex, ly + 0.08, ez, 0.8);
  metal.box(9, 0.3, 7, ex, ly + 3.68, ez, C.HAYDEN_CANOPY);
  for (const [sx, sz] of [[-70, 12], [-62, -14], [-84, -8]]) {
    kit.glass(3, 1.1, 3, ox + sx, ly + 0.08, oz + sz, 0.7);
    metal.box(3.3, 0.12, 3.3, ox + sx, ly + 1.18, oz + sz, C.HAYDEN_CANOPY);
  }

  const fps: Poly[] = [tower];
  fps.push([[ex - 4, ez - 3], [ex + 4, ez - 3], [ex + 4, ez + 3], [ex - 4, ez + 3]]);
  return { id: lm.id, group: kit.build('hayden'), footprints: fps };
}
