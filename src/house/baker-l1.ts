import { ANCHOR_SALIENCE_THRESHOLD, DEFAULT_WALL_STYLE, HOUSE_CATALOG } from './catalog.js'
import { HOUSE_GRID_SIZE_METERS } from './geometry.js'
import type { BakedHouse } from './types.js'
import { compareId, edgeFacing, edgeSides, OPPOSITE, type Direction } from './baker-grid.js'
import { distanceToUnits, itemDistance, type Index, type Item, type Items } from './baker-prepass.js'
import type { Room, Scene } from './baker-scene.js'
import { otherRoom, searchTopology, type Transition, type PublishedWalkable as Walkable } from './baker-walkable.js'

export const CELL_AREA = HOUSE_GRID_SIZE_METERS ** 2
const compass = { S: '南', E: '东', W: '西', N: '北' } as const
const directions = Object.keys(compass) as Direction[]
const BUDGET = 5
const COMPACT_CODE_POINT_BUDGET = 530
const compactTypes = { hallway: '走廊', storage: '储藏室', guest_room: '客房', bathroom: '客卫', other: '其他' } as const

const daylightPriority = { railing: 0, open_arch: 1, window: 2, floor_window: 3 } as const
type Daylight = { faces: Map<Direction, keyof typeof daylightPriority>; ratio: number; units: number[]; lightwell: boolean }
function directDaylight(scene: Scene, room: Room, indoorCells: ReadonlySet<number>, lightwellCells: ReadonlySet<number>) {
  const units: number[] = [], faces: Daylight['faces'] = new Map()
  let outside = 0, lightwell = false
  for (const key of room.edgeKeys) {
    const [a, b] = edgeSides(key), cell = room.cellSet.has(a) ? a : b, other = a === cell ? b : a
    if (lightwellCells.has(other)) {
      const edge = scene.edges.get(key)!, opening = scene.openings.get(key)
      if (opening && (opening.kind === 'window' || opening.kind === 'floor_window')
          || (edge.kind === 'railing' || edge.kind === 'glass_partition') && !opening) {
        outside++
        lightwell = true
        units.push(key)
      }
      continue
    }
    if (indoorCells.has(other)) continue
    outside++
    const edge = scene.edges.get(key)!, opening = scene.openings.get(key)
    const kind = opening && (opening.kind === 'window' || opening.kind === 'floor_window' || opening.kind === 'open_arch') ? opening.kind :
      edge.kind === 'railing' && !opening ? edge.kind : null
    if (!kind) continue
    const direction = OPPOSITE[edgeFacing(key, cell)]
    const previous = faces.get(direction)
    if (!previous || daylightPriority[kind] > daylightPriority[previous]) faces.set(direction, kind)
    units.push(key)
  }
  return { faces, outside, units, lightwell }
}

function roomDaylight(scene: Scene, indoorCells: ReadonlySet<number>, lightwellCells: ReadonlySet<number>) {
  const direct = new Map(scene.rooms.map(room => [room.id, directDaylight(scene, room, indoorCells, lightwellCells)]))
  const cellToRoomId = new Map(Array.from(scene.cells, ([cell, room]) => [cell, room.id] as const))
  const illumination = new Map<string, Daylight>()
  for (const room of scene.rooms) {
    const light = direct.get(room.id)!
    const faces = new Map(light.faces), units = [...light.units]
    let borrowed = 0
    for (const key of room.edgeKeys) {
      if (scene.openings.get(key)?.kind !== 'open_arch') continue
      const [a, b] = edgeSides(key), cell = room.cellSet.has(a) ? a : b, other = a === cell ? b : a
      if (!indoorCells.has(other)) continue
      const neighborId = cellToRoomId.get(other)
      if (!neighborId || neighborId === room.id || (!direct.get(neighborId)!.faces.size && !direct.get(neighborId)!.lightwell)) continue
      const direction = OPPOSITE[edgeFacing(key, cell)]
      if (faces.has(direction)) continue
      faces.set(direction, 'open_arch')
      units.push(key)
      borrowed++
    }
    const total = light.outside + borrowed
    illumination.set(room.id, { faces, ratio: total ? units.length / total : 0, units, lightwell: light.lightwell })
  }
  return { direct, illumination }
}

function lightLabel(light: Daylight): string {
  const { faces, lightwell } = light
  if (!faces.size) return lightwell ? '天井采光' : '无窗'
  let base: string | null = null
  for (const [a, b] of [['S', 'N'], ['E', 'W']] as const) {
    if (faces.size === 2 && faces.get(a) === 'window' && faces.get(b) === 'window') {
      base = `${compass[a]}${compass[b]}双窗`
      break
    }
  }
  base ??= directions.flatMap(d => {
    const kind = faces.get(d)
    return !kind ? [] : [`${compass[d]}${kind === 'floor_window' ? '侧落地窗' : kind === 'railing' ? '侧栏杆采光' :
      kind === 'open_arch' ? '玻璃门' : '窗'}`]
  }).join('、')
  return lightwell ? `${base}、天井采光` : base
}

