import { parseBlueprintShape, RESERVED_FLOORS_NOTE } from './blueprint-shape.js'
import { DEFAULT_WALL_STYLE, getFurniture, HOUSE_CATALOG } from './catalog.js'
import { HOUSE_GRID_SIZE_METERS, HOUSE_MAJOR_GRID_METERS, HOUSE_MAX_GRIDS } from './geometry.js'
import { HOUSE_SCHEMA_VERSION } from './types.js'
import type { Blueprint, Edge, EdgeAxis, Entity, Facing, Floor, Opening, RoomSeed, RoomType, Rotation, WallStyle } from './types.js'

export function createEmptyBlueprint(updatedAt = new Date().toISOString()): Blueprint {
  return {
    schemaVersion: HOUSE_SCHEMA_VERSION,
    blueprintId: 'bp_new',
    revision: 0,
    meta: {
      houseName: '我的房屋', gridSizeMeters: HOUSE_GRID_SIZE_METERS, visualMajorGridMeters: HOUSE_MAJOR_GRID_METERS,
      canvasMaxGrids: { w: HOUSE_MAX_GRIDS, h: HOUSE_MAX_GRIDS }, northDirection: 'N', updatedAt,
    },
    _reservedFloorsNote: RESERVED_FLOORS_NOTE,
    floors: [{ level: 1, edges: [], openings: [], roomSeeds: [], flooring: [], entities: [] }],
  }
}

function edge(id: string, axis: EdgeAxis, x: number, y: number, span: number, kind: Edge['kind'] = 'solid_wall'): Edge {
  return { id: `e_${id}`, axis, x, y, span, kind }
}

function opening(id: string, kind: Opening['kind'], axis: EdgeAxis, x: number, y: number,
  span = HOUSE_CATALOG.openings[kind].defaultSpan): Opening {
  return { id: `op_${id}`, axis, x, y, span, kind }
}

function room(id: string, name: string, type: RoomType, x: number, y: number, wallStyle: WallStyle = DEFAULT_WALL_STYLE): RoomSeed {
  return { id, name, type, seedCell: { x, y }, wallStyle, wallOverrides: {} }
}

function floorItem(catalogId: string, parentId: string, x: number, y: number, rotation: Rotation = 0, seq = 1): Entity {
  return { id: `${catalogId}_${seq}`, catalogId, name: getFurniture(catalogId)!.defaultName, parentId, rotation, x, y }
}

function surfaceItem(catalogId: string, parentId: string, localX: number, localY: number, rotation: Rotation = 0, seq = 1): Entity {
  return { id: `${catalogId}_${seq}`, catalogId, name: getFurniture(catalogId)!.defaultName, parentId, rotation, localX, localY }
}

function wallItem(catalogId: string, parentId: string, x: number, y: number, axis: EdgeAxis, facing: Facing,
  rotation: Rotation = 0, seq = 1): Entity {
  return { id: `${catalogId}_${seq}`, catalogId, name: getFurniture(catalogId)!.defaultName, parentId, rotation, mountedEdge: { x, y, axis, facing } }
}

function withFloor(blueprintId: string, houseName: string, floor: Omit<Floor, 'level'>, updatedAt?: string,
  entityIdHighWaterMarks?: Record<string, number>): Blueprint {
  const blank = createEmptyBlueprint(updatedAt)
  return {
    ...blank, blueprintId,
    meta: { ...blank.meta, houseName, ...(entityIdHighWaterMarks ? { entityIdHighWaterMarks } : {}) },
    floors: [{ level: 1, ...floor }],
  }
}

const ONE_BEDROOM_ENTITY_MARKS = {
  sofa_3seat: 1, coffee_table: 2, kitchen_counter: 7, fridge: 1, bed_double: 1, wardrobe: 2, shower: 1, toilet: 2, sink: 2,
  wall_tv: 1, dining_table: 1, shoe_cabinet: 1, tv_stand: 1, bookshelf: 2, pot_plant: 3, floor_lamp: 4, desk_wood: 2, chair_desk: 2,
  big_fridge: 1, coffee_machine: 1, vase_flower: 1, chair_dining: 6, stool: 1, wall_ac: 1, custom_object: 2, lounge_chair: 1,
  flower_stand: 2, mop_sink: 1, water_dispenser: 2, balcony_tea_table: 1, desk_large: 1, desktop_pc: 1, drying_rack: 1,
  gas_stove: 1, sink_kitchen: 1, range_hood: 2, cookware_set: 1, knife_set: 1, table_lamp: 3, laptop: 1, nightstand: 1,
  alarm_clock: 1, washing_machine: 1,
}

