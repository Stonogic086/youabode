import { HOUSE_CATALOG } from '../../house/catalog.ts'
import type { FlooringMaterial, WallStyle } from '../../house/types.ts'

/** Floor tint plus an extremely faint pattern line colour. */
export interface FlooringSwatch { fill: string; pattern: string }

/**
 * The single colour palette for Canvas2D (floorplan + furniture vectors).
 * Canvas code must never hard-code a colour: read it from one of these presets.
 */
export interface CanvasThemeTokens {
  id: 'light-paper' | 'dark-blueprint' | 'l3-print'
  // Grid & structure
  canvasBg: string
  gridMajor: string
  gridMinor: string
  showGrid: boolean
  showFacing: boolean
  wallSolid: string
  wallGlass: string
  wallRailing: string
  wallVirtual: string
  wallWidthScale: number
  openingDoor: string
  openingWindow: string
  openingGapFill: string
  // Floors & wall styles
  flooring: Readonly<Record<FlooringMaterial, FlooringSwatch>>
  floorUnassigned: string
  wallStyle: Readonly<Record<WallStyle, string>>
  wallConcreteDot: string
  wallGoldHighlight: string
  wallBrickMortar: string
  // Structural holes (pillar / lightwell)
  pillarFill: string
  pillarHatch: string
  lightwellFill: string
  lightwellGrid: string
  structuralHoleLabel: string
  // Labels
  roomLabel: string
  roomSubLabel: string
  labelHalo: string
  // Furniture (warm paper wash)
  furnStroke: string
  furnStrokeMuted: string
  furnWood: string
  furnPianoBody: string
  furnPianoLid: string
  furnPianoDetail: string
  furnFabric: string
  furnBedding: string
  furnPillow: string
  furnCeramic: string
  furnGlass: string
  furnAppliance: string
  furnPlantLeaf: string
  furnPlantPot: string
  furnFacingIndicator: string
  furnInvalidStroke: string
  furnInvalidFill: string
  furnFallbackFill: string
  furnLabel: string
  // Overlays
  selection: string
  selectionFill: string
  previewOk: string
  previewOkFill: string
  previewBad: string
  previewBadFill: string
  // Live agent
  avatarFill: string
  avatarInk: string
  avatarRing: string
  bubbleFill: string
  bubbleStroke: string
  bubbleInk: string
  ringSleep: string
  ringDnd: string
  ringWake: string
  // Fixed corner marks
  compassInk: string
  scaleInk: string
  scaleFill: string
}

const catalogWallColors = Object.fromEntries(
  Object.entries(HOUSE_CATALOG.wallStyles).map(([style, entry]) => [style, entry.color]),
) as Record<WallStyle, string>

