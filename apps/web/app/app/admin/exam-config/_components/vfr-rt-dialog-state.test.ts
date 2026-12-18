import { describe, expect, it } from 'vitest'
import type { VfrRtShortfall } from '@/lib/queries/vfr-rt-pools'
import { VFR_RT_TEXT } from '@/lib/vfr-rt/texts'
import type { VfrRtConfigView } from '../vfr-rt-queries'
import { saveBlock } from './vfr-rt-dialog-state'

function view(over: Partial<VfrRtConfigView> = {}): VfrRtConfigView {
  return { subjectId: 's1', partsValid: true, pools: null, shortfalls: [], ...over }
}

describe('saveBlock', () => {
  it('allows turning off an existing row without pool data', () => {
    expect(saveBlock({ enabled: false, hasRow: true, view: null })).toEqual({
      reason: null,
      shortPools: false,
      disabled: false,
    })
  })

  it('blocks turning off when no row exists', () => {
    expect(saveBlock({ enabled: false, hasRow: false, view: view() })).toEqual({
      reason: VFR_RT_TEXT.noRowToTurnOff,
      shortPools: false,
      disabled: true,
    })
  })

  it('blocks turning on when pools are unreadable', () => {
    expect(saveBlock({ enabled: true, hasRow: true, view: null })).toEqual({
      reason: VFR_RT_TEXT.poolsUnreadable,
      shortPools: false,
      disabled: true,
    })
  })

  it('blocks turning on when saved parts are invalid', () => {
    expect(
      saveBlock({ enabled: true, hasRow: true, view: view({ partsValid: false }) }),
    ).toMatchObject({
      reason: VFR_RT_TEXT.partsInvalid,
      shortPools: false,
      disabled: true,
    })
  })

  it('flags short pools with no inline reason', () => {
    const shortfalls: VfrRtShortfall[] = [{ kind: 'short', text: 'x' }]
    expect(saveBlock({ enabled: true, hasRow: false, view: view({ shortfalls }) })).toEqual({
      reason: null,
      shortPools: true,
      disabled: true,
    })
  })

  it('allows turning on when pools are sufficient', () => {
    expect(saveBlock({ enabled: true, hasRow: false, view: view() })).toEqual({
      reason: null,
      shortPools: false,
      disabled: false,
    })
  })
})
