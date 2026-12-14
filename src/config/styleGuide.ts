/**
 * Single source of truth for every color and light in ASU Simulator.
 * PALETTE is the ASU Tempe palette from the build spec. EXTENDED holds the few
 * functional colors the spec does not name (asphalt, glass, water, Sparky's
 * skin...). Nothing else in the codebase may hard-code a color.
 */
export const PALETTE = {
  SANDSTONE_BASE: '#D8C3A5',
  TERRACOTTA_BRICK: '#B85D43',
  ADOBE_STUCCO: '#E6D5B8',
  GAMMAGE_ROSE: '#D49B8C',
  CONCRETE_WALK: '#CFC8BC',
  PALM_WALK_PAVER: '#C29B7B',
  DESERT_GRAVEL: '#C9B296',
  CAMPUS_LAWN: '#6F8F5A',
  PALM_FROND: '#4E6E46',
  PALM_TRUNK: '#7A6351',
  ASU_MAROON: '#8C1D40',
  ASU_GOLD: '#FFC627',
  ARCADE_SHADOW: '#6B5B4E',
} as const;

export const EXTENDED = {
  ASPHALT: '#7D7670',
  WHITE_TRIM: '#F2ECE2',
  GLASS: '#8D98A2',
  GLASS_DARK: '#454E57',
  WINDOW_GLOW: '#FFD58A',
  WATER: '#5FA8B8',
  WATER_FOAM: '#E8F4F2',
  LAMP_GLOW: '#FFE2A8',
  SAGUARO: '#5E7D4A',
  PALO_VERDE_BARK: '#8FA35A',
  PALO_VERDE_LEAF: '#A3B565',
  SPARKY_SKIN: '#A3203F',
  SPARKY_DARK: '#3A1420',
  EYE_WHITE: '#FAF6EE',
  SHADOW_BLOB: '#000000',
  STUDIO_FLOOR: '#C9B296',
  MAP_BG: '#1A1D24',
} as const;

export const MATERIAL = { roughness: 0.92, metalness: 0.0 } as const;

export type PresetId = 'NOON' | 'GOLDEN_HOUR' | 'DUSK' | 'NIGHT';

export interface LightingPreset {
  id: PresetId;
  label: string;
  skyTop: string;
  skyHorizon: string;
  fog: string;
  fogNear: number;
  fogFar: number;
  sunColor: string;
  sunIntensity: number;
  /** degrees above horizon */
  sunElevation: number;
  /** degrees, 0 = north, 90 = east, 270 = west */
  sunAzimuth: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  /** 0..1, drives windows, lamps, the Gold "A" and Hayden pavilion glow */
  night: number;
  exposure: number;
}

export const LIGHTING: Record<PresetId, LightingPreset> = {
  NOON: {
    id: 'NOON', label: 'Noon',
    skyTop: '#87BBE6', skyHorizon: '#D8E8F2', fog: '#D8E8F2', fogNear: 600, fogFar: 2600,
    sunColor: '#FFF6E5', sunIntensity: 2.6, sunElevation: 72, sunAzimuth: 170,
    hemiSky: '#D8E8F2', hemiGround: PALETTE.DESERT_GRAVEL, hemiIntensity: 1.1, night: 0, exposure: 1.0,
  },
  GOLDEN_HOUR: {
    id: 'GOLDEN_HOUR', label: 'Golden',
    skyTop: '#4A6FA5', skyHorizon: '#E89D5E', fog: '#E3A06A', fogNear: 450, fogFar: 2200,
    sunColor: '#FFC07A', sunIntensity: 2.4, sunElevation: 14, sunAzimuth: 255,
    hemiSky: '#F2C08F', hemiGround: PALETTE.ARCADE_SHADOW, hemiIntensity: 0.9, night: 0.05, exposure: 1.0,
  },
  DUSK: {
    id: 'DUSK', label: 'Dusk',
    skyTop: '#2C2A4A', skyHorizon: '#D96B52', fog: '#9A5A5C', fogNear: 350, fogFar: 1900,
    sunColor: '#F08A6A', sunIntensity: 1.1, sunElevation: 4, sunAzimuth: 262,
    hemiSky: '#8A6C8F', hemiGround: '#3A2E3A', hemiIntensity: 0.75, night: 0.65, exposure: 1.05,
  },
  NIGHT: {
    id: 'NIGHT', label: 'Night',
    skyTop: '#111528', skyHorizon: '#232A48', fog: '#1A2038', fogNear: 250, fogFar: 1600,
    sunColor: '#9FB0E0', sunIntensity: 0.35, sunElevation: 38, sunAzimuth: 120,
    hemiSky: '#3A4570', hemiGround: '#141826', hemiIntensity: 0.55, night: 1, exposure: 1.15,
  },
};

export const PRESET_ORDER: PresetId[] = ['NOON', 'GOLDEN_HOUR', 'DUSK', 'NIGHT'];
export const DEFAULT_PRESET: PresetId = 'GOLDEN_HOUR';

/** Building category -> facade color. */
export const BUILDING_COLORS = {
  generic: PALETTE.SANDSTONE_BASE,
  brick: PALETTE.TERRACOTTA_BRICK,
  stucco: PALETTE.ADOBE_STUCCO,
  roof: PALETTE.ARCADE_SHADOW,
} as const;

export const JERSEY_COLORS = {
  Maroon: PALETTE.ASU_MAROON,
  Gold: PALETTE.ASU_GOLD,
  White: EXTENDED.WHITE_TRIM,
  Black: EXTENDED.SPARKY_DARK,
} as const;
export type JerseyColor = keyof typeof JERSEY_COLORS;
