import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrateRoomSeeds } from '../src/house/flood-fill.ts'
import { entityWorldCells } from '../src/house/geometry.ts'
import { createEmptyBlueprint, parseImportedBlueprint } from '../src/house/templates.ts'
import type { Blueprint, Floor, Segment } from '../src/house/types.ts'
import { validateBlueprint } from '../src/house/validator.ts'
import { applyEntityPlacement, eraseEntity, previewEraseEntity, rotateEntity, updateEntityAttributes } from '../src/house-web/core/editor-entities.ts'
import { applyOpening, eraseOpening, previewOpeningPlacement } from '../src/house-web/core/editor-openings.ts'
import { roomAtPoint, updateRoom } from '../src/house-web/core/editor-rooms.ts'
import {
  createEditorState, createEditorStore, editorReducer, fitToHouse, replaceEditorFloor, screenToWorld, worldToScreen, zoomViewportAt,
} from '../src/house-web/core/editor-state.ts'
import { addWall, changeWallKind, eraseWalls, previewEraseWalls, snapWallDrag } from '../src/house-web/core/editor-walls.ts'

const timestamp = '2026-12-01T00:00:00+08:00'

function wall(axis: 'h' | 'v', x: number, y: number, span: number): Segment {
  return { axis, x, y, span }
}

function enclosure(): Blueprint {
  let blueprint = createEmptyBlueprint(timestamp)
  for (const segment of [wall('h', 0, 0, 12), wall('h', 0, 8, 12), wall('v', 0, 0, 8), wall('v', 12, 0, 8)]) {
    blueprint = replaceEditorFloor(blueprint, addWall(blueprint.floors[0], segment, 'solid_wall'))
  }
  return blueprint
}

function applyWall(blueprint: Blueprint, segment: Segment): Blueprint {
  return replaceEditorFloor(blueprint, addWall(blueprint.floors[0], segment, 'solid_wall'))
}

function renameHouse(blueprint: Blueprint, houseName: string): Blueprint {
  return { ...blueprint, meta: { ...blueprint.meta, houseName } }
}

afterEach(() => vi.useRealTimers())

