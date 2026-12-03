import { afterEach, describe, expect, it, vi } from 'vitest'
import { HOUSE_CATALOG } from '../src/house/catalog.ts'
import { createEmptyBlueprint } from '../src/house/templates.ts'
import type { Blueprint, Opening, ScheduleSlot } from '../src/house/types.ts'
import { renderFloorplan, type FloorplanRoom } from '../src/house-web/canvas/floorplan-renderer.ts'
import { CANVAS_THEMES, LIGHT_PAPER_TOKENS } from '../src/house-web/design/theme-tokens.ts'
import { buildL3ExportLayout, exportL3Png } from '../src/house-web/core/l3-export-layout.ts'
import { worldToScreen } from '../src/house-web/core/editor-viewport.ts'
import {
  HOUSE_SCHEDULE_DAYS, minutesFromStartTime, scheduleSlotAt, sortScheduleSlots, validateSchedule, willFlipDndNow,
} from '../src/house-web/core/schedule-validator.ts'

function slot(slotId: string, startTime: string, input: Partial<ScheduleSlot> = {}): ScheduleSlot {
  return {
    slotId, startTime, activity: '阅读', roomId: null, roomName: null, anchorId: null, anchorName: null,
    dnd: false, isSleep: false, deletable: true, statusText: null, days: [...HOUSE_SCHEDULE_DAYS], locationMode: 'indoor',
    idleEnterMinutes: 5, forceEnterMinutes: 15, ...input,
  }
}

const awake = slot('awake', '08:00', { dnd: true })
const sleep = slot('sleep', '23:30', { dnd: true, isSleep: true, deletable: false })

describe('House B1c shared schedule policy', () => {
  it('rejects a gap equal to force, including across midnight, and allows force plus one', () => {
    const late = { ...sleep, startTime: '23:50' }
    const equal = { ...awake, startTime: '00:05' }
    expect(validateSchedule([equal, late]).issues).toContainEqual(expect.objectContaining({
      code: 'slot_gap', slotId: 'sleep', relatedSlotId: 'awake', gapMinutes: 15, forceEnterMinutes: 15,
    }))
    expect(validateSchedule([{ ...equal, startTime: '00:06' }, late]).ok).toBe(true)
    const sameDay = { ...sleep, startTime: '08:15' }
    expect(validateSchedule([awake, sameDay]).issues).toContainEqual(expect.objectContaining({ code: 'slot_gap', slotId: 'awake' }))
    expect(validateSchedule([awake, { ...sameDay, startTime: '08:16' }]).ok).toBe(true)
  })

  it('protects the original main sleep, permits DND awake activities, and enforces text and time bounds', () => {
    expect(validateSchedule([awake, sleep]).ok).toBe(true)
    expect(validateSchedule([awake, { ...sleep, slotId: 'replacement' }], [awake, sleep]).issues)
      .toContainEqual(expect.objectContaining({ code: 'main_sleep_removed', slotId: 'sleep' }))
    const invalid = validateSchedule([{ ...awake, isSleep: true, idleEnterMinutes: 16 }, {
      ...sleep, activity: '一二三四五六', startTime: '24:00', dnd: false, statusText: '字'.repeat(81),
    }])
    expect(invalid.issues.map(issue => issue.code)).toEqual(expect.arrayContaining([
      'main_sleep_locked', 'no_awake_slot', 'idle_exceeds_force', 'invalid_start_time', 'activity_length', 'status_length',
    ]))
    expect(validateSchedule([{ ...awake, startTime: sleep.startTime }, sleep]).issues.map(issue => issue.code))
      .toContain('duplicate_start_time')
    expect(validateSchedule([sleep, awake]).issues.map(issue => issue.code)).toContain('start_time_order')
    expect(sortScheduleSlots([sleep, awake])).toEqual([awake, sleep])
    expect(minutesFromStartTime('23:59')).toBe(1439)
    expect(minutesFromStartTime('8:00')).toBeNaN()
  })

  it('requires DND for a secondary sleep slot and keeps the dedicated main sleep error', () => {
    const nap = slot('nap', '14:00', { isSleep: true })
    expect(validateSchedule([awake, nap, sleep]).issues).toEqual([
      { code: 'sleep_requires_dnd', slotId: 'nap', message: '属于睡眠的时段必须开启免打扰' },
    ])
    expect(validateSchedule([awake, { ...nap, dnd: true }, sleep]).ok).toBe(true)
    expect(validateSchedule([awake, { ...sleep, dnd: false }]).issues.map(issue => issue.code)).toEqual(['main_sleep_locked'])
  })

  it('compares actual DND across midnight and leaves temporary wake state on unrelated edits', () => {
    const midnight = new Date(2026, 11, 1, 0, 30)
    expect(scheduleSlotAt([awake, sleep], midnight)).toBe(sleep)
    expect(willFlipDndNow(false, [awake, sleep], midnight)).toBe(true)
    expect(willFlipDndNow(true, [awake, sleep], midnight)).toBe(false)
    expect(willFlipDndNow(false, [{ ...awake, activity: '做饭' }, sleep], midnight, [awake, sleep])).toBe(false)
    expect(willFlipDndNow(false, [awake, { ...sleep, idleEnterMinutes: 6 }], midnight, [awake, sleep])).toBe(false)
    expect(willFlipDndNow(false, [awake, { ...sleep, roomId: 'r_bedroom' }], midnight, [awake, sleep])).toBe(true)
    const daytime = new Date(2026, 11, 1, 13, 30)
    expect(willFlipDndNow(true, [{ ...awake, dnd: false }, sleep], daytime, [awake, sleep])).toBe(true)
  })
})