function nextDoor(scene: Scene, walk: Walkable, room: Room): boolean {
  const neighbors = new Set(walk.adjacent.get(room.id)!.map(link => otherRoom(link, room.id)))
  return neighbors.size === 1 && scene.roomById.get([...neighbors][0]!)?.type === 'bedroom'
}

function overlapsTags(items: Item[], left: string, right: string): [Item, Item] | undefined {
  for (const a of items) if (a.tags.includes(left)) for (const b of items) {
    if (a !== b && b.tags.includes(right) && itemDistance(a, b) <= 3) return [a, b]
  }
  return undefined
}

type Matrix = BakedHouse['shortestPathEntryMatrix']
type RuleInput = { room: Room; light: Daylight; breeze: boolean; density: number; depth: number;
  exclusive: boolean; pieces: Item[]; transit: string[] }
type Feature = { dimension: number; score: number; text: string; key: string }
type Rule = { dimension: number; score: number; render: (info: RuleInput) => string | false | undefined }
const rules: Rule[] = [
  { dimension: 0, score: 84, render: ({ room, breeze }) => breeze && `${room.name}经两侧相对采光面形成穿堂通风路径。` },
  { dimension: 0, score: 65, render: ({ room, light }) => (light.ratio >= .18 || [...light.faces.values()].includes('floor_window')) &&
    `${room.name}有${lightLabel(light)}，自然采光充足。` },
  { dimension: 1, score: 85, render: ({ room, exclusive }) => room.type === 'bathroom' && exclusive && `${room.name}只由卧室进入，形成专属卫浴。` },
  { dimension: 1, score: 60, render: ({ room, depth }) => depth >= 2 && Number.isFinite(depth) &&
    ['bedroom', 'study', 'guest_room'].includes(room.type) && `${room.name}离入户门有${depth}重房间过渡，私密性较好。` },
  { dimension: 2, score: 110, render: ({ room }) => HOUSE_CATALOG.wallStyles[room.wallStyle].tier === 'special' &&
    `${room.name}的${HOUSE_CATALOG.wallStyles[room.wallStyle].label}很醒目。` },
  { dimension: 2, score: 53, render: ({ room, density }) => density >= .44 && `${room.name}家具集中，占地接近房间的一半。` },
  { dimension: 3, score: 75, render: ({ room, light, pieces }) => {
    const desk = pieces.find(item => item.tags.includes('work') && distanceToUnits(item, light.units) <= 3)
    return desk && `${room.name}的${desk.display}靠近采光面，可作靠窗工作位。`
  } },
  { dimension: 3, score: 69, render: ({ room, pieces }) => {
    const pair = overlapsTags(pieces, 'books', 'sit')
    return pair && `${room.name}的${pair[0].display}旁有${pair[1].display}，形成阅读角。`
  } },
  { dimension: 3, score: 58, render: ({ room, pieces }) => {
    const pair = overlapsTags(pieces, 'sleep', 'light')
    return pair && `${room.name}的${pair[0].display}旁有${pair[1].display}，可作床边照明。`
  } },
  { dimension: 4, score: 94, render: ({ transit }) => transit.length > 0 && `${transit[0]}。` },
  { dimension: 4, score: 76, render: ({ room, pieces }) => {
    const gear = pieces.find(item => item.tags.includes('kitchen_gear'))
    return gear && room.type === 'bedroom' && `${room.name}还摆了${gear.display}，把厨房用具带进了卧室。`
  } },
]

function motions(scene: Scene, walk: Walkable, visible: Set<string>): string[] {
  const links = walk.transitions.filter(link => visible.has(link.roomA) && visible.has(link.roomB) ||
    link.kind === 'virtual_divider' && !link.clearUnits.length)
  const primary = [...scene.rooms].sort((a, b) => {
    const size = (room: Room) => new Set(walk.adjacent.get(room.id)!.map(link => otherRoom(link, room.id))).size
    return size(b) - size(a) || Number(b.id === walk.main.roomId) - Number(a.id === walk.main.roomId) || compareId(a.id, b.id)
  })[0]!
  const name = (id: string) => scene.roomById.get(id)!.name
  const label = (link: Transition) => link.kind === 'virtual_divider' ? link.clearUnits.length ? '开放式直连' : '通道受阻' :
    link.clearUnits.length ? link.kind === 'open_arch' ? '玻璃推拉门通' : '门通' : '通道受阻'
  const hubLinks = links.filter(link => link.roomA === primary.id || link.roomB === primary.id)
  const front = new Set(hubLinks.map(link => otherRoom(link, primary.id))).size >= 2 ? hubLinks : []
  const lines = front.length ? [`- ${primary.name} ↔ ${front.map(link => `${name(otherRoom(link, primary.id))}（${label(link)}）`).join('、')}`] : []
  for (const link of links) if (!front.includes(link)) lines.push(`- ${name(link.roomA)} ↔ ${name(link.roomB)}（${label(link)}）`)
  const folded = walk.transitions.length - links.length
  if (folded) lines.push(`- 另有${folded}处连接次要空间的通道。`)
  return lines
}