describe('House B1c wall editing', () => {
  it('locks orthogonally and snaps to 0.5m by default, with optional 1m coarse snap', () => {
    expect(snapWallDrag({ x: 5.1, y: 3.1 }, { x: 0.6, y: 2.75 })).toEqual(wall('h', 1, 3, 4))
    expect(snapWallDrag({ x: 5.1, y: 3.1 }, { x: 0.6, y: 2.75 }, 1)).toEqual(wall('h', 0, 4, 6))
    expect(snapWallDrag({ x: 3, y: 6 }, { x: 3, y: 1 }, 0.5)).toEqual(wall('v', 3, 1, 5))
    expect(snapWallDrag({ x: 0.1, y: 0 }, { x: 0.4, y: 0 })).toBeNull()
  })

  it('splits a crossing in both directions and rejoins same-kind walls after deleting the crossing', () => {
    const blank = createEmptyBlueprint(timestamp).floors[0]
    const first = addWall(blank, wall('h', -2, 0, 4), 'solid_wall')
    const extended = addWall(first, wall('h', 2, 0, 2), 'solid_wall')
    expect(extended.edges).toEqual([{ ...wall('h', -2, 0, 6), kind: 'solid_wall', id: first.edges[0]!.id }])
    const extendedWest = addWall(first, wall('h', -4, 0, 2), 'solid_wall')
    expect(extendedWest.edges[0]?.id).toBe(first.edges[0]!.id)
    expect(addWall(extended, wall('h', 0, 0, 1), 'solid_wall')).toBe(extended)
    const crossed = addWall(extended, wall('v', 0, -2, 4), 'solid_wall')
    expect(crossed.edges.map(({ axis, x, y, span }) => ({ axis, x, y, span }))).toEqual([
      wall('h', -2, 0, 2), wall('h', 0, 0, 4), wall('v', 0, -2, 2), wall('v', 0, 0, 2),
    ])
    const restored = eraseWalls(crossed, crossed.edges.filter(edge => edge.axis === 'v').map(edge => edge.id))
    expect(restored.edges).toEqual(extended.edges)
    expect(restored.idHighWaterMarks?.edge).toBe(crossed.idHighWaterMarks?.edge)
  })

  it('replaces only the drawn units and assigns distinct IDs to the three runs', () => {
    const floor = addWall(createEmptyBlueprint(timestamp).floors[0], wall('h', -2, 0, 6), 'solid_wall')
    const original = floor.edges[0]!
    const inset = addWall(floor, wall('h', 0, 0, 1), 'glass_partition')
    expect(inset.edges).toMatchObject([
      { ...wall('h', -2, 0, 2), kind: 'solid_wall', id: original.id },
      { ...wall('h', 0, 0, 1), kind: 'glass_partition' },
      { ...wall('h', 1, 0, 3), kind: 'solid_wall' },
    ])
    expect(new Set(inset.edges.map(edge => edge.id)).size).toBe(3)
    const replaced = addWall(floor, original, 'virtual_divider')
    expect(replaced.edges).toMatchObject([{ ...wall('h', -2, 0, 6), kind: 'virtual_divider' }])
    expect(addWall(floor, wall('h', 2, 0, 4), 'glass_partition').edges).toMatchObject([
      { ...wall('h', -2, 0, 4), kind: 'solid_wall', id: original.id },
      { ...wall('h', 2, 0, 4), kind: 'glass_partition' },
    ])
    expect(addWall(floor, wall('h', 2, 0, 4), 'solid_wall').edges).toEqual([{ ...original, span: 8 }])
    expect(addWall(floor, wall('h', -3, 0, 9), 'solid_wall').edges).toEqual([{ ...original, x: -3, span: 9 }])
  })

  it.each(['solid_wall', 'glass_partition', 'railing', 'virtual_divider'] as const)('inherits finishes across successive %s splits', kind => {
    const draft = enclosure()
    const painted = updateRoom(draft, draft.floors[0].roomSeeds[0]!.id, {
      name: '工作室', type: 'study', note: '朝南', wallStyle: 'blue', flooring: 'wood_oak',
    }).blueprint.floors[0]
    const split = addWall(addWall(painted, wall('v', 4, 0, 8), kind), wall('v', 8, 0, 8), kind)
    const [retained, ...created] = split.roomSeeds
    expect(retained).toEqual(painted.roomSeeds[0])
    expect(created).toMatchObject(['新房间', '新房间2'].map(name => ({ name, type: 'other', wallStyle: 'blue', wallOverrides: {} })))
    expect(split.flooring).toEqual(split.roomSeeds.map(room => ({ roomId: room.id, material: 'wood_oak' })))
  })

  it('keeps bare floors on a split and uses default finishes for a new outdoor enclosure', () => {
    const draft = enclosure()
    const painted = updateRoom(draft, draft.floors[0].roomSeeds[0]!.id, { wallStyle: 'red' }).blueprint.floors[0]
    let floor = addWall(painted, wall('v', 6, 0, 8), 'solid_wall')
    for (const side of [wall('h', 12, 0, 4), wall('v', 16, 0, 8), wall('h', 12, 8, 4)]) {
      floor = addWall(floor, side, 'solid_wall')
    }
    expect(floor.roomSeeds.map(room => room.wallStyle)).toEqual(['red', 'red', 'white'])
    expect(floor.flooring).toEqual([])
  })

  it.each([[7, 'blue', 'wood_oak'], [6, 'red', 'tatami']] as const)(
    'uses the largest previous overlap, breaking ties by room ID (divider at %i)', (x, style, material) => {
      const base = enclosure().floors[0]
      const split = addWall(base, wall('v', x, 0, 8), 'solid_wall')
      const [west, east] = split.roomSeeds
      const previous: Floor = {
        ...split,
        roomSeeds: [{ ...west!, id: 'z', wallStyle: 'blue' }, { ...east!, id: 'a', wallStyle: 'red' }],
        flooring: [{ roomId: 'z', material: 'wood_oak' }, { roomId: 'a', material: 'tatami' }],
      }
      // Replacing the vertical divider with a horizontal one leaves both old seeds in the north room.
      const next = migrateRoomSeeds(previous, { ...previous, edges: [
        ...base.edges, { ...wall('h', 0, 4, 12), kind: 'solid_wall', id: 'cross' },
      ] })
      const south = next.roomSeeds.find(room => room.seedCell.y >= 4)!
      expect(south.wallStyle).toBe(style)
      expect(next.flooring).toContainEqual({ roomId: south.id, material })
    },
  )

  it('moves furniture on split, merges at the surviving seed, and does not reissue either removed ID', () => {
    const original = applyEntityPlacement(enclosure(), 'stool', { x: 9, y: 4 }).blueprint
    const originalRoom = original.floors[0].roomSeeds[0]!
    const split = applyWall(original, wall('v', 5, 0, 8))
    const roomEast = roomAtPoint(split, { x: 9, y: 4 })!
    const divider = split.floors[0].edges.find(item => item.axis === 'v' && item.x === 5)!
    expect(split.floors[0].roomSeeds).toHaveLength(2)
    expect(split.floors[0].roomSeeds).toContainEqual(originalRoom)
    expect(roomEast.id).not.toBe(originalRoom.id)
    expect(split.floors[0].entities[0]).toMatchObject({ id: original.floors[0].entities[0]!.id, parentId: roomEast.id })
    const merged = replaceEditorFloor(split, eraseWalls(split.floors[0], [divider.id]))
    expect(merged.floors[0].roomSeeds.map(room => room.id)).toEqual([roomEast.id])
    const resplit = applyWall(parseImportedBlueprint(JSON.stringify(merged)), wall('v', 5, 0, 8))
    expect(resplit.floors[0].roomSeeds.some(room => room.id === originalRoom.id)).toBe(false)
    expect(resplit.floors[0].edges.find(item => item.axis === 'v' && item.x === 5)!.id).not.toBe(divider.id)
  })

  it('previews and gates cascades, rejects unsuitable openings, and retains erased opening numbers', () => {
    let blueprint = enclosure()
    let floor = blueprint.floors[0]
    const invalidArch = previewOpeningPlacement(floor, 'open_arch', { x: 3, y: 0.1 })
    expect(invalidArch.allowed).toBe(false)
    const entry = previewOpeningPlacement(floor, 'main_entrance', { x: 3, y: 0.1 })
    expect(entry.allowed).toBe(true)
    floor = applyOpening(floor, entry.opening!).floor
    expect(previewOpeningPlacement(floor, 'main_entrance', { x: 8, y: 0.1 }).allowed).toBe(false)
    expect(previewOpeningPlacement(floor, 'window', { x: 3, y: 0.1 }).allowed).toBe(false)
    blueprint = replaceEditorFloor(blueprint, floor)
    const mount = applyEntityPlacement(blueprint, 'wall_art', { x: 8, y: 0.1 })
    expect(mount.entity?.mountedEdge).toMatchObject({ axis: 'h', facing: 'S' })
    floor = mount.blueprint.floors[0]
    expect(previewOpeningPlacement(floor, 'window', { x: 8, y: 0.1 }, { snap: 0.5 }).allowed).toBe(false)
    expect(applyEntityPlacement(blueprint, 'wall_art', { x: 3, y: 0.1 }).allowed).toBe(false)
    expect(changeWallKind(floor, entry.edge!.id, 'glass_partition').floor).toBe(floor)
    const overdrawn = addWall(floor, entry.edge!, 'glass_partition')
    expect(overdrawn.edges.find(edge => edge.axis === 'h' && edge.y === 0)?.kind).toBe('glass_partition')
    expect(overdrawn.openings).toEqual(floor.openings)
    expect(overdrawn.entities).toEqual(floor.entities)
    const errors = validateBlueprint(replaceEditorFloor(blueprint, overdrawn)).blockingErrors
    expect(errors).toContainEqual(expect.objectContaining({ code: 'opening_edge_kind', targetId: entry.opening!.id }))
    expect(errors).toContainEqual(expect.objectContaining({ code: 'wall_mount_edge_kind', targetId: mount.entity!.id }))
    const plan = previewEraseWalls(floor, [entry.edge!.id])
    expect(plan.openings).toEqual([entry.opening])
    expect(plan.entities.map(entity => entity.id)).toEqual([mount.entity!.id])
    expect(eraseWalls(floor, [entry.edge!.id])).toBe(floor)
    const erased = eraseWalls(floor, [entry.edge!.id], true)
    expect(erased.openings).toEqual([])
    expect(erased.entities).toEqual([])
    expect(previewOpeningPlacement(eraseOpening(floor, entry.opening!.id), 'main_entrance', { x: 3, y: 0.1 }).opening?.id)
      .not.toBe(entry.opening!.id)
  })

  it('reuses authoritative room-name validation and applies flooring and paint together', () => {
    const split = applyWall(enclosure(), wall('v', 5, 0, 8))
    const [a, b] = split.floors[0].roomSeeds
    const duplicate = updateRoom(split, a!.id, { name: b!.name })
    expect(duplicate.blueprint).toBe(split)
    expect(duplicate.issues[0]?.code).toBe('duplicate_room_name')
    const painted = updateRoom(split, a!.id, { name: '书房', wallStyle: 'gold', flooring: 'tatami' }).blueprint
    expect(painted.floors[0].roomSeeds[0]).toMatchObject({ name: '书房', wallStyle: 'gold' })
    expect(painted.floors[0].flooring).toContainEqual({ roomId: a!.id, material: 'tatami' })
  })
})