export const LIGHT_PAPER_TOKENS: CanvasThemeTokens = {
  id: 'light-paper',
  canvasBg: '#faf7f2',
  gridMajor: 'rgba(120, 113, 108, 0.22)',
  gridMinor: 'rgba(120, 113, 108, 0.10)',
  showGrid: true,
  showFacing: true,
  wallSolid: '#292524',
  wallGlass: '#5b9bd5',
  wallRailing: '#8d6e63',
  wallVirtual: '#a8a29e',
  wallWidthScale: 1,
  openingDoor: '#7c5c3e',
  openingWindow: '#3b82a6',
  openingGapFill: '#faf7f2',
  flooring: {
    wood_oak: { fill: '#f3e5cf', pattern: 'rgba(124, 92, 62, 0.10)' },
    wood_dark: { fill: '#dfd0bc', pattern: 'rgba(87, 63, 42, 0.12)' },
    tile_white: { fill: '#f5f5f4', pattern: 'rgba(120, 113, 108, 0.14)' },
    tile_gray: { fill: '#e7e5e4', pattern: 'rgba(87, 83, 78, 0.14)' },
    concrete_floor: { fill: '#e2e4e6', pattern: 'rgba(87, 83, 78, 0.12)' },
    tatami: { fill: '#ebe9d3', pattern: 'rgba(107, 112, 64, 0.16)' },
    carpet: { fill: '#ece3df', pattern: 'rgba(120, 90, 80, 0.16)' },
  },
  floorUnassigned: '#fffdf9',
  wallStyle: catalogWallColors,
  wallConcreteDot: 'rgba(87, 83, 78, 0.45)',
  wallGoldHighlight: '#fff4b8',
  wallBrickMortar: 'rgba(250, 247, 242, 0.85)',
  pillarFill: '#e7e2da',
  pillarHatch: 'rgba(87, 83, 78, 0.28)',
  lightwellFill: 'rgba(224, 242, 254, 0.42)',
  lightwellGrid: 'rgba(59, 130, 166, 0.36)',
  structuralHoleLabel: '#78716c',
  roomLabel: '#57534e',
  roomSubLabel: '#78716c',
  labelHalo: 'rgba(250, 247, 242, 0.92)',
  furnStroke: '#292524',
  furnStrokeMuted: '#78716c',
  furnWood: '#e8d5b7',
  furnPianoBody: '#1c1917',
  furnPianoLid: '#2e2a27',
  furnPianoDetail: '#c8a86b',
  furnFabric: '#dce4df',
  furnBedding: '#efe9dd',
  furnPillow: '#ffffff',
  furnCeramic: '#f4f8fb',
  furnGlass: '#e3f1f6',
  furnAppliance: '#e7e5e4',
  furnPlantLeaf: '#86a789',
  furnPlantPot: '#c98a63',
  furnFacingIndicator: '#d97706',
  furnInvalidStroke: '#c94a4a',
  furnInvalidFill: 'rgba(201, 74, 74, 0.16)',
  furnFallbackFill: '#f1ece4',
  furnLabel: '#292524',
  selection: '#d9783f',
  selectionFill: 'rgba(217, 120, 63, 0.09)',
  previewOk: '#4d7c5b',
  previewOkFill: 'rgba(77, 124, 91, 0.16)',
  previewBad: '#c94a4a',
  previewBadFill: 'rgba(201, 74, 74, 0.16)',
  avatarFill: '#d9783f',
  avatarInk: '#fffdf9',
  avatarRing: '#fffdf9',
  bubbleFill: 'rgba(255, 253, 249, 0.96)',
  bubbleStroke: 'rgba(41, 37, 36, 0.14)',
  bubbleInk: '#292524',
  ringSleep: '#3b5998',
  ringDnd: '#b45309',
  ringWake: '#d97706',
  compassInk: '#57534e',
  scaleInk: '#57534e',
  scaleFill: 'rgba(120, 113, 108, 0.10)',
}

