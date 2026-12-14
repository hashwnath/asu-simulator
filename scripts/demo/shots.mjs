// Demo shot list. Output runs at 24 fps; the sim steps a fixed 1/30 s per rendered frame (?step=1),
// so motion plays at 0.8x real time, a touch slower and smoother for a highlight reel.
// kinds: 'player' (Sparky driven by keys, game camera), 'orbit' (camera circles a point),
//        'dolly' (camera moves eye/look A -> B), 'rail' (finds a train, then holds a framed camera).
export const FPS = 24;
// on-screen text: one small lowercase place label per shot, bottom-left, no box (sizes in px on the 1080p cut)
export const LABEL_PX = 30, LABEL_X = 56, LABEL_Y = 52;
export const SHOTS = [
  { name: 'fly', seconds: 3.5, preset: 'GOLDEN_HOUR', kind: 'player', target: 'palmWalk', offset: [0, 0], facing: 0, fly: true, keys: [['KeyW', 0, 999], ['Space', 0, 14]],
    label: 'palm walk' },
  { name: 'palmwalk', seconds: 3.5, preset: 'GOLDEN_HOUR', kind: 'player', target: 'palmWalk', offset: [0, 70], facing: Math.PI, camYaw: Math.PI, run: true, keys: [['KeyS', 0, 999]],
    label: 'palm walk' },
  { name: 'oldmain', seconds: 3, preset: 'GOLDEN_HOUR', kind: 'orbit', target: 'oldMain', ahead: 35, radius: 70, height: 18, lookUp: 8, from: -0.5, to: -0.15,
    label: 'old main' },
  { name: 'lightrail', seconds: 3.5, preset: 'GOLDEN_HOUR', kind: 'rail', mode: 'light_rail', back: 40, up: 12,
    label: 'a line light rail' },
  { name: 'stadium', seconds: 3.5, preset: 'DUSK', kind: 'orbit', target: 'stadium', ahead: 60, radius: 170, height: 85, lookUp: 0, from: 0.2, to: 0.55, gameday: true,
    label: 'sun devil stadium' },
  { name: 'amountain', seconds: 2.5, preset: 'GOLDEN_HOUR', kind: 'dolly', eyeA: [-80, 200, -420], lookA: [-260, 60, -770], eyeB: [-205, 105, -640], lookB: [-258, 76, -752], fovA: 45, fovB: 40,
    label: 'a mountain' },
  { name: 'summit', seconds: 3, preset: 'GOLDEN_HOUR', kind: 'summit', at: [-243.6, -787.4], facing: 0.19, yawFrom: 0.19 + Math.PI - 0.5, yawTo: 0.19 + Math.PI + 0.2,
    label: 'a mountain' },
  { name: 'night', seconds: 3, preset: 'NIGHT', kind: 'orbit', target: 'oldMain', ahead: 0, centerOffset: [-20, 60], radius: 140, height: 48, lookUp: 8, from: 0.3, to: 0.6,
    label: 'old main, night' },
  // the closing shot: no title card, a slow push-out from Sparky on the summit looking north over campus at golden hour
  { name: 'ending', seconds: 2.5, preset: 'GOLDEN_HOUR', kind: 'pushout', at: [-243.6, -787.4], facing: 0.19,
    distA: 5, distB: 26, upA: 2.6, upB: 11, fovA: 50, fovB: 55, lookAhead: 520, lookDrop: 70,
    label: 'hashwnath.github.io/asu-simulator' },
];
