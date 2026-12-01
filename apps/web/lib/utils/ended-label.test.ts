import { describe, expect, it } from 'vitest'
import {
  END_REASON_KIND_LABEL,
  ENDED_BY_INVIGILATOR,
  endedStatus,
  toEndReason,
} from './ended-label'

describe('endedStatus (AC 6a)', () => {
  it('labels a misconduct end "Ended by invigilator" with a danger tone', () => {
    expect(endedStatus('misconduct', 'Voided')).toEqual({
      label: 'Ended by invigilator',
      tone: 'danger',
    })
    expect(ENDED_BY_INVIGILATOR).toBe('Ended by invigilator')
  })

  it('uses the fallback with a neutral tone for a technical end', () => {
    expect(endedStatus('technical', 'Voided')).toEqual({ label: 'Voided', tone: 'neutral' })
  })

  it('uses the fallback with a neutral tone when end_reason is null', () => {
    expect(endedStatus(null, 'Attempt voided')).toEqual({
      label: 'Attempt voided',
      tone: 'neutral',
    })
  })
})

describe('toEndReason (AC 6a)', () => {
  it('passes through known kinds', () => {
    expect(toEndReason('misconduct')).toBe('misconduct')
    expect(toEndReason('technical')).toBe('technical')
  })

  it('maps unknown values and null to null', () => {
    expect(toEndReason('x')).toBeNull()
    expect(toEndReason(null)).toBeNull()
    expect(toEndReason(undefined)).toBeNull()
    expect(toEndReason(3)).toBeNull()
  })
})

describe('END_REASON_KIND_LABEL', () => {
  it('names both kinds', () => {
    expect(END_REASON_KIND_LABEL).toEqual({
      misconduct: 'Misconduct',
      technical: 'Technical or medical',
    })
  })
})