function drawing(): Blueprint {
  const blueprint = createEmptyBlueprint('2026-12-01T00:00:00+08:00')
  const floor = {
    ...blueprint.floors[0], rugs: ['hidden floor annotation'],
    edges: [
      { id: 'north', axis: 'h', x: -4, y: 2, span: 12, kind: 'solid_wall' },
      { id: 'south', axis: 'h', x: -4, y: 10, span: 12, kind: 'solid_wall' },
      { id: 'west', axis: 'v', x: -4, y: 2, span: 8, kind: 'solid_wall' },
      { id: 'east', axis: 'v', x: 8, y: 2, span: 8, kind: 'solid_wall' },
    ] as Blueprint['floors'][0]['edges'],
    roomSeeds: [
      { id: 'r1', seedCell: { x: 0, y: 4 }, name: '书房', type: 'study', wallStyle: 'war_brick', note: 'private annotation' },
    ] as Blueprint['floors'][0]['roomSeeds'],
    entities: [
      { id: 'e1', catalogId: 'desk_wood', name: '书桌', parentId: 'r1', rotation: 0, x: 0, y: 4, note: 'private note' },
      { id: 'e2', catalogId: 'desk_wood', name: '隐形书桌', parentId: 'r1', rotation: 0, hidden: true, x: 2, y: 4 },
      { id: 'e3', catalogId: 'vase_flower', name: '隐藏父件子物', parentId: 'e2', rotation: 0, localX: 0, localY: 0 },
    ] as Blueprint['floors'][0]['entities'],
  }
  return { ...blueprint, floors: [floor] }
}

