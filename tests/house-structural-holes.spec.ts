// @vitest-environment jsdom
import { createElement } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import { bakeHouse } from '../src/house/baker.js'
import { buildTopology } from '../src/house/baker-l2-topology.js'
import { createScene } from '../src/house/baker-scene.js'
import { floodFillRooms, STRUCTURAL_HOLE_MAX_GRIDS } from '../src/house/flood-fill.js'
import { renderHouseL3Png } from '../src/house/http-l3-png.js'
import { createEmptyBlueprint } from '../src/house/templates.js'
import type { Blueprint, Edge, EdgeKind, Floor, Opening, RoomSeed, RoomType, Segment } from '../src/house/types.js'
import { validateBlueprint } from '../src/house/validator.js'
import { buildFloorplanRooms, renderFloorplan } from '../src/house-web/canvas/floorplan-renderer.ts'
import type { HouseApiClient } from '../src/house-web/core/api-client.ts'
import { applyOpening, eraseOpening, updateOpening } from '../src/house-web/core/editor-openings.ts'
import { createEditorState, replaceEditorFloor } from '../src/house-web/core/editor-state.ts'
import { addWall, changeWallKind, COARSE_WALL_SNAP, DEFAULT_WALL_SNAP, FINE_WALL_SNAP } from '../src/house-web/core/editor-walls.ts'
import { LIGHT_PAPER_TOKENS } from '../src/house-web/design/theme-tokens.ts'
import { EditTopBar } from '../src/house-web/views/EditTopBar.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ts = '2026-12-07T18:00:00+08:00'

function rectEdges(prefix: string, x: number, y: number, w: number, h: number, kind: EdgeKind = 'solid_wall'): Edge[] {
  return [
    { id: `${prefix}_n`, axis: 'h', x, y, span: w, kind },
    { id: `${prefix}_s`, axis: 'h', x, y: y + h, span: w, kind },
    { id: `${prefix}_w`, axis: 'v', x, y, span: h, kind },
    { id: `${prefix}_e`, axis: 'v', x: x + w, y, span: h, kind },
  ]
}

function drawRect(floor: Floor, x: number, y: number, w: number, h: number, kind: EdgeKind = 'solid_wall'): Floor {
  const segs: Segment[] = [
    { axis: 'h', x, y, span: w },
    { axis: 'h', x, y: y + h, span: w },
    { axis: 'v', x, y, span: h },
    { axis: 'v', x: x + w, y, span: h },
  ]
  return segs.reduce((cur, seg) => addWall(cur, seg, kind), floor)
}

function makeBlueprint(floor: Partial<Floor>): Blueprint {
  const base = createEmptyBlueprint(ts)
  return {
    ...base,
    meta: { ...base.meta, houseName: '结构孔测试屋' },
    floors: [{ level: 1, edges: [], openings: [], roomSeeds: [], flooring: [], entities: [], ...floor }],
  }
}

const seed = (id: string, name: string, x: number, y: number, type: RoomType = 'living_room'): RoomSeed =>
  ({ id, name, seedCell: { x, y }, type, wallStyle: 'white', wallOverrides: {} })

function mockCtx(fills: string[], texts: string[], charW = 8) {
  return new Proxy({
    fillText(text: string) { texts.push(text) },
    strokeText() {},
    fill() { fills.push(String((this as { fillStyle?: unknown }).fillStyle)) },
    measureText(text: string) { return { width: text.length * charW } },
  } as Record<string, unknown>, {
    get(target, prop) { return prop in target ? target[prop as string] : () => {} },
  }) as unknown as CanvasRenderingContext2D
}

function hallWithHole(holeKind: EdgeKind | 'window' | 'door' | 'virtual_divider', w = 4, h = 4, extraOpenings: Opening[] = []): Blueprint {
  const hx = 5, hy = 5
  const edges = [
    ...rectEdges('outer', 0, 0, 14, 14),
    ...rectEdges('hole', hx, hy, w, h, holeKind === 'railing' || holeKind === 'glass_partition' ? holeKind : 'solid_wall'),
  ]
  if (holeKind === 'virtual_divider') edges.find(e => e.id === 'hole_s')!.kind = 'virtual_divider'
  const openings: Opening[] = [
    { id: 'op_main', kind: 'main_entrance', axis: 'h', x: 6, y: 14, span: 2 },
    ...(holeKind === 'window' ? [{ id: 'op_hole', kind: 'window' as const, axis: 'h' as const, x: hx, y: hy + h, span: 2 }] : []),
    ...(holeKind === 'door' ? [{ id: 'op_hole', kind: 'door' as const, axis: 'h' as const, x: hx, y: hy + h, span: 2 }] : []),
    ...extraOpenings,
  ]
  const roomSeeds = [
    seed('r_main', '大厅', 1, 1),
    ...(holeKind === 'door' || holeKind === 'virtual_divider' ? [seed('r_inner', '小卫生间', hx, hy, 'bathroom')] : []),
  ]
  return makeBlueprint({ edges, openings, roomSeeds })
}

