import { describe, expect, it } from 'vitest'
import {
  END_ACTORS,
  END_REASON_KIND_LABEL,
  ENDED_BY_ADMINISTRATOR,
  ENDED_BY_INVIGILATOR,
  endedStatus,
  toEndActor,
  toEndInfo,
  toEndReason,
} from './ended-label'

describe('endedStatus (AC 6a)', () => {
  it('labels an invigilator misconduct end "Ended by invigilator" with a danger tone', () => {
    expect(endedStatus(toEndInfo('misconduct', 'invigilator'), 'Voided')).toEqual({
      label: 'Ended by invigilator',
      tone: 'danger',
    })
    expect(ENDED_BY_INVIGILATOR).toBe('Ended by invigilator')
  })

  it('labels an admin misconduct end "Ended by administrator" with a danger tone', () => {
    expect(endedStatus(toEndInfo('misconduct', 'admin'), 'Voided')).toEqual({
      label: 'Ended by administrator',
      tone: 'danger',
    })
    expect(ENDED_BY_ADMINISTRATOR).toBe('Ended by administrator')
  })

  it('labels a misconduct end with a null or unknown actor "Ended by invigilator"', () => {
    expect(endedStatus(toEndInfo('misconduct', null), 'Voided').label).toBe('Ended by invigilator')
    expect(endedStatus(toEndInfo('misconduct', 'bogus'), 'Voided').label).toBe(
      'Ended by invigilator',
    )
  })

  it.each(['admin', 'invigilator', null])(
    'uses the fallback with a neutral tone for a technical end by %s',
    (actor) => {
      expect(endedStatus(toEndInfo('technical', actor), 'Voided')).toEqual({
        label: 'Voided',
        tone: 'neutral',
      })
    },
  )

  it('uses the fallback with a neutral tone when there is no end info', () => {
    expect(endedStatus(toEndInfo(null, null), 'Attempt voided')).toEqual({
      label: 'Attempt voided',
      tone: 'neutral',
    })
    expect(endedStatus(null, 'Voided')).toEqual({ label: 'Voided', tone: 'neutral' })
  })
})

describe('toEndInfo (AC 6a)', () => {
  it('pairs a known reason with its actor', () => {
    expect(toEndInfo('misconduct', 'admin')).toEqual({ reason: 'misconduct', actor: 'admin' })
    expect(toEndInfo('technical', 'invigilator')).toEqual({
      reason: 'technical',
      actor: 'invigilator',
    })
  })

  it('defaults an unknown or null actor to invigilator', () => {
    expect(toEndInfo('misconduct', null)).toEqual({ reason: 'misconduct', actor: 'invigilator' })
    expect(toEndInfo('misconduct', 'x')).toEqual({ reason: 'misconduct', actor: 'invigilator' })
  })

  it('is null for a null or unknown reason', () => {
    expect(toEndInfo(null, 'admin')).toBeNull()
    expect(toEndInfo('x', 'admin')).toBeNull()
  })
})

describe('toEndActor (AC 6a)', () => {
  it('passes through known actors', () => {
    expect(END_ACTORS).toEqual(['invigilator', 'admin'])
    expect(toEndActor('admin')).toBe('admin')
    expect(toEndActor('invigilator')).toBe('invigilator')
  })

  it('maps unknown values and null to null', () => {
    expect(toEndActor('x')).toBeNull()
    expect(toEndActor(null)).toBeNull()
    expect(toEndActor(undefined)).toBeNull()
    expect(toEndActor(3)).toBeNull()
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