describe('House B1c L3 geometry and Canvas output', () => {
  it('crops the house with uniform border and gives a true 1m scale and nonwhite wall label', () => {
    const source = drawing()
    const layout = buildL3ExportLayout(source, { pixelsPerGrid: 24 })!
    expect(buildL3ExportLayout(createEmptyBlueprint())).toBeNull()
    expect(layout.bounds).toEqual({ minX: -4, minY: 2, maxX: 8, maxY: 10 })
    const topLeft = worldToScreen({ x: -4, y: 2 }, layout.viewport)
    const bottomRight = worldToScreen({ x: 8, y: 10 }, layout.viewport)
    expect(topLeft.x).toBe(topLeft.y)
    expect(layout.size.width - bottomRight.x).toBe(topLeft.x)
    expect(layout.size.height - bottomRight.y).toBe(topLeft.y)
    expect(layout.scaleGrid.side).toBe(48)
    expect(layout.scaleGrid.topLabel.at.y).toBeLessThan(layout.scaleGrid.topLeft.y)
    expect(layout.scaleGrid.rightLabel.at.x).toBeGreaterThan(layout.scaleGrid.topLeft.x + layout.scaleGrid.side)
    expect(layout.north.at.x).toBeLessThan(layout.scaleGrid.topLeft.x)
    expect(layout.wallMaterialLabels).toEqual([{ roomId: 'r1', text: `(${HOUSE_CATALOG.wallStyles.war_brick.label})` }])
    const serialized = JSON.stringify(layout.blueprint)
    expect(serialized).not.toMatch(/rugs|private|隐形书桌|隐藏父件子物/)
    expect(source.floors[0].roomSeeds[0]!.note).toBe('private annotation')
  })

  it('requests real PNG bytes from Canvas after handing the sanitized layout to the shared renderer', async () => {
    const layout = buildL3ExportLayout(drawing())!
    const ctx = {} as CanvasRenderingContext2D
    const png = new Blob(['image data'], { type: 'image/png' })
    const canvas = {
      width: 0, height: 0, getContext: vi.fn(() => ctx),
      toBlob: vi.fn((cb: BlobCallback) => cb(png)),
    }
    const render = vi.fn()
    await expect(exportL3Png(canvas as unknown as HTMLCanvasElement, layout, render)).resolves.toBe(png)
    expect(canvas).toMatchObject(layout.size)
    expect(canvas.getContext).toHaveBeenCalledWith('2d')
    expect(render).toHaveBeenCalledWith(ctx, layout)
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/png')
  })
})

function traceStructure(floor: Blueprint['floors'][0], rooms: FloorplanRoom[], tokens = LIGHT_PAPER_TOKENS) {
  type Coordinates = [number, number, number, number]
  const fills: Array<{ color: string; rect: Coordinates }> = []
  const strokes: Array<{ color: string; width: number; cap: string; line: Coordinates }> = []
  let pen: [number, number] = [0, 0]
  let lines: Coordinates[] = []
  vi.stubGlobal('Path2D', class { rect() {} })
  const ctx = {
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt',
    fillRect(...rect: Coordinates) { fills.push({ color: this.fillStyle, rect }) },
    beginPath() { lines = [] },
    moveTo(x: number, y: number) { pen = [x, y] },
    lineTo(x: number, y: number) { lines.push([...pen, x, y]); pen = [x, y] },
    stroke() { for (const line of lines) strokes.push({ color: this.strokeStyle, width: this.lineWidth, cap: this.lineCap, line }) },
    save() {}, restore() {}, fill() {}, setLineDash() {}, arc() {}, fillText() {}, strokeText() {},
  }
  renderFloorplan(ctx as unknown as CanvasRenderingContext2D, {
    floor, rooms, tokens, mode: 'l3-export', cornerMarks: false, width: 200, height: 200,
    viewport: { scale: 20, offset: { x: 0, y: 0 } },
  })
  return { fills, strokes }
}

