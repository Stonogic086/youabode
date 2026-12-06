import { EXTENDED_FURNITURE, furniture } from './catalog-extended.js'
import { HOUSE_SCHEMA_VERSION } from './types.js'
import type { Catalog, Entity, FurnitureCatalogEntry, ModularRole, ViewFacing } from './types.js'

const seat = { viewFacing: 'away' } as const
const surface = { placement: 'surface' } as const
const wall = { placement: 'wall' } as const

// Workbook: house_editor_catalog.xlsx. Logical dimensions are in 0.5m cells.
export const HOUSE_CATALOG: Catalog = {
  schemaVersion: HOUSE_SCHEMA_VERSION,
  furniture: {
    bed_double: furniture('双人床', 4, 4, 95, ['sleep', 'rest'], { measureWord: '张' }),
    bed_single: furniture('单人床', 2, 4, 85, ['sleep', 'rest'], { measureWord: '张' }),
    sofa_3seat: furniture('三人沙发', 4, 2, 90, ['sit', 'rest'], { ...seat, measureWord: '张' }),
    sofa_single: furniture('单人沙发', 2, 2, 65, ['sit', 'rest'], { ...seat, measureWord: '张' }),
    chair_desk: furniture('办公椅', 2, 1, 45, ['sit', 'work'], {
      ...seat, visualW: 1, visualH: 1, modularGroup: 'desk', modularRole: 'accessory', measureWord: '把',
    }),
    chair_dining: furniture('餐椅', 1, 1, 40, ['sit'], { ...seat, modularGroup: 'dining', modularRole: 'accessory', measureWord: '把' }),
    stool: furniture('凳子', 1, 1, 35, ['sit'], { ...seat, measureWord: '把' }),
    toilet: furniture('马桶', 1, 2, 70, ['sit', 'wash'], { ...seat, measureWord: '个' }),
    wardrobe: furniture('衣柜', 4, 2, 80, ['storage'], { modularGroup: 'wardrobe', modularRole: 'primary', measureWord: '组' }),
    desk_wood: furniture('书桌', 2, 1, 75, ['work', 'surface', 'study'], { modularGroup: 'desk', modularRole: 'primary', measureWord: '张' }),
    dining_table: furniture('餐桌', 2, 4, 75, ['surface'], { modularGroup: 'dining', modularRole: 'primary', measureWord: '张' }),
    extensible_table: furniture('方形桌', 2, 2, 65, ['surface'], { modularGroup: 'dining', modularRole: 'primary', measureWord: '张' }),
    coffee_table: furniture('茶几', 4, 2, 65, ['surface'], { measureWord: '张' }),
    bookshelf: furniture('书架', 2, 1, 65, ['hobby', 'books', 'storage'], { measureWord: '个' }),
    tv_stand: furniture('电视柜', 4, 1, 70, ['surface', 'storage'], { measureWord: '个' }),
    shoe_cabinet: furniture('鞋柜', 2, 1, 60, ['storage', 'surface'], { measureWord: '个' }),
    kitchen_counter: furniture('橱柜台面', 2, 1, 70, ['cook', 'surface'], { modularGroup: 'kitchen_counter', modularRole: 'primary', measureWord: '组' }),
    fridge: furniture('冰箱', 1, 1, 70, ['appliance', 'kitchen_gear'], { measureWord: '台' }),
    big_fridge: furniture('双开门冰箱', 2, 1, 75, ['appliance', 'kitchen_gear'], { measureWord: '台' }),
    shower: furniture('淋浴间', 2, 2, 75, ['wash'], { measureWord: '个' }),
    sink: furniture('洗手台', 2, 1, 65, ['wash', 'surface'], { measureWord: '个' }),
    floor_lamp: furniture('落地灯', 1, 1, 35, ['light', 'cozy'], { measureWord: '盏' }),
    pot_plant: furniture('盆栽', 1, 1, 30, ['cozy'], { measureWord: '盆' }),
    vase_flower: furniture('带花花瓶', 1, 1, 30, ['cozy'], { ...surface, measureWord: '个' }),
    coffee_machine: furniture('胶囊咖啡机', 1, 1, 30, ['drink', 'kitchen_gear', 'noisy'], { ...surface, measureWord: '台' }),
    wall_ac: furniture('挂式空调', 2, 1, 40, ['appliance'], { ...wall, measureWord: '台' }),
    wall_tv: furniture('挂墙电视', 4, 1, 70, ['appliance', 'hobby'], { ...wall, measureWord: '台' }),
    wall_art: furniture('挂画', 2, 1, 30, ['cozy'], { ...wall, measureWord: '幅' }),
    custom_object: furniture('自定义物件', 2, 2, null, ['custom'], { allowResize: true, minGrids: 1, maxGrids: 12, measureWord: '个' }),
    ...EXTENDED_FURNITURE,
  },
  modularGroups: {
    kitchen_counter: { label: '橱柜组' },
    dining: { label: '餐桌椅组' },
    desk: { label: '书桌组' },
    sofa: { label: '沙发组' },
    wardrobe: { label: '衣柜组' },
    bar_counter: { label: '吧台组' },
    flower_bed: { label: '花圃组' },
    flower_stand: { label: '花架组' },
  },
  edges: {
    solid_wall: { label: '实墙', allowExterior: true, blocksWalking: true, blocksSight: true, allowWallMount: true, exteriorDaylight: false },
    glass_partition: { label: '玻璃隔断', allowExterior: true, blocksWalking: true, blocksSight: false, allowWallMount: false, exteriorDaylight: false },
    railing: { label: '栏杆', allowExterior: true, blocksWalking: true, blocksSight: false, allowWallMount: false, exteriorDaylight: true },
    virtual_divider: { label: '隐形分区线', allowExterior: false, blocksWalking: false, blocksSight: false, allowWallMount: false, exteriorDaylight: false },
  },
  openings: {
    main_entrance: { label: '入户大门', defaultSpan: 2, edgeKinds: ['solid_wall'], allowExterior: true, allowInterior: false, passable: true, exteriorDaylight: false },
    door: { label: '普通门', defaultSpan: 2, edgeKinds: ['solid_wall', 'glass_partition'], allowExterior: true, allowInterior: true, passable: true, exteriorDaylight: false },
    open_arch: { label: '玻璃推拉门', defaultSpan: 4, edgeKinds: ['solid_wall'], allowExterior: false, allowInterior: true, passable: true, exteriorDaylight: true },
    window: { label: '窗', defaultSpan: 2, edgeKinds: ['solid_wall'], allowExterior: true, allowInterior: true, passable: false, exteriorDaylight: true },
    floor_window: { label: '落地窗', defaultSpan: 4, edgeKinds: ['solid_wall'], allowExterior: true, allowInterior: true, passable: false, exteriorDaylight: true },
  },
  wallStyles: {
    white: { label: '白墙', tier: 'default', color: '#FFFFFF' },
    beige: { label: '米黄墙', tier: 'normal', color: '#F3E5AB' },
    red: { label: '红墙', tier: 'normal', color: '#C94A4A' },
    blue: { label: '蓝墙', tier: 'normal', color: '#6B9AC4' },
    green: { label: '绿墙', tier: 'normal', color: '#7BA07B' },
    purple: { label: '紫墙', tier: 'normal', color: '#9B7EBD' },
    concrete: { label: '水泥毛坯墙', tier: 'special', color: '#9E9E9E', pattern: 'concrete' },
    gold: { label: '纯金墙面', tier: 'special', color: '#FFD700', pattern: 'metallic' },
    war_brick: { label: '伊拉克战损砖墙', tier: 'special', color: '#8B5A3C', pattern: 'broken_brick' },
  },
  flooringMaterials: {
    wood_oak: '浅木地板', wood_dark: '深木地板', tile_white: '白瓷砖', tile_gray: '灰瓷砖',
    concrete_floor: '水泥地', tatami: '榻榻米', carpet: '地毯',
  },
  roomTypes: {
    living_room: '客厅', bedroom: '卧室', kitchen: '厨房', bathroom: '卫浴', study: '书房',
    dining_room: '餐厅', balcony: '阳台', hallway: '走廊/玄关', storage: '储藏室', guest_room: '客房', other: '其他',
  },
  presetTags: [
    'sleep', 'sit', 'rest', 'work', 'study', 'surface', 'cook', 'kitchen_gear', 'drink', 'hobby',
    'books', 'pet', 'storage', 'light', 'appliance', 'wash', 'tall', 'noisy', 'cozy', 'custom',
  ],
}

