import type { Blueprint, Floor, Point, ValidationResult } from '../../house/types.ts'
import { validateBlueprint } from '../../house/validator.ts'
import { replaceEditorFloor, retainEditorIds } from './editor-ids.ts'
import { DEFAULT_GRID_PIXELS } from './editor-viewport.ts'
import type { EditorViewport } from './editor-viewport.ts'
import { DEFAULT_WALL_SNAP } from './editor-walls.ts'
import type { WallSnap } from './editor-walls.ts'

export * from './editor-viewport.ts'
export { replaceEditorFloor } from './editor-ids.ts'

export const EDITOR_HISTORY_LIMIT = 30
export const EDITOR_VALIDATION_DELAY_MS = 200

export type EditorTool = 'select' | 'wall' | 'opening' | 'room' | 'furniture' | 'erase'
export type EditorSelection = { type: 'room' | 'edge' | 'opening' | 'entity'; id: string } | null

export interface EditorState {
  readonly draft: Blueprint
  readonly savedDraft: Blueprint
  readonly draftUpdatedAt: string | null
  readonly dirty: boolean
  readonly undo: readonly Blueprint[]
  readonly redo: readonly Blueprint[]
  readonly selection: EditorSelection
  readonly tool: EditorTool
  readonly snap: WallSnap
  readonly viewport: EditorViewport
  readonly validation: ValidationResult
  readonly validationPending: boolean
}

export type EditorAction =
  | { type: 'edit'; blueprint: Blueprint }
  | { type: 'editFloor'; floor: Floor }
  | { type: 'undo' | 'redo' }
  | { type: 'saved'; snapshot: Blueprint; draftUpdatedAt: string | null }
  | { type: 'reset'; blueprint: Blueprint; draftUpdatedAt: string | null }
  | { type: 'select'; selection: EditorSelection }
  | { type: 'tool'; tool: EditorTool }
  | { type: 'snap'; snap: WallSnap }
  | { type: 'viewport'; viewport: EditorViewport }
  | { type: 'validate' }

function persistedContent(blueprint: Blueprint) {
  const { meta, revision: _revision, ...rest } = blueprint
  const { updatedAt: _updatedAt, ...metadata } = meta
  return { ...rest, meta: metadata }
}

function sameDraft(a: Blueprint, b: Blueprint): boolean {
  return a === b || JSON.stringify(persistedContent(a)) === JSON.stringify(persistedContent(b))
}

export function createEditorState(
  blueprint: Blueprint, draftUpdatedAt: string | null = null, offset: Point = { x: 0, y: 0 },
): EditorState {
  const draft = retainEditorIds(blueprint)
  return {
    draft, savedDraft: draft, draftUpdatedAt, dirty: false,
    undo: [], redo: [], selection: null, tool: 'select', snap: DEFAULT_WALL_SNAP,
    viewport: { scale: DEFAULT_GRID_PIXELS, offset }, validation: validateBlueprint(draft), validationPending: false,
  }
}

function push(stack: readonly Blueprint[], draft: Blueprint): readonly Blueprint[] {
  return [...stack.slice(-(EDITOR_HISTORY_LIMIT - 1)), draft]
}

function selectionIfPresent(selection: EditorSelection, floor: Floor): EditorSelection {
  if (!selection) return null
  const items = {
    room: floor.roomSeeds,
    edge: floor.edges,
    opening: floor.openings,
    entity: floor.entities,
  }[selection.type]
  return items.some(item => item.id === selection.id) ? selection : null
}

function withDraft(state: EditorState, blueprint: Blueprint): EditorState {
  const draft = retainEditorIds(blueprint, state.draft)
  return { ...state, draft, dirty: !sameDraft(draft, state.savedDraft),
    selection: selectionIfPresent(state.selection, draft.floors[0]), validationPending: true }
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'edit':
    case 'editFloor': {
      const candidate = action.type === 'edit' ? action.blueprint : replaceEditorFloor(state.draft, action.floor)
      const next = withDraft(state, candidate)
      if (sameDraft(state.draft, next.draft)) return state
      return { ...next, undo: push(state.undo, state.draft), redo: [] }
    }
    case 'undo': {
      const last = state.undo.at(-1)
      if (!last) return state
      return { ...withDraft(state, last), undo: state.undo.slice(0, -1), redo: push(state.redo, state.draft) }
    }
    case 'redo': {
      const last = state.redo.at(-1)
      if (!last) return state
      return { ...withDraft(state, last), redo: state.redo.slice(0, -1), undo: push(state.undo, state.draft) }
    }
    case 'saved': {
      const savedDraft = retainEditorIds(action.snapshot)
      return { ...state, savedDraft, draftUpdatedAt: action.draftUpdatedAt, dirty: !sameDraft(state.draft, savedDraft) }
    }
    case 'reset': {
      const next = withDraft(state, action.blueprint)
      const savedDraft = retainEditorIds(action.blueprint)
      return { ...next, savedDraft, dirty: !sameDraft(next.draft, savedDraft),
        draftUpdatedAt: action.draftUpdatedAt, undo: [], redo: [], selection: null }
    }
    case 'select': return { ...state, selection: selectionIfPresent(action.selection, state.draft.floors[0]) }
    case 'tool': return state.tool === action.tool ? state : { ...state, tool: action.tool }
    case 'snap': return state.snap === action.snap ? state : { ...state, snap: action.snap }
    case 'viewport': return { ...state, viewport: action.viewport }
    case 'validate': return state.validationPending
      ? { ...state, validation: validateBlueprint(state.draft), validationPending: false } : state
  }
}

export function createEditorStore(blueprint: Blueprint, draftUpdatedAt: string | null = null) {
  let state = createEditorState(blueprint, draftUpdatedAt)
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false
  const listeners = new Set<() => void>()

  function dispatch(action: EditorAction): EditorState {
    if (disposed) return state
    const previous = state
    state = editorReducer(previous, action)
    if (state === previous) return state
    if (state.draft !== previous.draft && state.validationPending) {
      clearTimeout(timer)
      timer = setTimeout(() => {
        timer = undefined
        dispatch({ type: 'validate' })
      }, EDITOR_VALIDATION_DELAY_MS)
    } else if (!state.validationPending) {
      clearTimeout(timer)
      timer = undefined
    }
    for (const listener of listeners) listener()
    return state
  }

  return {
    getState: () => state,
    dispatch,
    subscribe(listener: () => void) {
      if (disposed) return () => {}
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose() {
      disposed = true
      clearTimeout(timer)
      listeners.clear()
    },
  }
}
