import { floodFillRooms } from '../../house/flood-fill.ts'
import { cellKey } from '../../house/geometry.ts'
import type { Blueprint, FlooringMaterial, Point, RoomSeed, ValidationIssue } from '../../house/types.ts'
import { validateBlueprint } from '../../house/validator.ts'
import { replaceEditorFloor } from './editor-ids.ts'

export type RoomProperties = Partial<Pick<RoomSeed, 'name' | 'type' | 'note' | 'wallStyle'>> & {
  /** Null removes the current floor finish. Omitted leaves it untouched. */
  flooring?: FlooringMaterial | null
}

export function roomAtPoint(blueprint: Blueprint, point: Point): RoomSeed | undefined {
  const floor = blueprint.floors[0]
  const id = floodFillRooms(floor).roomIdByCell.get(cellKey({ x: Math.floor(point.x), y: Math.floor(point.y) }))
  return floor.roomSeeds.find(room => room.id === id)
}

export function updateRoom(
  blueprint: Blueprint, roomId: string, properties: RoomProperties,
): { blueprint: Blueprint; issues: ValidationIssue[] } {
  const floor = blueprint.floors[0]
  const room = floor.roomSeeds.find(item => item.id === roomId)
  if (!room) return { blueprint, issues: [] }
  const { flooring: material, ...patch } = properties
  const proposed = { ...room, ...patch }
  const currentFlooring = floor.flooring.find(layer => layer.roomId === roomId)
  let flooring = floor.flooring
  if (material === null) flooring = flooring.filter(layer => layer.roomId !== roomId)
  else if (material !== undefined) {
    const layer = { roomId, material }
    flooring = currentFlooring ? flooring.map(item => item === currentFlooring ? layer : item) : [...flooring, layer]
  }
  const namesOrNoteChanged = proposed.name !== room.name || proposed.note !== room.note
  if (namesOrNoteChanged) {
    // Check this room after all the others so a duplicate-name issue always targets the edit.
    const roomSeeds = [...floor.roomSeeds.filter(item => item !== room), proposed]
    const validation = validateBlueprint({ ...blueprint, floors: [{ ...floor, roomSeeds, flooring }] })
    const issues = validation.blockingErrors.filter(issue => issue.targetType === 'room' && issue.targetId === roomId
      && (issue.code === 'duplicate_room_name' || issue.code === 'room_name_length' || issue.code === 'room_note_length'))
    if (issues.length) return { blueprint, issues }
  }
  const roomSeeds = floor.roomSeeds.map(item => item === room ? proposed : item)
  return { blueprint: replaceEditorFloor(blueprint, { ...floor, roomSeeds, flooring }), issues: [] }
}