export function bakeL1(_houseName: string, scene: Scene, walk: Walkable, items: Items, index: Index, matrix: Matrix,
  indoorCells: ReadonlySet<number>, lightwellCells: ReadonlySet<number> = new Set()): string {
  const hub = walk.main.roomId, depths = searchTopology(walk, hub, false), compact = scene.rooms.length > 10
  const list = [scene.roomById.get(hub)!, ...scene.rooms.filter(room => room.id !== hub)]
  const { direct, illumination } = roomDaylight(scene, indoorCells, lightwellCells)
  const visible = new Set<string>(), folded = new Map<string, number>(), highlights: Feature[] = []
  const lines: string[] = []
  for (const room of list) {
    const exclusive = nextDoor(scene, walk, room)
    if (compact && room.id !== hub && Object.hasOwn(compactTypes, room.type) && !(room.type === 'bathroom' && exclusive)) {
      const type = compactTypes[room.type as keyof typeof compactTypes]
      folded.set(type, (folded.get(type) ?? 0) + 1)
      continue
    }
    visible.add(room.id)
    const area = room.cells.length * CELL_AREA, light = illumination.get(room.id)!
    const pieces = items.visible.get(room.id)!
    const anchors = [...index.anchorsByRoom.get(room.id)!.filter(item => item.salience >= ANCHOR_SALIENCE_THRESHOLD),
      ...pieces.filter(item => item.catalogId === 'pet_bed')]
      .sort((a, b) => b.salience - a.salience || compareId(a.id, b.id))
    const wall = room.wallStyle === DEFAULT_WALL_STYLE ? '' : `，${HOUSE_CATALOG.wallStyles[room.wallStyle].label}`
    const budget = compact ? Math.min(BUDGET, Math.max(1, Math.floor(28 / scene.rooms.length))) : BUDGET
    const listing = anchors.length ? `：${compact ? '' : '主要摆有'}${anchors.slice(0, budget).map(item => item.display).join('、')}${anchors.length > budget ? '等' : ''}。` : '。'
    lines.push(`- ${room.name}（${area < 6 ? '紧凑' : area <= 14 ? '适中' : '宽敞'}${wall}，${lightLabel(light)}）${listing}`)
    // An interior opening used for borrowed light adds no exterior ventilation face.
    const breeze = [...direct.get(room.id)!.faces.keys()].some(facing =>
      list.some(other => direct.get(other.id)!.faces.has(OPPOSITE[facing]) && matrix[room.id]![other.id]!.reachable))
    const density = pieces.reduce((sum, item) => sum + (item.placement === 'floor' ? item.keys.length : 0), 0) / room.cells.length
    const depth = room.id === hub ? 0 : depths.get(room.id)?.steps ?? Infinity
    const transit = walk.adjacent.get(room.id)!.flatMap(link => {
      const target = otherRoom(link, room.id), step = matrix[room.id]![target]!
      return !step.reachable && step.blockedReason ? [step.blockedReason] : []
    })
    for (const [key, rule] of rules.entries()) {
      const text = rule.render({ room, light, breeze, density, depth, exclusive, pieces, transit })
      if (text) highlights.push({ dimension: rule.dimension, score: rule.score, text, key: `${room.id}:${key}` })
    }
  }
  if (folded.size) lines.push(`- 其余次要空间（含${[...folded.keys()].join('、')}共${[...folded.values()].reduce((a, b) => a + b, 0)}间）已折叠。`)
  const counts = new Map<number, number>(), points: string[] = []
  for (const item of highlights.sort((a, b) => b.score - a.score || compareId(a.key, b.key))) {
    if ((counts.get(item.dimension) ?? 0) >= 2 || points.includes(item.text)) continue
    points.push(item.text)
    counts.set(item.dimension, (counts.get(item.dimension) ?? 0) + 1)
    if (points.length === BUDGET) break
  }
  const overview = [`【你住在这样一间房子里】\n${lines.join('\n')}`,
    `【房间动线】\n${motions(scene, walk, visible).join('\n') || '- 无跨房连接。'}`].join('\n\n')
  const prefix = `${overview}\n\n【布局特点】\n`
  const render = () => prefix + (points.length ? points.map(point => `- ${point}`).join('\n') : '- 无额外显著特点。')
  // Drop the lowest weighted optional highlights first. Preserve the room and route facts.
  if (compact) while (points.length > 1 && [...render()].length > COMPACT_CODE_POINT_BUDGET) points.pop()
  return render()
}
