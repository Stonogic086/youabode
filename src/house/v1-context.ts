import { createHash } from 'node:crypto'
import type { HouseCommitToken } from './core-contract.js'
import { activeScheduleSlot, settleSchedule } from './fsm.js'
import { sanitizePromptText } from './house-text.js'
import { peekLedger, renderHouseBaseline, renderMoveHint } from './ledger.js'
import type { HouseData } from './storage.js'
import type { HouseV1ContextRequest, HouseV1ContextResponse } from './v1-protocol.js'

export type V1ContextOptions = Pick<HouseV1ContextRequest, 'mode' | 'layout'> & { move: boolean }

export interface FrozenHouseContext extends Pick<HouseV1ContextResponse, 'systemBlock' | 'systemRev' | 'turnBlock'> {
  /** Private to the route layer; never send the revision/cursor pair as a client acknowledgement. */
  publishedRevision: number
  commitToken: HouseCommitToken | null
}

/** A timer may be due before its callback runs. Project the clock without recording any events or touching a session. */
function projectSnapshot(data: HouseData, now: number): HouseData {
  const view: HouseData = { ...data, world: structuredClone(data.world),
    index: { ...data.index, sessions: {} }, ledgers: new Map(), recent: { ...data.recent, entries: [] } }
  settleSchedule(view, now, () => {})
  return view
}

function currentState(data: HouseData): string {
  const { isSleep, dnd } = data.world!.agent
  const note = sanitizePromptText(activeScheduleSlot(data)?.note ?? '')
  return `${renderHouseBaseline(data)}。${isSleep ? '睡眠中' : '清醒'}，免打扰${dnd ? '已开启' : '已关闭'}。`
    + (note ? ` 注：${note}` : '')
}

export function renderFrozenContext(data: HouseData, now: number, sessionId: string, options: V1ContextOptions): FrozenHouseContext {
  const single = options.layout === 'singleTurn'
  let systemBlock = '', turnBlock = '', publishedRevision = 0, commitToken: HouseCommitToken | null = null
  if (data.config.enabled && data.world && data.baked && data.blueprint) {
    const overview = data.baked.l1StaticPrompt
    publishedRevision = data.baked.sourceRevision
    if (!single) systemBlock = overview
    if (options.mode === 'snapshot') {
      const view = projectSnapshot(data, now)
      turnBlock = [currentState(view), options.move && renderMoveHint(view)].filter(Boolean).join('\n')
    } else {
      const frozen = peekLedger(data, sessionId, now, { move: options.move, freezeEmpty: true,
        ...(single && { currentState: currentState(data) }) })
      turnBlock = frozen.text ?? ''
      commitToken = frozen.commitToken
    }
    if (single) {
      // Only the generated overview has a known section order. Preserve the editor's prose for custom L1.
      const compact = data.baked.promptOverrides?.l1StaticPrompt ?? overview.split('\n\n', 1)[0]
      turnBlock = [compact, turnBlock].filter(Boolean).join('\n\n')
    }
  }
  const systemRev = createHash('sha256').update(systemBlock).digest('hex')
  return { systemBlock, systemRev, turnBlock, publishedRevision, commitToken }
}
