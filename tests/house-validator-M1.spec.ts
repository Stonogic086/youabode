import { describe, expect, it } from 'vitest'
import { effectiveSalience, effectiveViewFacing, getFurniture, HOUSE_CATALOG } from '../src/house/catalog.js'
import { floodFillRooms, migrateRoomSeeds } from '../src/house/flood-fill.js'
import { previewOpeningPlacement } from '../src/house-web/core/editor-openings.js'
import { entityWorldCells, getFootprint, getVisualFootprint, normalizeBlueprintCoords, surfaceWorldToLocal } from '../src/house/geometry.js'
import { createEmptyBlueprint, parseImportedBlueprint, starterOneBedroom, starterTwoBedroom } from '../src/house/templates.js'
import type { Blueprint, Edge, Entity, Floor, Opening, RoomSeed, Rotation } from '../src/house/types.js'
import { sanitizePromptText, validateBlueprint, validateFloorPlacement, validateOpeningPlacement,
  validateSurfacePlacement, validateWallPlacement } from '../src/house/validator.js'

const stamp = '2026-12-01T12:00:00+08:00'
const one = () => starterOneBedroom(stamp)
const floorOf = (blueprint: Blueprint) => blueprint.floors[0]
const blocking = (blueprint: Blueprint) => validateBlueprint(blueprint).blockingErrors.map(item => item.code)

function floorEntity(catalogId: string, parentId: string, x: number, y: number, rotation: Rotation = 0): Entity {
  return { id: `${catalogId}_100`, catalogId, name: getFurniture(catalogId)!.defaultName, parentId, x, y, rotation }
}

function addRectangle(floor: Floor, prefix: string, x: number, y: number, w: number, h: number): void {
  floor.edges.push(
    { id: `${prefix}_n`, axis: 'h', x, y, span: w, kind: 'solid_wall' },
    { id: `${prefix}_s`, axis: 'h', x, y: y + h, span: w, kind: 'solid_wall' },
    { id: `${prefix}_w`, axis: 'v', x, y, span: h, kind: 'solid_wall' },
    { id: `${prefix}_e`, axis: 'v', x: x + w, y, span: h, kind: 'solid_wall' },
  )
}

function seed(id: string, name: string, x: number, y: number): RoomSeed {
  return { id, name, type: 'other', seedCell: { x, y } }
}

function mainEntrance(floor: Floor): Opening {
  return floor.openings.find(opening => opening.kind === 'main_entrance')!
}

function wallArt(x: number, y: number, parentId = 'r_bedroom'): Entity {
  return { id: 'wall_art_1', catalogId: 'wall_art', name: '挂画', parentId, rotation: 0,
    mountedEdge: { axis: 'h', x, y, facing: 'S' } }
}

function bareOne(): Blueprint {
  const blueprint = one()
  floorOf(blueprint).entities = []
  return blueprint
}

function twoAdjacentRooms() {
  const bp = createEmptyBlueprint(stamp)
  const floor = floorOf(bp)
  addRectangle(floor, 'e_outline', 0, 0, 8, 6)
  floor.edges.push({ id: 'e_divide', axis: 'v', x: 4, y: 0, span: 6, kind: 'solid_wall' })
  floor.roomSeeds.push(seed('r_2', '西屋', 1, 1), seed('r_1', '东屋', 5, 1))
  floor.openings.push({ id: 'op_main', kind: 'main_entrance', axis: 'h', x: 1, y: 0, span: 2 })
  return bp
}

function clearDoor(floor: Floor, id: string): void {
  floor.openings = floor.openings.filter(opening => opening.id !== id)
}