describe('House B1c furniture and editor store', () => {
  it('permits red floor placements, retains IDs on moves and keeps IDs spent across delete, undo, and import', () => {
    const original = enclosure()
    const placed = applyEntityPlacement(original, 'stool', { x: -2, y: -2 })
    expect(placed.allowed).toBe(true)
    expect(placed.issues.map(issue => issue.code)).toContain('floor_entity_outdoors')
    const moved = applyEntityPlacement(placed.blueprint, 'stool', { x: 3, y: 3 }, { entityId: placed.entity!.id })
    expect(moved.entity?.id).toBe(placed.entity!.id)
    const overlap = applyEntityPlacement(moved.blueprint, 'stool', { x: 3, y: 3 })
    expect(overlap.issues.map(issue => issue.code)).toContain('floor_entity_overlap')
    const emptied = eraseEntity(moved.blueprint, moved.entity!.id)
    let state = createEditorState(emptied)
    const placedAgain = applyEntityPlacement(state.draft, 'stool', { x: 3, y: 3 })
    expect(placedAgain.entity!.id).toBe('stool_2')
    state = editorReducer(state, { type: 'edit', blueprint: placedAgain.blueprint })
    state = editorReducer(state, { type: 'undo' })
    expect(state.draft.floors[0].entities).toEqual([])
    state = editorReducer(state, { type: 'edit', blueprint: parseImportedBlueprint(JSON.stringify(original)) })
    const reloaded = parseImportedBlueprint(JSON.stringify(state.draft))
    expect(applyEntityPlacement(reloaded, 'stool', { x: 3, y: 3 }).entity?.id).toBe('stool_3')
  })

  it('uses inverse surface transforms, retains child coordinates on parent rotation, and gates cascade deletion', () => {
    const desk = applyEntityPlacement(enclosure(), 'desk_wood', { x: 4, y: 3 }, { rotation: 90 })
    const invalid = applyEntityPlacement(desk.blueprint, 'vase_flower', { x: 6, y: 4 })
    expect(invalid.allowed).toBe(false)
    const placed = applyEntityPlacement(desk.blueprint, 'vase_flower', { x: 4, y: 4 })
    const child = placed.entity!
    expect(placed.surfaceParentId).toBe(desk.entity!.id)
    expect(child).toMatchObject({ parentId: desk.entity!.id, localX: 1, localY: 0 })
    expect(child).not.toHaveProperty('x')
    expect(entityWorldCells(child, desk.entity!)).toEqual([{ x: 4, y: 4 }])
    const rotated = rotateEntity(placed.blueprint, desk.entity!.id).blueprint
    expect(rotated.floors[0].entities[1]).toBe(child)
    expect(entityWorldCells(child, rotated.floors[0].entities[0])).toEqual([{ x: 4, y: 3 }])
    expect(previewEraseEntity(rotated.floors[0], desk.entity!.id).children).toEqual([child])
    expect(eraseEntity(rotated, desk.entity!.id)).toBe(rotated)
    expect(eraseEntity(rotated, desk.entity!.id, true).floors[0].entities).toEqual([])
  })

  it('rotates in quarter turns in either direction, wrapping at zero and retaining the entity ID', () => {
    const { blueprint, entity } = applyEntityPlacement(enclosure(), 'desk_wood', { x: 3, y: 3 })
    let draft = blueprint
    for (const expected of [270, 180, 90, 0]) {
      draft = rotateEntity(draft, entity!.id, -1).blueprint
      expect(draft.floors[0].entities[0]).toMatchObject({ id: entity!.id, rotation: expected })
    }
    for (const expected of [90, 180, 270, 0]) {
      draft = rotateEntity(draft, entity!.id).blueprint
      expect(draft.floors[0].entities[0]?.rotation).toBe(expected)
    }
  })

  it('edits furniture attributes without reissuing IDs and exposes authoritative size errors', () => {
    const placed = applyEntityPlacement(enclosure(), 'custom_object', { x: 3, y: 3 })
    const resized = updateEntityAttributes(placed.blueprint, placed.entity!.id, { name: '猫爬架', customW: 13 })
    expect(resized.blueprint.floors[0].entities[0]).toMatchObject({ id: placed.entity!.id, name: '猫爬架', customW: 13 })
    expect(resized.issues.map(issue => issue.code)).toContain('entity_custom_size')
    expect(placed.blueprint.floors[0].entities[0]?.customW).toBeUndefined()
  })

  it('keeps exactly 30 undo/redo steps and marks the precise saved snapshot clean', () => {
    let state = createEditorState(enclosure())
    for (let i = 1; i <= 35; i++) {
      state = editorReducer(state, { type: 'edit', blueprint: renameHouse(state.draft, `房${i}`) })
    }
    expect(state.undo).toHaveLength(30)
    for (let i = 0; i < 35; i++) state = editorReducer(state, { type: 'undo' })
    expect(state.draft.meta.houseName).toBe('房5')
    expect(state.redo).toHaveLength(30)
    const sent = state.draft
    for (let i = 0; i < 30; i++) state = editorReducer(state, { type: 'redo' })
    expect(state.draft.meta.houseName).toBe('房35')
    expect(state.redo).toHaveLength(0)
    state = editorReducer(state, { type: 'saved', snapshot: sent, draftUpdatedAt: timestamp })
    expect(state.dirty).toBe(true)
    for (let i = 0; i < 30; i++) state = editorReducer(state, { type: 'undo' })
    expect(state.dirty).toBe(false)
    state = editorReducer(state, { type: 'edit', blueprint: renameHouse(state.draft, '分支') })
    expect(state.redo).toHaveLength(0)
  })

  it('coalesces validation after 200ms and transforms around a zoom anchor', () => {
    vi.useFakeTimers()
    const blueprint = enclosure()
    const store = createEditorStore(blueprint)
    const listen = vi.fn()
    store.subscribe(listen)
    store.dispatch({ type: 'edit', blueprint: renameHouse(blueprint, '更新一') })
    vi.advanceTimersByTime(199)
    store.dispatch({ type: 'edit', blueprint: renameHouse(blueprint, '') })
    vi.advanceTimersByTime(199)
    expect(store.getState().validationPending).toBe(true)
    expect(store.getState().validation.blockingErrors.some(issue => issue.code === 'house_name_length')).toBe(false)
    vi.advanceTimersByTime(1)
    expect(store.getState().validationPending).toBe(false)
    expect(store.getState().validation.blockingErrors.some(issue => issue.code === 'house_name_length')).toBe(true)
    expect(listen).toHaveBeenCalledTimes(3)
    const viewport = fitToHouse(blueprint, { width: 640, height: 480 })
    const point = { x: 6, y: 4 }
    const screen = worldToScreen(point, viewport)
    expect(screen).toEqual({ x: 320, y: 240 })
    expect(screenToWorld(screen, zoomViewportAt(viewport, viewport.scale * 2, screen))).toEqual(point)
    store.dispose()
  })
})
