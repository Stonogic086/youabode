import { deflateSync } from 'node:zlib'
import { buildL3ExportLayout } from '../house-web/core/l3-export-layout.js'
import { entityWorldCells, segmentEnd, unitEdges, unitEdgeKey, adjacentCells } from './geometry.js'
import type { BakedHouse, Blueprint, Point, Segment } from './types.js'

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index
  for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  return crc
})

function chunk(type: string, data: Buffer) {
  const result = Buffer.alloc(data.length + 12)
  result.writeUInt32BE(data.length)
  result.write(type, 4, 'ascii')
  data.copy(result, 8)
  let crc = 0xffffffff
  for (const byte of result.subarray(4, -4)) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 255]!
  result.writeUInt32BE((crc ^ 0xffffffff) >>> 0, result.length - 4)
  return result
}

const marks = {
  '1': ['010', '110', '010', '010', '111'],
  m: ['00000', '00000', '11011', '10101', '10101'],
  北: ['01000100', '01000101', '11000110', '01000100', '01000101', '11000110', '01000000'],
  '↑': ['00100', '01110', '10101', '00100', '00100', '00100', '00100'],
} as const

/** Geometry-only Node fallback. Browser export uses the same layout with the full Canvas renderer. */
export function renderHouseL3Png(blueprint: Blueprint, baked: Pick<BakedHouse, 'roomCells'>): Buffer | null {
  const layout = buildL3ExportLayout(blueprint)
  if (!layout) return null
  const { width, height } = layout.size
  if (!Number.isSafeInteger(width * height) || width * height > 12_000_000) return null
  const stride = width + 1
  const pixels = Buffer.alloc(stride * height, 255)
  for (let y = 0; y < height; y++) pixels[y * stride] = 0 // PNG filter byte
  const fit = (value: number, limit: number) => Math.max(0, Math.min(limit, Math.round(value)))
  function rect(x: number, y: number, w: number, h: number, gray: number) {
    const left = fit(x, width), right = fit(x + w, width)
    const top = fit(y, height), bottom = fit(y + h, height)
    for (let row = top; row < bottom; row++) pixels.fill(gray, row * stride + left + 1, row * stride + right + 1)
  }
  function box(x: number, y: number, w: number, h: number, gray = 25) {
    rect(x, y, w, 1, gray); rect(x, y + h - 1, w, 1, gray)
    rect(x, y, 1, h, gray); rect(x + w - 1, y, 1, h, gray)
  }
  const { scale } = layout.viewport
  const floor = layout.blueprint.floors[0]
  const origin = { x: (width - (layout.bounds.maxX - layout.bounds.minX) * scale) / 2,
    y: (height - (layout.bounds.maxY - layout.bounds.minY) * scale) / 2 }
  const pixel = (p: Point) => ({ x: (p.x - layout.bounds.minX) * scale + origin.x,
    y: (p.y - layout.bounds.minY) * scale + origin.y })
  function bar(segment: Segment, w: number, gray: number, offset = 0, margin = 0) {
    const a = pixel(segment), b = pixel(segmentEnd(segment))
    if (segment.axis === 'h') rect(a.x + margin, a.y - w / 2 + offset, b.x - a.x - margin * 2, w, gray)
    else rect(a.x - w / 2 + offset, a.y + margin, w, b.y - a.y - margin * 2, gray)
  }
  const floorLayers = new Set(floor.flooring.map(layer => layer.roomId))
  const materialRooms = new Set(layout.wallMaterialLabels.map(label => label.roomId))
  const occupied = new Map<string, string>()
  for (const [roomId, cells] of Object.entries(baked.roomCells)) for (const cell of cells) {
    occupied.set(`${cell.x},${cell.y}`, roomId)
    const { x, y } = pixel(cell)
    rect(x, y, scale, scale, floorLayers.has(roomId) ? 231 : 245)
  }
  const openings = new Set(floor.openings.flatMap(unitEdges).map(unitEdgeKey))
  for (const edge of floor.edges) for (const unit of unitEdges(edge)) {
    if (openings.has(unitEdgeKey(unit))) continue
    const line = { ...unit, span: 1 }
    for (const [i, cell] of adjacentCells(unit).entries()) {
      if (materialRooms.has(occupied.get(`${cell.x},${cell.y}`) ?? '')) bar(line, 5, 145, i === 0 ? -5 : 5)
    }
  }
  for (const edge of floor.edges) for (const unit of unitEdges(edge)) {
    if (!openings.has(unitEdgeKey(unit))) bar({ ...unit, span: 1 }, 6, 20)
  }
  for (const opening of floor.openings) {
    const glazed = opening.kind === 'window' || opening.kind === 'floor_window' || opening.kind === 'open_arch'
    bar(opening, glazed ? 4 : 2, 95, 0, 2)
  }
  const entities = new Map(floor.entities.map(entity => [entity.id, entity]))
  for (const entity of floor.entities) {
    const cells = entityWorldCells(entity, entities.get(entity.parentId)).map(pixel)
    if (!cells.length) continue
    const x = Math.min(...cells.map(cell => cell.x)) + 3, y = Math.min(...cells.map(cell => cell.y)) + 3
    const w = Math.max(...cells.map(cell => cell.x)) + scale - x - 3, h = Math.max(...cells.map(cell => cell.y)) + scale - y - 3
    rect(x, y, w, h, 207)
    box(x, y, w, h, 70)
  }
  function mark(text: string, at: Point, align: 'left' | 'center' | 'right') {
    const unit = 2
    const glyphs = [...text].map(c => marks[c as keyof typeof marks])
    const w = glyphs.reduce((sum, glyph) => sum + ((glyph?.[0]?.length ?? 2) + 1) * unit, -unit)
    let x = at.x - (align === 'center' ? w / 2 : align === 'right' ? w : 0)
    for (const glyph of glyphs) {
      glyph?.forEach((row, y) => [...row].forEach((bit, i) => { if (bit === '1') rect(x + i * unit, at.y + (y - glyph.length / 2) * unit, unit, unit, 20) }))
      x += ((glyph?.[0]?.length ?? 2) + 1) * unit
    }
  }
  const { north, scaleGrid } = layout
  box(scaleGrid.topLeft.x, scaleGrid.topLeft.y, scaleGrid.side, scaleGrid.side)
  for (const label of [north, scaleGrid.topLabel, scaleGrid.rightLabel]) mark(label.text, label.at, label.align)
  const labels = new Map(layout.wallMaterialLabels.map(label => [label.roomId, label.text]))
  const roomNames = floor.roomSeeds.filter(room => Object.hasOwn(baked.roomCells, room.id) && Boolean(baked.roomCells[room.id]?.length))
    .map(room => `${room.name}${labels.has(room.id) ? ` ${labels.get(room.id)}` : ''}`).join('\n')
  const text = Buffer.from(`Rooms\0\0\0\0\0${roomNames}`)
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  return Buffer.concat([signature, chunk('IHDR', header), chunk('iTXt', text), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))])
}