describe('Canvas wall cuts and sliding glass doors', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('cuts paint and texture on both faces and keeps solid walls flush at openings and joined at corners', () => {
    const floor = createEmptyBlueprint().floors[0]
    floor.edges = [
      { id: 'shared', kind: 'solid_wall', axis: 'h', x: 0, y: 1, span: 9 },
      { id: 'west', kind: 'solid_wall', axis: 'v', x: 0, y: 0, span: 9 },
      { id: 'south', kind: 'solid_wall', axis: 'h', x: 0, y: 9, span: 1 },
    ]
    floor.openings = [
      { id: 'sliding', kind: 'open_arch', axis: 'h', x: 1, y: 1, span: 4 },
      { id: 'door', kind: 'door', axis: 'h', x: 6, y: 1, span: 2 },
      { id: 'window', kind: 'window', axis: 'v', x: 0, y: 1, span: 2 },
      { id: 'full', kind: 'floor_window', axis: 'v', x: 0, y: 4, span: 2 },
      { id: 'entrance', kind: 'main_entrance', axis: 'v', x: 0, y: 7, span: 1 },
    ]
    const row = (y: number) => Array.from({ length: 9 }, (_, x) => ({ x, y }))
    const rooms: FloorplanRoom[] = [
      { id: 'north', name: '北', type: 'other', wallStyle: 'gold', flooring: null, cells: row(0) },
      { id: 'south', name: '南', type: 'other', wallStyle: 'gold', flooring: null, cells: Array.from({ length: 8 }, (_, i) => row(i + 1)).flat() },
    ]
    const t = LIGHT_PAPER_TOKENS
    const { fills, strokes } = traceStructure(floor, rooms, t)
    const bands = fills.filter(f => f.color === t.wallStyle.gold).map(f => f.rect)
    const expected = [
      ...[0, 100, 160].flatMap(x => [[x, 16, 20, 4], [x, 20, 20, 4]]),
      ...[0, 60, 120, 160].map(y => [0, y, 4, 20]), [0, 176, 20, 4],
    ]
    expect(bands).toHaveLength(expected.length)
    expect(bands).toEqual(expect.arrayContaining(expected))
    const texture = strokes.filter(s => s.color === t.wallGoldHighlight)
    expect(texture).toHaveLength(expected.length * 2)
    for (const { line: [x1, y1, x2, y2] } of texture) {
      expect(bands.some(([x, y, w, h]) => x1 >= x && x2 <= x + w && y1 >= y && y2 <= y + h)).toBe(true)
    }
    const walls = strokes.filter(s => s.color === t.wallSolid && s.width === 4)
    expect(walls.every(s => s.cap === 'butt')).toBe(true)
    expect(walls.map(s => s.line)).toEqual([
      [-2, 20, 20, 20], [100, 20, 120, 20], [160, 20, 182, 20],
      [0, -2, 0, 20], [0, 60, 0, 80], [0, 120, 0, 140], [0, 160, 0, 182],
      [-2, 180, 22, 180],
    ])
  })

  it.each([
    ['light-paper', 'h', 4], ['dark-blueprint', 'v', 4], ['l3-print', 'v', 2],
  ] as const)('draws framed, overlapping glass panels in %s on axis %s for span %i', (theme, axis, span) => {
    const floor = createEmptyBlueprint().floors[0]
    const door: Opening = { id: 'slide', kind: 'open_arch', x: 0, y: 0, axis, span }
    floor.openings = [door]
    const t = CANVAS_THEMES[theme]
    const { fills, strokes } = traceStructure(floor, [], t)
    const w = 4 * t.wallWidthScale, length = 20 * span
    const point = (u: number, v: number) => axis === 'h' ? [u, v] : [v, u]
    const segment = (u1: number, v1: number, u2: number, v2: number) => [...point(u1, v1), ...point(u2, v2)]
    expect(fills).toContainEqual({ color: t.furnGlass, rect: [...point(0, -w / 2), ...point(length, w)] })
    const frame = strokes.filter(s => s.color === t.wallSolid).map(s => s.line)
    expect(frame).toEqual(expect.arrayContaining([
      segment(0, -w / 2, 0, w / 2), segment(length, -w / 2, length, w / 2),
      segment(0, -w / 2, length, -w / 2), segment(0, w / 2, length, w / 2),
      segment(length * 0.55, -w * 0.42, length * 0.55, 0), segment(length * 0.45, 0, length * 0.45, w * 0.42),
    ]))
    expect(strokes.filter(s => s.color === t.openingWindow && s.width === 1.8).map(s => s.line)).toEqual([
      segment(0, -w * 0.18, length * 0.55, -w * 0.18), segment(length * 0.45, w * 0.18, length, w * 0.18),
    ])
  })
})