describe('Structural holes (pillar & lightwell)', () => {
  it('classifies interior unreachable <=2x2m enclosures as pillar or lightwell, excluding exterior-touching and oversized regions', () => {
    expect(STRUCTURAL_HOLE_MAX_GRIDS).toBe(4)

    // 4x4 solid wall -> pillar
    const pillarTop = floodFillRooms(hallWithHole('solid_wall', 4, 4).floors[0])
    expect(pillarTop.structuralHoles).toHaveLength(1)
    expect(pillarTop.structuralHoles[0]!.kind).toBe('pillar')
    expect(pillarTop.structuralHoleByCell.get('5,5')).toBe('pillar')
    expect(pillarTop.roomIdByCell.has('5,5')).toBe(false)

    // 2x2 railing, glass_partition, solid+window -> lightwell
    for (const kind of ['railing', 'glass_partition', 'window'] as const) {
      const top = floodFillRooms(hallWithHole(kind, 2, 2).floors[0])
      expect(top.structuralHoles).toHaveLength(1)
      expect(top.structuralHoles[0]!.kind).toBe('lightwell')
      expect(top.roomIdByCell.has('5,5')).toBe(false)
    }

    // Shared between two indoor rooms (not touching outdoors) -> pillar
    const betweenFloor: Floor = {
      level: 1,
      edges: [
        ...rectEdges('outer', 0, 0, 14, 10),
        { id: 'div_top', axis: 'v', x: 7, y: 0, span: 4, kind: 'solid_wall' },
        { id: 'div_bot', axis: 'v', x: 7, y: 6, span: 4, kind: 'solid_wall' },
        ...rectEdges('mid_pillar', 6, 4, 2, 2),
      ],
      openings: [{ id: 'op_main', kind: 'main_entrance', axis: 'h', x: 2, y: 10, span: 2 }],
      roomSeeds: [seed('r_w', '西厅', 1, 1), seed('r_e', '东厅', 10, 1, 'study')],
      flooring: [], entities: [],
    }
    const betweenTop = floodFillRooms(betweenFloor)
    expect(betweenTop.structuralHoles).toHaveLength(1)
    expect(betweenTop.structuralHoles[0]!.kind).toBe('pillar')
    expect(betweenTop.roomIdByCell.has('6,4')).toBe(false)

    // Corner touching outdoors -> NOT a structural hole
    const cornerFloor: Floor = {
      level: 1,
      edges: [
        ...rectEdges('outer', 0, 0, 12, 12),
        { id: 'c_s', axis: 'h', x: 0, y: 2, span: 2, kind: 'solid_wall' },
        { id: 'c_e', axis: 'v', x: 2, y: 0, span: 2, kind: 'solid_wall' },
      ],
      openings: [{ id: 'op_main', kind: 'main_entrance', axis: 'h', x: 6, y: 12, span: 2 }],
      roomSeeds: [seed('r_main', '大厅', 6, 6)],
      flooring: [], entities: [],
    }
    const cornerTop = floodFillRooms(cornerFloor)
    expect(cornerTop.structuralHoles).toHaveLength(0)
    expect(validateBlueprint(makeBlueprint(cornerFloor)).blockingErrors.map(i => i.code)).toContain('missing_room_seed')

    // 5x4 (> 2x2m) -> NOT a structural hole
    const bigHole = hallWithHole('solid_wall', 5, 4)
    expect(floodFillRooms(bigHole.floors[0]).structuralHoles).toHaveLength(0)
    expect(validateBlueprint(bigHole).blockingErrors.map(i => i.code)).toContain('missing_room_seed')
  })

  it('handles legacy blueprints with stale RoomSeed & flooring inside a structural hole, and rejects furniture inside holes', () => {
    const bp = hallWithHole('solid_wall', 2, 2)
    bp.floors[0].roomSeeds.push(seed('r_stale', '新房间2', 5, 5, 'other'))
    bp.floors[0].flooring.push({ roomId: 'r_stale', material: 'wood_oak' })

    const validation = validateBlueprint(bp)
    expect(validation.ok).toBe(true)
    expect(validation.warnings.map(w => w.code)).not.toContain('unreachable_room')

    const baked = bakeHouse(bp)
    expect(Object.keys(baked.rooms)).toEqual(['r_main'])
    expect(baked.l1StaticPrompt).not.toContain('新房间2')
    const png = renderHouseL3Png(bp, baked)
    expect(png?.includes(Buffer.from('新房间2'))).toBe(false)

    // Stale seed inside a hole must NOT resurrect when opening a door on that hole
    const openedLegacy = applyOpening(bp.floors[0], { id: 'op_open_stale', kind: 'door', axis: 'h', x: 5, y: 7, span: 2 })
    expect(openedLegacy.issues).toEqual([])
    expect(openedLegacy.floor.roomSeeds.map(r => r.id)).not.toContain('r_stale')
    expect(openedLegacy.floor.roomSeeds).toHaveLength(2)

    // Furniture inside the hole is blocked with a clear message
    bp.floors[0].entities.push({
      id: 'stool_1', catalogId: 'stool', name: '凳子', parentId: 'r_main', rotation: 0, x: 5, y: 5,
    })
    const withFurniture = validateBlueprint(bp)
    expect(withFurniture.ok).toBe(false)
    expect(withFurniture.blockingErrors).toContainEqual(expect.objectContaining({
      code: 'floor_entity_outdoors', message: '落地家具不可放在立柱或天井内',
    }))

    // Wall-mounted item on the outer face of the pillar facing the room is valid
    bp.floors[0].entities = [{
      id: 'wall_art_1', catalogId: 'wall_art', name: '挂画', parentId: 'r_main', rotation: 0,
      mountedEdge: { axis: 'h', x: 5, y: 7, facing: 'S' },
    }]
    expect(validateBlueprint(bp).ok).toBe(true)
  })

  it('migrates seeds cleanly in editor across wall drawing, openings, and wall-kind switches', () => {
    let floor = createEmptyBlueprint(ts).floors[0]
    floor = drawRect(floor, 0, 0, 12, 12, 'solid_wall')
    expect(floor.roomSeeds).toHaveLength(1)

    // Drawing a 1x1m solid-wall square inside does NOT create 新房间2
    floor = drawRect(floor, 5, 5, 2, 2, 'solid_wall')
    expect(floor.roomSeeds).toHaveLength(1)
    expect(floodFillRooms(floor).structuralHoleByCell.get('5,5')).toBe('pillar')

    // Adding a window converts pillar -> lightwell without creating a room seed
    const withWindow = applyOpening(floor, { id: 'op_w', kind: 'window', axis: 'h', x: 5, y: 7, span: 2 })
    expect(withWindow.issues).toEqual([])
    expect(withWindow.floor.roomSeeds).toHaveLength(1)
    expect(floodFillRooms(withWindow.floor).structuralHoleByCell.get('5,5')).toBe('lightwell')

    // Upgrading the window to a door converts lightwell -> real room
    const withDoor = updateOpening(withWindow.floor, 'op_w', { kind: 'door' })
    expect(withDoor.issues).toEqual([])
    expect(withDoor.floor.roomSeeds).toHaveLength(2)
    expect(floodFillRooms(withDoor.floor).structuralHoles).toHaveLength(0)

    // Erasing the door converts the small room back to a pillar and drops its seed + flooring
    const innerId = withDoor.floor.roomSeeds[1]!.id
    const floored = { ...withDoor.floor, flooring: [{ roomId: innerId, material: 'tatami' as const }] }
    const backToPillar = eraseOpening(floored, 'op_w')
    expect(backToPillar.roomSeeds).toHaveLength(1)
    expect(backToPillar.flooring).toEqual([])
    expect(floodFillRooms(backToPillar).structuralHoleByCell.get('5,5')).toBe('pillar')

    // Changing one pillar edge to virtual_divider opens it into a room; changing to railing turns it into lightwell
    const southEdge = backToPillar.edges.find(e => e.axis === 'h' && e.x === 5 && e.y === 7)!
    const opened = changeWallKind(backToPillar, southEdge.id, 'virtual_divider')
    expect(opened.issues).toEqual([])
    expect(opened.floor.roomSeeds).toHaveLength(2)
    const railEdge = opened.floor.edges.find(e => e.axis === 'h' && e.x === 5 && e.y === 7)!
    const toLightwell = changeWallKind(opened.floor, railEdge.id, 'railing')
    expect(toLightwell.issues).toEqual([])
    expect(toLightwell.floor.roomSeeds).toHaveLength(1)
    expect(floodFillRooms(toLightwell.floor).structuralHoleByCell.get('5,5')).toBe('lightwell')
  })

  it('aligns L1 daylight and L2 topology/render for pillars, lightwells, and <=2x2m reachable rooms', () => {
    // Pillar: no daylight, classified as 立柱
    const pillarBp = hallWithHole('solid_wall', 4, 4)
    const pillarBaked = bakeHouse(pillarBp)
    expect(pillarBaked.l1StaticPrompt).toContain('- 大厅（宽敞，无窗）')
    expect(pillarBaked.roomViews.r_main!.from_op_main).toContain('房内立着立柱')

    // Lightwell (railing): 天井采光 in L1, 有一处天井 in L2 (never 立着天井)
    const lightwellBp = hallWithHole('railing', 2, 2)
    const lightwellBaked = bakeHouse(lightwellBp)
    const lightwellScene = createScene(lightwellBp, lightwellBaked.roomCells)
    expect(buildTopology(lightwellScene, lightwellScene.roomById.get('r_main')!).structures).toMatchObject([{ name: '天井' }])
    expect(lightwellBaked.l1StaticPrompt).toContain('天井采光')
    expect(lightwellBaked.l1StaticPrompt).not.toContain('穿堂通风')
    const lwView = lightwellBaked.roomViews.r_main!.from_op_main!
    expect(lwView).toContain('房内设有天井')
    expect(lwView).toContain('房间正中是一处天井')
    expect(lwView).not.toContain('立着天井')

    // Adding a window on an interior pillar must never reduce L1 daylight ratio below 18%
    const extWindows: Opening[] = [
      { id: 'w1', kind: 'window', axis: 'h', x: 1, y: 14, span: 4 },
      { id: 'w2', kind: 'window', axis: 'h', x: 9, y: 14, span: 4 },
      { id: 'w3', kind: 'window', axis: 'h', x: 5, y: 0, span: 4 },
    ]
    const beforeWin = bakeHouse(hallWithHole('solid_wall', 4, 4, extWindows)).l1StaticPrompt
    const afterWin = bakeHouse(hallWithHole('window', 4, 4, extWindows)).l1StaticPrompt
    expect(beforeWin).toContain('自然采光充足')
    expect(afterWin).toContain('自然采光充足')
    expect(afterWin).toContain('天井采光')

    // Shared lightwell between two rooms: only the windowed side gets 天井采光
    const sharedLw = makeBlueprint({
      edges: [
        ...rectEdges('outer', 0, 0, 14, 10),
        { id: 'd_t', axis: 'v', x: 7, y: 0, span: 4, kind: 'solid_wall' },
        { id: 'd_b', axis: 'v', x: 7, y: 6, span: 4, kind: 'solid_wall' },
        ...rectEdges('lw', 6, 4, 2, 2, 'solid_wall'),
      ],
      openings: [
        { id: 'op_main', kind: 'main_entrance', axis: 'h', x: 2, y: 10, span: 2 },
        { id: 'op_link', kind: 'door', axis: 'v', x: 7, y: 1, span: 2 },
        { id: 'op_lw_w', kind: 'window', axis: 'v', x: 6, y: 4, span: 2 },
      ],
      roomSeeds: [seed('r_w', '西厅', 1, 1), seed('r_e', '东厅', 10, 1, 'study')],
    })
    const sharedL1 = bakeHouse(sharedLw).l1StaticPrompt
    expect(sharedL1).toMatch(/西厅（[^）]*天井采光）/)
    expect(sharedL1).toMatch(/东厅（[^）]*无窗）/)

    // Lightwell + exterior south window -> 南窗、天井采光
    const comboBp = hallWithHole('window', 2, 2, [{ id: 'op_sw', kind: 'window', axis: 'h', x: 2, y: 14, span: 2 }])
    expect(bakeHouse(comboBp).l1StaticPrompt).toContain('南窗、天井采光')

    // Pillar + lightwell in same room -> 房内立着立柱，另有一处天井
    const bothBp = makeBlueprint({
      edges: [
        ...rectEdges('outer', 0, 0, 16, 14),
        ...rectEdges('p', 3, 5, 2, 2, 'solid_wall'),
        ...rectEdges('lw', 10, 5, 2, 2, 'railing'),
      ],
      openings: [{ id: 'op_main', kind: 'main_entrance', axis: 'h', x: 7, y: 14, span: 2 }],
      roomSeeds: [seed('r_main', '双孔厅', 1, 1)],
    })
    const bothView = bakeHouse(bothBp).roomViews.r_main!.from_op_main!
    expect(bothView).toContain('立柱')
    expect(bothView).toContain('天井')
    expect(bothView).not.toContain('立着天井')

    // <=2x2m REACHABLE interior room (with door) -> NOT 立柱/天井, must be 中央封闭墙体
    const reachableSmall = hallWithHole('door', 4, 4)
    const smallBaked = bakeHouse(reachableSmall)
    expect(Object.keys(smallBaked.rooms).sort()).toEqual(['r_inner', 'r_main'])
    const smallScene = createScene(reachableSmall, smallBaked.roomCells)
    expect(buildTopology(smallScene, smallScene.roomById.get('r_main')!).structures).toMatchObject([{ name: '中央封闭墙体' }])
    expect(smallBaked.roomViews.r_main!.from_op_main).toContain('中央封闭墙体')
    expect(smallBaked.roomViews.r_main!.from_op_main).not.toContain('立柱')
  })

  it('renders pillar/lightwell visuals & labels on canvas and omits stale hole seeds from room list', () => {
    const bp = makeBlueprint({
      edges: [
        ...rectEdges('outer', 0, 0, 14, 12),
        ...rectEdges('p', 3, 4, 2, 2, 'solid_wall'),
        ...rectEdges('lw', 8, 4, 2, 2, 'railing'),
      ],
      openings: [{ id: 'op_main', kind: 'main_entrance', axis: 'h', x: 6, y: 12, span: 2 }],
      roomSeeds: [seed('r_main', '大厅', 1, 1), seed('r_stale', '新房间2', 3, 4, 'other')],
    })
    const floor = bp.floors[0]
    const top = floodFillRooms(floor)
    // Even without passing structuralHoleByCell (e.g. MiniFloorplanPicker / L3 export), stale hole seeds are excluded
    const rooms = buildFloorplanRooms(floor, top.roomCells)
    expect(rooms.map(r => r.name)).toEqual(['大厅'])

    const fills: string[] = [], texts: string[] = []
    ;(globalThis as { Path2D?: unknown }).Path2D = class { rect() {} }
    renderFloorplan(mockCtx(fills, texts, 8), {
      mode: 'edit', tokens: LIGHT_PAPER_TOKENS, floor, rooms, structuralHoles: top.structuralHoles,
      viewport: { scale: 28, offset: { x: 20, y: 20 } }, width: 600, height: 500,
    })
    expect(fills).toContain(LIGHT_PAPER_TOKENS.pillarFill)
    expect(fills).toContain(LIGHT_PAPER_TOKENS.lightwellFill)
    expect(texts).toContain('立柱')
    expect(texts).toContain('天井')
    expect(texts).not.toContain('新房间2')

    // Tiny 1x1 cell hole at low zoom skips overflowing label text
    const smallTexts: string[] = []
    const tiny = hallWithHole('solid_wall', 1, 1).floors[0]
    renderFloorplan(mockCtx([], smallTexts, 10), {
      mode: 'edit', tokens: LIGHT_PAPER_TOKENS, floor: tiny,
      rooms: buildFloorplanRooms(tiny, floodFillRooms(tiny).roomCells),
      viewport: { scale: 14, offset: { x: 10, y: 10 } }, width: 400, height: 400,
    })
    expect(smallTexts).not.toContain('立柱')
  })

  it('defaults editor wall snap to 0.5m and keeps 0.5m / 1m toggles in EditTopBar', () => {
    expect(DEFAULT_WALL_SNAP).toBe(0.5)
    expect(FINE_WALL_SNAP).toBe(0.5)
    expect(COARSE_WALL_SNAP).toBe(1)

    const bp = replaceEditorFloor(createEmptyBlueprint(ts), drawRect(createEmptyBlueprint(ts).floors[0], 0, 0, 10, 10))
    const state = createEditorState(bp)
    expect(state.snap).toBe(0.5)

    const dispatch = vi.fn(() => state)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const root = createRoot(host)
    act(() => {
      root.render(createElement(EditTopBar, {
        api: {} as HouseApiClient,
        state,
        publishedBlueprint: null,
        shiftHeld: false,
        dispatch,
        onZoom: vi.fn(),
        onFit: vi.fn(),
        onExit: vi.fn(),
        onNotify: vi.fn(),
      }))
    })
    const buttons = [...host.querySelectorAll('button')].filter(b => b.textContent === '0.5m' || b.textContent === '1m')
    expect(buttons.map(b => [b.textContent, b.getAttribute('aria-selected')])).toEqual([
      ['0.5m', 'true'],
      ['1m', 'false'],
    ])
    act(() => { buttons[1]!.click() })
    expect(dispatch).toHaveBeenCalledWith({ type: 'snap', snap: 1 })
    act(() => { root.unmount() })
    host.remove()
  })
})
