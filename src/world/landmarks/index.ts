import type { LandmarkId } from '../../config/landmarks';
import type { ResolvedLandmark } from '../buildings';
import { buildBiodesign } from './biodesign';
import type { LandmarkBuild, LandmarkContext } from './common';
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

export function buildLandmarks(landmarks: ResolvedLandmark[], heightAt: (x: number, z: number) => number): LandmarkBuild[] {
  return landmarks.map((lm) => LANDMARK_BUILDERS[lm.id]({ lm, heightAt }));
}

export type { LandmarkBuild, LandmarkContext } from './common';