describe('B1a house validator', () => {
  it('publishes both pristine starter homes', () => {
    for (const [factory, count] of [[starterOneBedroom, 7], [starterTwoBedroom, 6]] as const) {
      const blueprint = factory(stamp)
      expect(validateBlueprint(blueprint)).toEqual({ ok: true, blockingErrors: [], warnings: [] })
      expect(Object.keys(floodFillRooms(floorOf(blueprint)).roomCells)).toHaveLength(count)
      floorOf(blueprint).edges.length = 0
      expect(floorOf(factory(stamp)).edges.length).toBeGreaterThan(0)
    }
  })

  it('defaults new interior glass sliders to four cells and preserves saved spans', () => {
    expect(HOUSE_CATALOG.openings.open_arch).toMatchObject({ label: '玻璃推拉门', defaultSpan: 4 })
    const floor = floorOf(twoAdjacentRooms())
    expect(previewOpeningPlacement(floor, 'open_arch', { x: 4, y: 3 })).toMatchObject({
      allowed: true, opening: { kind: 'open_arch', axis: 'v', span: 4 },
    })
    const exterior = previewOpeningPlacement(floor, 'open_arch', { x: 8, y: 3 })
    expect(exterior.allowed).toBe(false)
    expect(exterior.issues.map(issue => issue.code)).toContain('opening_location')

    const starter = starterTwoBedroom(stamp)
    const slider = floorOf(starter).openings.find(opening => opening.kind === 'open_arch')!
    expect(slider).toMatchObject({ axis: 'h', x: 5, y: 6, span: 4 })
    slider.span = 2
    expect(floorOf(parseImportedBlueprint(JSON.stringify(starter))).openings).toContainEqual(slider)
  })

  it('requires exactly one exterior main entrance', () => {
    const bp = one()
    const floor = floorOf(bp)
    const main = mainEntrance(floor)
    clearDoor(floor, main.id)
    expect(blocking(bp)).toContain('main_entrance_count')
    floor.openings.push(main, { ...main, id: 'op_copy', x: 5 })
    expect(blocking(bp)).toContain('main_entrance_count')
    clearDoor(floor, 'op_copy')
    clearDoor(floor, 'op_11')
    Object.assign(main, { axis: 'v', x: 8, y: 6 })
    expect(blocking(bp)).toContain('main_entrance_not_exterior')
  })

  it('enforces the exterior opening and edge matrix', () => {
    const bp = one()
    const floor = floorOf(bp)
    const kitchenWest = floor.edges.find(edge => edge.id === 'e_55')!
    const window = floor.openings.find(opening => opening.id === 'op_37')!
    kitchenWest.kind = 'glass_partition'
    expect(blocking(bp)).toContain('opening_edge_kind')
    window.kind = 'door'
    expect(validateOpeningPlacement(floor, window)).toEqual([])
    kitchenWest.kind = 'solid_wall'
    window.kind = 'open_arch'
    expect(blocking(bp)).toContain('opening_location')
    kitchenWest.kind = 'railing'
    window.kind = 'door'
    expect(blocking(bp)).toContain('opening_edge_kind')
    kitchenWest.kind = 'virtual_divider'
    expect(blocking(bp)).toContain('exterior_virtual_divider')
  })

  it('blocks invalid opening geometry, not same-ID edits', () => {
    const floor = floorOf(one())
    const door = floor.openings.find(opening => opening.id === 'op_3')!
    const arch = floor.openings.find(opening => opening.id === 'op_45')!
    floor.edges.push({ id: 'e_split', axis: 'h', x: 16, y: 8, span: 4, kind: 'solid_wall' })
    floor.roomSeeds.push(seed('r_split', '储物', 17, 9))
    expect(validateOpeningPlacement(floor, door)).toEqual([])
    expect(validateOpeningPlacement(floor, { ...door, id: 'op_x' }).map(issue => issue.code)).toContain('opening_overlap')
    expect(validateOpeningPlacement(floor, { ...door, y: 13 })[0]?.code).toBe('opening_wall_span')
    expect(validateOpeningPlacement(floor, { ...arch, y: 7, span: 2 })[0]?.code).toBe('opening_crosses_rooms')
  })

  it('checks wall mount span, facing and overlaps', () => {
    const bp = one()
    const floor = floorOf(bp)
    const artAt = (x: number) => ({ id: 'wall_art_1', catalogId: 'wall_art', name: '挂画', parentId: 'r_14', rotation: 0 as const,
      mountedEdge: { axis: 'h' as const, x, y: 14, facing: 'N' as const } })
    const art = artAt(8)
    expect(validateWallPlacement(floor, art)).toEqual([])
    expect(validateWallPlacement(floor, artAt(7))[0]?.code).toBe('wall_mount_opening_overlap')
    expect(validateWallPlacement(floor, artAt(12))[0]?.code).toBe('wall_mount_room')
    floor.edges.find(edge => edge.id === 'e_south')!.kind = 'glass_partition'
    expect(validateWallPlacement(floor, art)[0]?.code).toBe('wall_mount_edge_kind')
    floor.entities.push(art)
    expect(blocking(bp)).toContain('wall_mount_edge_kind')
  })

  it('reserves all four wall cells for the two-metre mounted TV', () => {
    const floor = floorOf(twoAdjacentRooms())
    const tv = { ...wallArt(4, 0, 'r_1'), id: 'tv', catalogId: 'wall_tv' }
    expect(getFurniture(tv.catalogId)).toMatchObject({ baseW: 4, baseH: 1 })
    expect(validateWallPlacement(floor, tv)).toEqual([])
    floor.openings.push({ id: 'window', kind: 'window', axis: 'h', x: 7, y: 0, span: 1 })
    expect(validateWallPlacement(floor, tv).map(issue => issue.code)).toContain('wall_mount_opening_overlap')
  })

  it('counts a split divider as one channel', () => {
    const bp = twoAdjacentRooms()
    const floor = floorOf(bp)
    const opening = { id: 'op_a', kind: 'door', axis: 'v', x: 4, y: 0, span: 1 } as const
    floor.openings.push(opening, { ...opening, id: 'op_b', y: 2 })
    expect(blocking(bp)).toContain('multiple_room_channels')
    clearDoor(floor, 'op_b')
    const divider = floor.edges.find(edge => edge.id === 'e_divide')!
    divider.span = 2
    floor.edges.push({ ...divider, id: 'e_virtual_1', y: 2, span: 2, kind: 'virtual_divider' },
      { ...divider, id: 'e_virtual_2', y: 4, span: 2, kind: 'virtual_divider' })
    expect(blocking(bp)).toContain('multiple_room_channels')
    clearDoor(floor, 'op_a')
    expect(validateBlueprint(bp).ok).toBe(true)
  })

  it('blocks out-of-bounds or intersecting furniture', () => {
    const bp = bareOne()
    const floor = floorOf(bp)
    const edge: Edge = { id: 'e_half', kind: 'solid_wall', axis: 'v', x: 4, y: 10, span: 2 }
    floor.edges.push(edge)
    expect(floodFillRooms(floor).danglingEdges).toContain(edge)
    expect(validateBlueprint(bp).ok).toBe(true)
    edge.kind = 'glass_partition'
    expect(validateBlueprint(bp).ok).toBe(true)
    const sofa = floorEntity('sofa_3seat', 'r_14', 2, 10)
    const plant = floorEntity('pot_plant', 'r_14', 2, 10)
    floor.entities.push(sofa, plant, floorEntity('stool', 'r_14', -1, 10))
    expect(blocking(bp)).toEqual(expect.arrayContaining([
      'floor_entity_crosses_wall', 'floor_entity_overlap', 'floor_entity_outdoors',
    ]))
    expect(validateFloorPlacement(floor, sofa).map(issue => issue.code)).toContain('floor_entity_overlap')
    expect(validateFloorPlacement(floor, plant).map(issue => issue.code)).toContain('floor_entity_overlap')
  })

  it('allows one local-coordinate surface level', () => {
    const bp = bareOne()
    const floor = floorOf(bp)
    const desk = floorEntity('desk_wood', 'r_bedroom', 12, 4, 90)
    const mug: Entity = { id: 'coffee_machine_1', catalogId: 'coffee_machine', name: '咖啡机', parentId: desk.id,
      rotation: 0, localX: 1, localY: 0 }
    floor.entities.push(desk, mug)
    expect(validateBlueprint(bp).ok).toBe(true)
    expect(entityWorldCells(mug, desk)).toEqual([{ x: 12, y: 5 }])
    expect(surfaceWorldToLocal(desk, { x: 12, y: 5 })).toEqual({ x: 1, y: 0 })
    expect(validateSurfacePlacement(floor, { ...mug, localX: 2 })[0]?.code).toBe('surface_out_of_bounds')
    expect(validateSurfacePlacement(floor, { ...mug, parentId: mug.id })[0]?.code).toBe('invalid_surface_parent')
    const resized = { ...desk, catalogId: 'custom_object', customTags: ['surface'] }
    floor.entities[0] = resized
    expect(validateBlueprint(bp).ok).toBe(true)
  })

  it('distinguishes structural holes from unseeded rooms', () => {
    const bp = twoAdjacentRooms()
    const floor = floorOf(bp)
    addRectangle(floor, 'e_core', 1, 3, 1, 1)
    expect(validateBlueprint(bp).ok).toBe(true)
    expect(floodFillRooms(floor).roomIdByCell.has('1,3')).toBe(false)
    addRectangle(floor, 'e_island', 11, 0, 3, 3)
    floor.edges.push({ id: 'e_outdoor', axis: 'h', x: 0, y: -1, span: 2, kind: 'solid_wall' })
    expect(blocking(bp)).toEqual(expect.arrayContaining(['outdoor_dangling_edge', 'missing_room_seed']))
  })

  it('warns about blocked access without blocking publish', () => {
    const bp = bareOne()
    const floor = floorOf(bp)
    addRectangle(floor, 'e_island', 23, 0, 3, 3)
    floor.roomSeeds.push(seed('r_island', '孤岛', 24, 1))
    floor.edges.push({ id: 'e_isolated', axis: 'v', x: 3, y: 10, span: 2, kind: 'virtual_divider' })
    floor.entities.push(
      { ...floorEntity('custom_object', 'r_15', 4, 1), customW: 4, customH: 1 },
      { ...floorEntity('custom_object', 'r_bedroom', 9, 7), id: 'custom_object_101', customW: 2, customH: 1 },
      { ...floorEntity('custom_object', 'r_14', 0, 8), id: 'custom_object_102', customW: 8, customH: 1 },
      { ...floorEntity('custom_object', 'r_27', 6, 7), id: 'custom_object_103', customW: 1, customH: 1 },
      { ...floorEntity('custom_object', 'r_27', 7, 6), id: 'custom_object_104', customW: 1, customH: 1 },
      floorEntity('stool', 'r_27', 7, 7),
    )
    const result = validateBlueprint(bp)
    expect(result.ok).toBe(true)
    expect(result.warnings.map(issue => issue.code)).toEqual(expect.arrayContaining([
      'unreachable_room', 'blocked_door', 'blocked_virtual_divider', 'isolated_virtual_divider', 'unreachable_entity',
    ]))
  })

  it('checks text limits and cleaned room-name uniqueness', () => {
    const bp = one()
    const floor = floorOf(bp)
    floor.roomSeeds[1]!.name = `${floor.roomSeeds[0]!.name}\u200b`
    floor.roomSeeds[2]!.name = '一个很长的卧室'
    floor.roomSeeds[2]!.note = '备'.repeat(21)
    floor.entities[0]!.name = '名'.repeat(11)
    floor.entities[0]!.note = '备'.repeat(21)
    bp.meta.houseName = '房'.repeat(16)
    expect(blocking(bp)).toEqual(expect.arrayContaining([
      'duplicate_room_name', 'room_name_length', 'room_note_length', 'entity_name_length', 'entity_note_length', 'house_name_length',
    ]))
    expect(sanitizePromptText('  客\u200b厅\u0000\n[事件]\r{{提示}}【房屋总览】 ')).toBe('客厅 ［事件］ ｛｛提示｝｝〔房屋总览〕')
  })
})

