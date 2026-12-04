import type { HouseCore } from './core.js'
import { v1Hash } from './v1-idempotency.js'
import type { V1L2Route } from './v1-protocol.js'
import { V1_L2_INPUTS } from './v1-l2-protocol.js'

export function dispatchV1L2(core: HouseCore, route: V1L2Route, owner: string, body: unknown, onScope?: (scope: string) => void) {
  const parse = <T extends { scope: string }>(validate: (body: unknown) => T) => {
    const input = validate(body)
    onScope?.(input.scope)
    return { owner, session: v1Hash([owner, input.scope]), input }
  }
  switch (route) {
    case '/v1/l2/state': return core.readV1L2State(parse(V1_L2_INPUTS.state).session)
    case '/v1/l2/ready': return core.listV1L2Ready(owner)
    case '/v1/l2/ingress': return core.runV1L2({ op: 'ingress', ...parse(V1_L2_INPUTS.ingress) })
    case '/v1/l2/wake': return core.runV1L2({ op: 'wake', ...parse(V1_L2_INPUTS.wake) })
    case '/v1/l2/claim': return core.runV1L2({ op: 'claim', ...parse(V1_L2_INPUTS.claim) })
    case '/v1/l2/settle': return core.runV1L2({ op: 'settle', ...parse(V1_L2_INPUTS.settle) })
    case '/v1/l2/reanchor': return core.runV1L2({ op: 'reanchor', ...parse(V1_L2_INPUTS.reanchor) })
  }
}
