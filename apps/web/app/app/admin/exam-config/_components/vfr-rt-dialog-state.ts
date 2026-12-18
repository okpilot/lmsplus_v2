import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'
import type { VfrRtConfigView } from '../vfr-rt-queries'

export type SaveBlock = {
  /** Text shown next to Save. Null when Save is allowed or the reason sits under the switch. */
  reason: string | null
  /** Pools are short or a topic is missing: the reason sits under the switch. */
  shortPools: boolean
  disabled: boolean
}

/** Whether Save is allowed, and why not. Turning off an existing row needs no pool data. */
export function saveBlock(state: {
  enabled: boolean
  hasRow: boolean
  view: VfrRtConfigView | null
}): SaveBlock {
  const { enabled, hasRow, view } = state
  const blocked = (reason: string | null, shortPools = false): SaveBlock => ({
    reason,
    shortPools,
    disabled: true,
  })
  if (!enabled) return hasRow ? ok() : blocked(VFR_RT_TEXT.noRowToTurnOff)
  if (!view) return blocked(VFR_RT_TEXT.poolsUnreadable)
  if (!view.partsValid) return blocked(VFR_RT_TEXT.partsInvalid)
  if (view.shortfalls.length > 0) return blocked(null, true)
  return ok()
}

function ok(): SaveBlock {
  return { reason: null, shortPools: false, disabled: false }
}