export function starterOneBedroom(updatedAt?: string): Blueprint {
  const kitchen = 'r_15', bedroom = 'r_bedroom', balcony = 'r_23', dining = 'r_27', hallway = 'r_13', living = 'r_14', bath = 'r_19'
  return withFloor('bp_starter_one_bedroom', '温暖一居室', {
    edges: [
      edge('54', 'h', 0, -2, 8), edge('2', 'h', 8, 0, 8), edge('70', 'h', 16, 0, 4, 'railing'),
      edge('57', 'h', 0, 2, 8), edge('40', 'h', -4, 4, 4), edge('28', 'h', -4, 8, 4),
      edge('89', 'h', 0, 8, 8, 'virtual_divider'), edge('21', 'h', 8, 8, 4), edge('60', 'h', 12, 10, 4),
      edge('84', 'h', 16, 10, 4), edge('south', 'h', 0, 14, 12), edge('15', 'h', 12, 14, 8),
      edge('43', 'v', -4, 4, 4), edge('55', 'v', 0, -2, 4), edge('58', 'v', 0, 2, 2),
      edge('33', 'v', 0, 4, 4, 'virtual_divider'), edge('29', 'v', 0, 8, 6), edge('56', 'v', 8, -2, 2),
      edge('rooms', 'v', 8, 0, 2), edge('59', 'v', 8, 2, 6), edge('16', 'v', 12, 8, 2),
      edge('61', 'v', 12, 10, 4), edge('82', 'v', 16, 0, 10), edge('86', 'v', 20, 0, 10, 'railing'),
      edge('62', 'v', 20, 10, 4),
    ],
    openings: [
      opening('3', 'door', 'v', 12, 10, 2), opening('11', 'door', 'h', 9, 8, 2),
      opening('15', 'main_entrance', 'v', -4, 5, 2), opening('22', 'window', 'h', 2, 14, 2),
      opening('27', 'window', 'h', 4, 14, 2), opening('28', 'window', 'h', 6, 14, 2),
      opening('37', 'window', 'v', 0, -1, 2), opening('45', 'open_arch', 'v', 16, 3, 4),
      opening('46', 'open_arch', 'h', 4, 2, 4),
    ],
    roomSeeds: [
      room(kitchen, '厨房', 'kitchen', 0, 0), room(bedroom, '卧室', 'bedroom', 12, 3, 'beige'),
      room(balcony, '阳台', 'balcony', 18, 0), room(dining, '餐厅', 'dining_room', 0, 2),
      room(hallway, '玄关', 'hallway', -4, 4), room(living, '客厅', 'living_room', 0, 8),
      room(bath, '厕所', 'bathroom', 12, 10, 'gold'),
    ],
    flooring: [
      { roomId: bedroom, material: 'wood_oak' }, { roomId: hallway, material: 'carpet' },
      { roomId: living, material: 'wood_oak' }, { roomId: bath, material: 'tile_white' },
      { roomId: kitchen, material: 'tile_white' }, { roomId: balcony, material: 'tile_gray' },
      { roomId: dining, material: 'wood_oak' },
    ],
    entities: [
      floorItem('sofa_3seat', living, 5, 9, 90), floorItem('kitchen_counter', kitchen, 0, -2),
      floorItem('kitchen_counter', kitchen, 2, -2, 0, 2), floorItem('bed_double', bedroom, 11, 0),
      floorItem('shower', bath, 18, 12, 180), wallItem('wall_tv', living, 0, 9, 'v', 'E', 270),
      floorItem('dining_table', dining, 2, 4, 270), floorItem('kitchen_counter', kitchen, 4, -2, 0, 4),
      floorItem('kitchen_counter', kitchen, 0, -1, 270, 5), floorItem('kitchen_counter', kitchen, 0, 1, 180, 6),
      floorItem('shoe_cabinet', hallway, -3, 4), floorItem('tv_stand', living, 0, 9, 270),
      floorItem('bookshelf', living, 9, 13), floorItem('pot_plant', living, 11, 13),
      floorItem('wardrobe', bedroom, 12, 8, 180, 2), floorItem('sink', bath, 13, 13, 180, 2),
      floorItem('toilet', bath, 16, 12, 180, 2), floorItem('big_fridge', kitchen, 6, -2),
      floorItem('kitchen_counter', kitchen, 2, 1, 180, 7),
      surfaceItem('coffee_machine', 'kitchen_counter_7', 0, 0), surfaceItem('vase_flower', 'dining_table_1', 1, 2),
      floorItem('chair_dining', dining, 2, 3), floorItem('chair_dining', dining, 4, 3, 0, 2),
      floorItem('chair_dining', dining, 3, 6, 180, 3), floorItem('chair_dining', dining, 1, 5, 270, 4),
      floorItem('chair_dining', dining, 6, 4, 90, 5), floorItem('chair_dining', dining, 5, 6, 180, 6),
      wallItem('wall_ac', bedroom, 8, 5, 'v', 'E', 270), floorItem('lounge_chair', balcony, 16, 1, 270),
      floorItem('flower_stand', balcony, 19, 7, 90, 2), floorItem('mop_sink', balcony, 18, 9, 180),
      floorItem('water_dispenser', dining, 0, 2, 0, 2), floorItem('balcony_tea_table', balcony, 17, 0, 270),
      floorItem('desk_wood', bedroom, 8, 0, 0, 2), floorItem('chair_desk', bedroom, 8, 1, 180, 2),
      floorItem('drying_rack', balcony, 17, 4, 90), surfaceItem('gas_stove', 'kitchen_counter_2', 0, 0),
      surfaceItem('sink_kitchen', 'kitchen_counter_5', 0, 0), wallItem('range_hood', kitchen, 2, -2, 'h', 'S', 0, 2),
      surfaceItem('cookware_set', 'kitchen_counter_4', 0, 0), surfaceItem('knife_set', 'kitchen_counter_6', 0, 0),
      surfaceItem('laptop', 'desk_wood_2', 0, 0), surfaceItem('table_lamp', 'desk_wood_2', 1, 0, 0, 3),
      floorItem('nightstand', bedroom, 15, 0), surfaceItem('alarm_clock', 'nightstand_1', 0, 0),
      floorItem('washing_machine', balcony, 16, 8, 180), floorItem('coffee_table', living, 2, 9, 90, 2),
    ],
    idHighWaterMarks: { room: 27, edge: 90, opening: 47 },
  }, updatedAt, ONE_BEDROOM_ENTITY_MARKS)
}

