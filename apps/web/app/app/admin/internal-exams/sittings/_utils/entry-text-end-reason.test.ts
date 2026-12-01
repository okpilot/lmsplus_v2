import { describe, expect, it } from 'vitest'
import { entryFacts, entryStatusText } from './entry-text'

const entry = (over: Record<string, unknown>) =>
  ({
    entryId: 'e1',
    attemptNumber: null,
    passed: null,
    score: null,
    code: null,
    codeExpiresAt: null,
    codeEmailedAt: null,
    voidReason: null,
    sessionId: 's1',
    sessionStartedAt: null,
    endReason: null,
    ...over,
  }) as never

describe('entryStatusText end reason (AC C1, 19)', () => {
  it('labels a misconduct end "Ended by invigilator" (danger), never Voided', () => {
    const r = entryStatusText(entry({ status: 'voided_attempt', endReason: 'misconduct' }))
    expect(r).toEqual({ label: 'Ended by invigilator', tone: 'danger' })
  })

  it('labels a technical end "Voided · technical" (neutral)', () => {
    expect(entryStatusText(entry({ status: 'voided_attempt', endReason: 'technical' }))).toEqual({
      label: 'Voided · technical',
      tone: 'neutral',
    })
  })

  it('keeps "Attempt voided" for an admin void (null end reason)', () => {
    expect(entryStatusText(entry({ status: 'voided_attempt' }))).toEqual({
      label: 'Attempt voided',
      tone: 'neutral',
    })
  })

  it('accepts a Pick of status, passed and endReason', () => {
    expect(
      entryStatusText({ status: 'voided_attempt', passed: null, endReason: 'misconduct' }),
    ).toEqual({ label: 'Ended by invigilator', tone: 'danger' })
  })

  it('a technical-ended entry has no "Voided:" caption (AC 19)', () => {
    const e = entry({
      status: 'voided_attempt',
      endReason: 'technical',
      voidReason: 'attempt_ended_technical',
    })
    expect(entryStatusText(e).label).toBe('Voided · technical')
    expect(entryFacts(e, { sharedExpiry: false }) ?? '').not.toMatch(/Voided:/)
  })
})
