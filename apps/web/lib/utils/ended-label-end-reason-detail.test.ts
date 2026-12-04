import { describe, expect, it } from 'vitest'
import { endReasonDetail } from './ended-label'

describe('endReasonDetail (#1778)', () => {
  it('is "End reason: Misconduct — <text>" for a misconduct end', () => {
    expect(endReasonDetail('misconduct', 'Phone out')).toBe('End reason: Misconduct — Phone out')
  })

  it('names the technical kind', () => {
    expect(endReasonDetail('technical', 'Power cut')).toBe(
      'End reason: Technical or medical — Power cut',
    )
  })

  it('omits the dash when there is no text', () => {
    expect(endReasonDetail('misconduct', null)).toBe('End reason: Misconduct')
  })

  it('is null without an endReason', () => {
    expect(endReasonDetail(null, null)).toBeNull()
  })
})