export function starterTwoBedroom(updatedAt?: string): Blueprint {
  const living = 'r_living'
  const kitchen = 'r_kitchen'
  const bedroom = 'r_bedroom'
  const study = 'r_study'
  const bathroom = 'r_bathroom'
  const balcony = 'r_balcony'
  return withFloor('bp_starter_two_bedroom', '日光两居室', {
    edges: [
      edge('north', 'h', 0, 0, 24), edge('west', 'v', 0, 0, 16),
      edge('south', 'h', 0, 16, 18), edge('east', 'v', 24, 0, 10),
      edge('railing_s', 'h', 18, 16, 6, 'railing'), edge('railing_e', 'v', 24, 10, 6, 'railing'),
      edge('rooms', 'v', 9, 0, 16), edge('kitchen', 'h', 0, 6, 9), edge('bed', 'h', 9, 5, 15),
      edge('south_rooms', 'h', 9, 10, 15), edge('balcony', 'v', 18, 10, 6),
    ],
    openings: [
      opening('main', 'main_entrance', 'h', 2, 16), opening('kitchen', 'open_arch', 'h', 5, 6),
      opening('bedroom', 'door', 'h', 13, 5), opening('study', 'door', 'v', 9, 7),
      opening('bathroom', 'door', 'v', 9, 12), opening('balcony', 'door', 'h', 20, 10),
      opening('living_window', 'floor_window', 'v', 0, 8, 4), opening('bedroom_window', 'window', 'h', 17, 0, 4),
    ],
    roomSeeds: [
      room(living, '客厅', 'living_room', 2, 10), room(kitchen, '厨房', 'kitchen', 3, 3),
      room(bedroom, '主卧', 'bedroom', 13, 2), room(study, '次卧书房', 'study', 17, 7),
      room(bathroom, '卫浴', 'bathroom', 12, 12), room(balcony, '阳台', 'balcony', 21, 13),
    ],
    flooring: [
      { roomId: living, material: 'wood_oak' }, { roomId: kitchen, material: 'tile_white' },
      { roomId: bedroom, material: 'wood_dark' }, { roomId: study, material: 'wood_oak' },
      { roomId: bathroom, material: 'tile_white' }, { roomId: balcony, material: 'tile_gray' },
    ],
    entities: [
      floorItem('sofa_3seat', living, 1, 12), floorItem('coffee_table', living, 1, 9),
      floorItem('kitchen_counter', kitchen, 1, 1), floorItem('kitchen_counter', kitchen, 3, 1, 0, 2),
      floorItem('big_fridge', kitchen, 6, 1), floorItem('bed_double', bedroom, 18, 1),
      floorItem('wardrobe', bedroom, 9, 0), floorItem('bed_single', study, 22, 6),
      floorItem('desk_wood', study, 15, 6), floorItem('shower', bathroom, 15, 13),
      floorItem('toilet', bathroom, 14, 11), floorItem('sink', bathroom, 10, 15),
      floorItem('pot_plant', balcony, 23, 15),
    ],
  }, updatedAt)
}

/** Parse an imported draft, not a publication. The server assigns the revision on publish. */
export function parseImportedBlueprint(source: unknown): Blueprint {
  const value: unknown = typeof source === 'string' ? JSON.parse(source) : source
  const draft = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? { ...value, revision: 0, _reservedFloorsNote: RESERVED_FLOORS_NOTE } : value
  const result = parseBlueprintShape(draft)
  if (!result.success) {
    const field = result.error.issues[0]?.path.map(String).join('.')
    throw new Error(field ? `图纸导入失败：${field} 字段无效` : '图纸导入失败：不是有效的图纸对象')
  }
  return result.data
}