describe('B1a topology, geometry and import', () => {
  it('migrates seeds, furniture and monotonic IDs', () => {
    const old = floorOf(twoAdjacentRooms())
    old.idHighWaterMarks = { room: 8 }
    old.entities.push(floorEntity('stool', 'r_2', 1, 4))
    const withoutWall = { ...old, edges: old.edges.filter(edge => edge.id !== 'e_divide') }
    const merged = migrateRoomSeeds(old, withoutWall)
    expect(merged.roomSeeds.map(room => room.id)).toEqual(['r_1'])
    expect(merged.entities[0]!.parentId).toBe('r_1')
    const split = migrateRoomSeeds(merged, { ...merged, edges: old.edges })
    expect(split.roomSeeds.map(room => room.name)).toEqual(['新房间', '东屋'])
    expect(split.entities[0]!.parentId).toBe('r_9')
    const remerged = migrateRoomSeeds(split, { ...split, edges: withoutWall.edges })
    const splitAgain = migrateRoomSeeds(remerged, { ...remerged, edges: old.edges })
    expect(splitAgain.roomSeeds.map(room => room.id)).toContain('r_10')

    const roomy = floorOf(twoAdjacentRooms())
    roomy.edges.find(edge => edge.id === 'e_divide')!.x = 5
    expect(migrateRoomSeeds(roomy, { ...roomy, edges: roomy.edges.filter(edge => edge.id !== 'e_divide') })
      .roomSeeds.map(room => room.id)).toEqual(['r_2'])
  })

  it('normalizes world but not local coordinates', () => {
    const bp = bareOne()
    const floor = floorOf(bp)
    floor.entities.push(wallArt(9, 0), floorEntity('desk_wood', 'r_bedroom', 12, 4), {
      id: 'vase_flower_1', catalogId: 'vase_flower', name: '花瓶', parentId: 'desk_wood_100', rotation: 0, localX: 1, localY: 0,
    })
    const translated = structuredClone(bp)
    const layer = floorOf(translated)
    const points = [...layer.edges, ...layer.openings, ...layer.roomSeeds.map(room => room.seedCell),
      ...layer.entities.map(entity => entity.mountedEdge ?? entity).filter(point => point.x !== undefined)]
    for (const point of points) {
      point.x! -= 12
      point.y! += 31
    }
    expect(normalizeBlueprintCoords(translated)).toEqual(normalizeBlueprintCoords(bp))
  })

  it('accepts the full catalog bed name without relaxing the custom name limit', () => {
    const blueprint = bareOne()
    const bed = floorEntity('bed_queen', 'r_bedroom', 13, 2)
    floorOf(blueprint).entities.push(bed)
    expect(blocking(blueprint)).not.toContain('entity_name_length')
    bed.name = '床'.repeat(11)
    expect(blocking(blueprint)).toContain('entity_name_length')
  })

  it('matches workbook counts and footprint semantics', () => {
    expect(Object.keys(HOUSE_CATALOG.furniture)).toHaveLength(82)
    expect(Object.keys(HOUSE_CATALOG.modularGroups).sort()).toEqual([
      'bar_counter', 'desk', 'dining', 'flower_bed', 'flower_stand', 'kitchen_counter', 'sofa', 'wardrobe',
    ])
    for (const { label } of Object.values(HOUSE_CATALOG.modularGroups)) expect(label.trim()).not.toBe('')
    expect(Object.keys(HOUSE_CATALOG.edges)).toHaveLength(4)
    expect(Object.keys(HOUSE_CATALOG.openings)).toHaveLength(5)
    expect(Object.keys(HOUSE_CATALOG.wallStyles)).toHaveLength(9)
    expect(Object.keys(HOUSE_CATALOG.flooringMaterials)).toHaveLength(7)
    expect(Object.keys(HOUSE_CATALOG.roomTypes)).toHaveLength(11)
    expect(HOUSE_CATALOG.presetTags).toHaveLength(20)
    const chair = floorEntity('chair_desk', 'r_bedroom', 4, 4, 90)
    expect(getFootprint(2, 1, 90)).toEqual({ w: 1, h: 2 })
    expect(entityWorldCells(chair)).toHaveLength(2)
    expect(getVisualFootprint(chair)).toEqual({ w: 1, h: 1, offsetX: 0, offsetY: 0.5 })
    expect(effectiveViewFacing(chair)).toBe('away')
    expect(effectiveSalience({ catalogId: 'custom_object', customW: 1, customH: 3 })).toBe(45)
    expect(effectiveSalience({ catalogId: 'custom_object', customW: 1, customH: 4 })).toBe(65)
    expect(effectiveViewFacing({ catalogId: 'custom_object' })).toBe('toward')
  })

  it('sanitizes draft structure and resets revision', () => {
    const bp = one()
    const floor = floorOf(bp)
    floor.idHighWaterMarks = { room: 27, edge: 20, opening: 16 }
    bp.meta.entityIdHighWaterMarks = { stool: 74 }
    const source = { ...bp, revision: 'stale', floors: [{ ...floor, rugs: [0] }] }
    expect(parseImportedBlueprint(JSON.stringify(source))).toEqual(bp)
    expect(() => parseImportedBlueprint({ ...source, schemaVersion: '2.0' })).toThrow(/schemaVersion/)
    expect(() => parseImportedBlueprint({ ...source, floors: [{}] })).toThrow(/floors/)
    expect(() => parseImportedBlueprint('{')).toThrow()
    expect(validateBlueprint({ ...source, floors: [null] }).ok).toBe(false)
  })
})
