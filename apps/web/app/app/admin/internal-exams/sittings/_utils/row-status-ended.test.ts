import { describe, expect, it } from 'vitest'
import { rowStatus } from './row-status'

const ex = (status: string) =>
  ({ entryId: Math.random().toString(), status, passed: null, codeEmailedAt: null }) as never
type St = 'scheduled' | 'open' | 'closed' | 'cancelled'
const rs = (sittingStatus: St, entries: unknown[]) =>
  rowStatus({ sittingStatus, deactivated: false, entries: entries as never })

describe('rowStatus wording (AC 16)', () => {
  it('captions an ended attempt "attempt ended" on an open sitting', () => {
    expect(rs('open', [ex('finished'), ex('finished'), ex('voided_attempt')])).toMatchObject({
      caption: '2 finished · 1 attempt ended',
    })
  })

  it('shows label "Attempt ended" with caption "1 attempt ended" on a closed sitting', () => {
    expect(rs('closed', [ex('voided_attempt')])).toEqual({
      label: 'Attempt ended',
      tone: 'neutral',
      caption: '1 attempt ended',
    })
  })

  it('keeps the absent part before the ended part', () => {
    expect(rs('closed', [ex('voided_attempt'), ex('absent')])).toMatchObject({
      label: 'Attempt ended',
      caption: '1 absent · 1 attempt ended',
    })
  })

  it('never says "voided" for a voided attempt', () => {
    const r = rs('open', [ex('voided_attempt'), ex('finished')]) as { caption?: string }
    expect(r.caption).not.toMatch(/voided/i)
  })
})