export const DARK_BLUEPRINT_TOKENS: CanvasThemeTokens = {
  ...LIGHT_PAPER_TOKENS,
  id: 'dark-blueprint',
  canvasBg: '#0f1d33',
  gridMajor: 'rgba(224, 242, 254, 0.20)',
  gridMinor: 'rgba(224, 242, 254, 0.08)',
  wallSolid: '#e0f2fe',
  wallGlass: '#7dd3fc',
  wallRailing: '#bfa69a',
  wallVirtual: 'rgba(224, 242, 254, 0.45)',
  openingDoor: '#fcd9b6',
  openingWindow: '#7dd3fc',
  openingGapFill: '#0f1d33',
  flooring: {
    wood_oak: { fill: 'rgba(243, 229, 207, 0.10)', pattern: 'rgba(224, 242, 254, 0.08)' },
    wood_dark: { fill: 'rgba(223, 208, 188, 0.14)', pattern: 'rgba(224, 242, 254, 0.08)' },
    tile_white: { fill: 'rgba(245, 245, 244, 0.08)', pattern: 'rgba(224, 242, 254, 0.10)' },
    tile_gray: { fill: 'rgba(231, 229, 228, 0.12)', pattern: 'rgba(224, 242, 254, 0.10)' },
    concrete_floor: { fill: 'rgba(226, 228, 230, 0.10)', pattern: 'rgba(224, 242, 254, 0.08)' },
    tatami: { fill: 'rgba(235, 233, 211, 0.12)', pattern: 'rgba(224, 242, 254, 0.10)' },
    carpet: { fill: 'rgba(236, 227, 223, 0.12)', pattern: 'rgba(224, 242, 254, 0.10)' },
  },
  floorUnassigned: 'rgba(224, 242, 254, 0.04)',
  wallBrickMortar: 'rgba(15, 29, 51, 0.85)',
  pillarFill: 'rgba(148, 163, 184, 0.22)',
  pillarHatch: 'rgba(224, 242, 254, 0.30)',
  lightwellFill: 'rgba(125, 211, 252, 0.14)',
  lightwellGrid: 'rgba(125, 211, 252, 0.42)',
  structuralHoleLabel: '#93c5fd',
  roomLabel: '#e0f2fe',
  roomSubLabel: '#7fa6c4',
  labelHalo: 'rgba(15, 29, 51, 0.9)',
  furnStroke: '#e0f2fe',
  furnStrokeMuted: '#7fa6c4',
  furnWood: 'rgba(232, 213, 183, 0.22)',
  furnPianoBody: '#111827',
  furnPianoLid: '#1f2937',
  furnPianoDetail: '#9ca3af',
  furnFabric: 'rgba(220, 228, 223, 0.20)',
  furnBedding: 'rgba(239, 233, 221, 0.18)',
  furnPillow: 'rgba(255, 255, 255, 0.30)',
  furnCeramic: 'rgba(244, 248, 251, 0.22)',
  furnGlass: 'rgba(125, 211, 252, 0.20)',
  furnAppliance: 'rgba(231, 229, 228, 0.18)',
  furnPlantLeaf: '#9fd3a8',
  furnPlantPot: '#e2a27a',
  furnFacingIndicator: '#fbbf24',
  furnFallbackFill: 'rgba(224, 242, 254, 0.08)',
  furnLabel: '#e0f2fe',
  selection: '#f0a46c',
  selectionFill: 'rgba(240, 164, 108, 0.12)',
  avatarFill: '#f0a46c',
  avatarInk: '#0f1d33',
  avatarRing: '#0f1d33',
  bubbleFill: 'rgba(19, 36, 63, 0.96)',
  bubbleStroke: 'rgba(224, 242, 254, 0.22)',
  bubbleInk: '#e0f2fe',
  ringSleep: '#93b4f5',
  ringDnd: '#f59e0b',
  ringWake: '#fbbf24',
  compassInk: '#bae6fd',
  scaleInk: '#bae6fd',
  scaleFill: 'rgba(224, 242, 254, 0.10)',
}

/** High-contrast print: pure white paper, bold black walls, no grid, no facing marks. */
export const L3_PRINT_TOKENS: CanvasThemeTokens = {
  ...LIGHT_PAPER_TOKENS,
  id: 'l3-print',
  canvasBg: '#ffffff',
  showGrid: false,
  showFacing: false,
  wallSolid: '#111827',
  wallWidthScale: 1.35,
  openingGapFill: '#ffffff',
  floorUnassigned: '#ffffff',
  pillarFill: '#e5e7eb',
  pillarHatch: 'rgba(17, 24, 39, 0.32)',
  lightwellFill: '#f0f9ff',
  lightwellGrid: 'rgba(55, 65, 81, 0.34)',
  structuralHoleLabel: '#4b5563',
  labelHalo: 'rgba(255, 255, 255, 0.94)',
  roomLabel: '#111827',
  roomSubLabel: '#374151',
  furnStroke: '#111827',
  furnLabel: '#111827',
  compassInk: '#111827',
  scaleInk: '#111827',
}

export const CANVAS_THEMES = {
  'light-paper': LIGHT_PAPER_TOKENS,
  'dark-blueprint': DARK_BLUEPRINT_TOKENS,
  'l3-print': L3_PRINT_TOKENS,
} as const satisfies Record<CanvasThemeTokens['id'], CanvasThemeTokens>
