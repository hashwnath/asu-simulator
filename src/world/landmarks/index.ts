import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { LandmarkId } from '../../config/landmarks';
import type { ResolvedLandmark } from '../buildings';
import { buildBiodesign } from './biodesign';
import { materialFor, type LandmarkBuild, type LandmarkContext, type MergeChannel } from './common';
import { buildFulton } from './fulton';
import { buildGammage } from './gammage';
import { buildHayden } from './hayden';
import { buildMemorialUnion } from './memorialUnion';
import { buildOldMain } from './oldMain';
import { buildPalmWalk } from './palmWalk';
import { buildStadium } from './stadium';

export const LANDMARK_BUILDERS: Record<LandmarkId, (ctx: LandmarkContext) => LandmarkBuild> = {
  oldMain: buildOldMain,
  palmWalk: buildPalmWalk,
  hayden: buildHayden,
  memorialUnion: buildMemorialUnion,
  gammage: buildGammage,
  stadium: buildStadium,
  fulton: buildFulton,
  biodesign: buildBiodesign,
};

/**
 * Build every landmark, then merge each output channel (textured atlas, plain
 * vertex colour, glow, glass) across all of them: the eight hero landmarks cost
 * four draw calls for their static parts. The merged meshes hang off the first
 * build's group; animated or switchable parts (fountain water, palms, the "A")
 * stay in their own landmark's group.
 */
export function buildLandmarks(landmarks: ResolvedLandmark[], heightAt: (x: number, z: number) => number): LandmarkBuild[] {
  const builds = landmarks.map((lm) => LANDMARK_BUILDERS[lm.id]({ lm, heightAt }));
  if (builds.length) builds[0].group.add(mergeLandmarkSurfaces(builds.map((b) => b.group)));
  return builds;
}

const IDENTITY = new THREE.Matrix4();

/** Pull every mesh tagged with userData.lmSurface out of the groups and merge them per surface. */
export function mergeLandmarkSurfaces(groups: THREE.Group[]): THREE.Group {
  const bySurface = new Map<MergeChannel, THREE.Mesh[]>();
  for (const g of groups) {
    g.updateMatrixWorld(true);
    const found: THREE.Mesh[] = [];
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.lmSurface) found.push(o as THREE.Mesh); });
    for (const m of found) {
      const s = m.userData.lmSurface as MergeChannel;
      const list = bySurface.get(s) ?? [];
      list.push(m);
      bySurface.set(s, list);
    }
  }
  const out = new THREE.Group();
  out.name = 'landmarks:merged';
  for (const [surface, meshes] of bySurface) {
    const geos = meshes.map((m) => {
      const g = m.geometry.clone();
      if (!m.matrixWorld.equals(IDENTITY)) g.applyMatrix4(m.matrixWorld);
      return g;
    });
    const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
    if (geos.length > 1) geos.forEach((g) => g.dispose());
    if (!merged) continue; // attribute mismatch: leave the originals where they are
    for (const m of meshes) { m.removeFromParent(); m.geometry.dispose(); }
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, materialFor(surface));
    mesh.name = `landmarks:${surface}`;
    mesh.castShadow = surface !== 'window';
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  return out;
}

export type { LandmarkBuild, LandmarkContext } from './common';