export const ANCHOR_SALIENCE_THRESHOLD = 60
export const DEFAULT_WALL_STYLE = 'white' as const

export function getFurniture(catalogId: string): FurnitureCatalogEntry | undefined {
  return Object.hasOwn(HOUSE_CATALOG.furniture, catalogId) ? HOUSE_CATALOG.furniture[catalogId] : undefined
}

export function getEntityBaseSize(entity: Pick<Entity, 'catalogId' | 'customW' | 'customH'>): { w: number; h: number } {
  const entry = getFurniture(entity.catalogId)
  return {
    w: (entry?.allowResize ? entity.customW : undefined) ?? entry?.baseW ?? 0,
    h: (entry?.allowResize ? entity.customH : undefined) ?? entry?.baseH ?? 0,
  }
}

export function effectiveSalience(entity: Pick<Entity, 'catalogId' | 'customW' | 'customH'>): number {
  if (entity.catalogId === 'custom_object') {
    const { w, h } = getEntityBaseSize(entity)
    return w * h >= 4 ? 65 : 45
  }
  return getFurniture(entity.catalogId)?.salience ?? 0
}

export function effectiveViewFacing(entity: Pick<Entity, 'catalogId'>): ViewFacing {
  return entity.catalogId === 'custom_object' ? 'toward' : getFurniture(entity.catalogId)?.viewFacing ?? 'toward'
}

export function effectiveTags(entity: Pick<Entity, 'catalogId' | 'customTags'>): readonly string[] {
  const tags = getFurniture(entity.catalogId)?.tags ?? []
  return entity.catalogId === 'custom_object' && entity.customTags?.length
    ? [...new Set([...tags, ...entity.customTags])]
    : tags
}

export function getModularRole(catalogId: string): ModularRole {
  return getFurniture(catalogId)?.modularRole ?? 'primary'
}

export function getModularGroupLabel(groupId: string): string {
  const groups = HOUSE_CATALOG.modularGroups
  return Object.hasOwn(groups, groupId) ? groups[groupId]!.label : groupId
}

export function effectiveEntityName(entity: Pick<Entity, 'catalogId' | 'name' | 'petVariant'>, fallback?: string): string {
  const base = entity.name || fallback || getFurniture(entity.catalogId)?.defaultName || entity.catalogId
  if (entity.catalogId !== 'pet_bed' || !entity.petVariant) return base
  const prefix = entity.petVariant === 'cat' ? '带猫的' : '带狗的'
  return base.startsWith(prefix) ? base : `${prefix}${base}`
}
