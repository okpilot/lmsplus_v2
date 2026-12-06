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
    endActor: null,
    endReasonText: null,
    ...over,
  }) as never

describe('entryStatusText end reason (AC C1, 19)', () => {
  it('labels an invigilator misconduct end "Ended by invigilator" (danger), never Voided', () => {
    const r = entryStatusText(
      entry({ status: 'voided_attempt', endReason: 'misconduct', endActor: 'invigilator' }),
    )
    expect(r).toEqual({ label: 'Ended by invigilator', tone: 'danger' })
  })

  it('labels an admin misconduct end "Ended by administrator" (danger), never Voided', () => {
    const r = entryStatusText(
      entry({ status: 'voided_attempt', endReason: 'misconduct', endActor: 'admin' }),
    )
    expect(r).toEqual({ label: 'Ended by administrator', tone: 'danger' })
  })

  it('labels a misconduct end with a null actor "Ended by invigilator"', () => {
    const r = entryStatusText(entry({ status: 'voided_attempt', endReason: 'misconduct' }))
    expect(r.label).toBe('Ended by invigilator')
  })

  it('labels a technical end "Voided · technical" (neutral)', () => {
    for (const endActor of ['admin', 'invigilator']) {
      expect(
        entryStatusText(entry({ status: 'voided_attempt', endReason: 'technical', endActor })),
      ).toEqual({ label: 'Voided · technical', tone: 'neutral' })
    }
  })

  it('keeps "Attempt voided" for an admin void (null end reason)', () => {
    expect(entryStatusText(entry({ status: 'voided_attempt' }))).toEqual({
      label: 'Attempt voided',
      tone: 'neutral',
    })
  })

  it('accepts a Pick of status, passed, endReason and endActor', () => {
    expect(
      entryStatusText({
        status: 'voided_attempt',
        passed: null,
        endReason: 'misconduct',
        endActor: 'admin',
      }),
    ).toEqual({ label: 'Ended by administrator', tone: 'danger' })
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
