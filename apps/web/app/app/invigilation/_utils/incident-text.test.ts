import { INCIDENT_CATEGORIES } from '@repo/db/schema'
import { describe, expect, it } from 'vitest'
import { INCIDENT_CATEGORY_LABEL, incidentTime } from './incident-text'

describe('INCIDENT_CATEGORY_LABEL (B2)', () => {
  it('has exactly one label per INCIDENT_CATEGORIES value', () => {
    expect(Object.keys(INCIDENT_CATEGORY_LABEL).sort()).toEqual([...INCIDENT_CATEGORIES].sort())
  })

  it('uses the plan copy for each category', () => {
    expect(INCIDENT_CATEGORY_LABEL).toEqual({
      disturbance: 'Disturbance',
      technical: 'Technical problem',
      suspected_misconduct: 'Suspected misconduct',
      other: 'Other',
    })
  })
})

describe('incidentTime (B10)', () => {
  it('shows the UTC date and time with a UTC label', () => {
    const t = incidentTime('2026-11-20T09:41:07Z')
    expect(t).toContain('09:41:07')
    expect(t).toContain('2026')
    expect(t.endsWith('UTC')).toBe(true)
  })
})
