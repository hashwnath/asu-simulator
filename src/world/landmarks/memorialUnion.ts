import { LANDMARK_SHAPES, LM_COLORS as C } from '../../config/landmarks';
import { rectPoly, type Poly } from '../geom';
import { groundRange, LandmarkKit, offsetPoly, polyBuilding, polyEdges, type LandmarkBuild, type LandmarkContext } from './common';

/**
 * Memorial Union (1953; additions 1972 and 1985; renovated c. 2008 by Studio Ma).
 * Sources: https://eoss.asu.edu/student-services/facilities/memorial-union (large low two-level mass),
 * https://archinect.com/studioma/project/arizona-state-university-memorial-union-phase-i,
 * https://studioma.com/projects/asu-memorial-student-union (the flood-prone sunken courtyard became a rain
 * garden with shade trees). Exterior finishes are not documented in those sources: the red-brown brick with
 * precast bands here is an estimate to check against photos. The North Plaza (concrete paving, a performance
 * stage, lighted shade canopies, seating) is from the EOSS facility page. Footprint: OpenStreetMap.
 */
export function buildMemorialUnion({ lm, heightAt }: LandmarkContext): LandmarkBuild {
  const S = LANDMARK_SHAPES.memorialUnion;
  const ox = lm.x, oz = lm.z;
  const kit = new LandmarkKit();
  const poly = offsetPoly(S.footprint, ox, oz);
  const g = groundRange(heightAt, poly);
  const base = g.min - 0.1;

  // Two storeys above the plaza (the lower level opens onto the sunken courtyard)
  polyBuilding(kit, poly, base, 11, {
    wall: 'brick', wallColor: C.MU_BRICK, floorH: 5.5, glazing: 'punched', winH: 3.0, winW: 2.4, bayW: 4.2,
    groundGlass: true,
    bands: { surface: 'concrete', color: C.MU_PRECAST, h: 0.9 },
    parapet: { surface: 'concrete', color: C.MU_PRECAST, h: 1.0 },
    seed: 21,
  });
  // Deep shade overhang on the long south and west faces (desert-modern)
  for (const e of polyEdges(poly)) {
    if (e.len < 12 || !(e.nz > 0.6 || e.nx < -0.6)) continue;
    kit.s('concrete').box(e.len, 0.5, 3.2, e.mx + e.nx * 1.6, base + 5.2, e.mz + e.nz * 1.6, C.MU_PRECAST, { rotY: e.rotY });
    for (let t = -e.len / 2 + 2; t <= e.len / 2 - 2; t += 6) {
      kit.s('concrete').box(0.45, 5.2, 0.45, e.mx + e.ux * t + e.nx * 3.0, base, e.mz + e.uz * t + e.nz * 3.0, C.MU_PRECAST, { rotY: e.rotY });
    }
  }
  // Rooftop mechanical screens
  kit.s('metal').box(16, 2.6, 10, ox + 8, base + 11, oz + 10, C.PANEL_METAL);
  kit.s('metal').box(10, 2.2, 8, ox - 16, base + 11, oz - 20, C.PANEL_METAL);

  // Rain-garden courtyard on the west notch (OSM: x -33.6..-20.4, z -23.2..-3.5)
  const cy = heightAt(ox - 27, oz - 13);
  kit.s('granite').box(12, 0.15, 19, ox - 27, cy - 0.05, oz - 13.3, C.DG_PATH);
  kit.s('rocky').box(4, 0.4, 14, ox - 27.5, cy, oz - 13.3, C.BUTTE_ROCK_CUT);

  // North Plaza: concrete paving, a performance stage, lighted shade canopies and seating
  const pz = oz - 60, px = ox + 6;
  const py = heightAt(px, pz);
  kit.s('pavers').box(76, 0.18, 30, px, py - 0.02, pz, C.CONCRETE_PAVING);
  kit.s('concrete').box(14, 0.9, 7, px - 26, py, pz - 6, C.MU_PRECAST); // stage
  kit.s('metal').box(15, 0.25, 8, px - 26, py + 5.4, pz - 6, C.HAYDEN_CANOPY);
  for (const [dx, dz] of [[-6.8, -3.6], [6.8, -3.6], [-6.8, 3.6], [6.8, 3.6]]) kit.s('metal').cylinder(0.12, 0.12, 4.5, px - 26 + dx, py + 3.15, pz - 6 + dz, C.LAMP_POLE, { segments: 8 });
  for (let i = 0; i < 4; i++) {
    // tilted fabric shade canopies on steel masts, with lights under them
    const sx = px - 6 + i * 13, sz = pz + (i % 2 ? 3 : -3);
    kit.s('stucco').box(11, 0.12, 8, sx, py + 5.2, sz, C.SHADE_FABRIC, { rotZ: (i % 2 ? 1 : -1) * 0.12, rotX: 0.08 });
    for (const [dx, dz] of [[-4.8, -3.4], [4.8, 3.4]]) kit.s('metal').cylinder(0.14, 0.16, 5.6, sx + dx, py + 2.8, sz + dz, C.LAMP_POLE, { segments: 8 });
    kit.glow(9, 0.06, 0.2, sx, py + 5.0, sz, C.SHADE_FABRIC);
    // seating: tables and benches
    for (const [dx, dz] of [[-2.5, 0], [2.5, 0]]) {
      kit.s('metal').cylinder(0.6, 0.6, 0.08, sx + dx, py + 0.75, sz + dz, C.PANEL_DARK, { segments: 12 });
      kit.s('metal').cylinder(0.06, 0.06, 0.75, sx + dx, py + 0.37, sz + dz, C.PANEL_DARK, { segments: 6 });
      kit.s('concrete').box(1.8, 0.45, 0.45, sx + dx, py, sz + dz + 1.2, C.MU_PRECAST);
    }
  }
  // Maroon-and-gold entry banners on the north face
  for (const dx of [-12, 12]) {
    kit.s('plain').box(1.2, 4.5, 0.08, ox + dx, base + 5.8, oz - 44.2, C.SEAT_MAROON);
    kit.s('plain').box(1.2, 0.35, 0.09, ox + dx, base + 9.95, oz - 44.2, C.SEAT_GOLD);
  }

  const fps: Poly[] = [poly, rectPoly(px - 26, pz - 6, 14, 7)];
  return { id: lm.id, group: kit.build('memorialUnion'), footprints: fps };
}
