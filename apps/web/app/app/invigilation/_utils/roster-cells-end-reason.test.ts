import { describe, expect, it } from 'vitest'
import { endReasonDetail } from './roster-cells'

describe('endReasonDetail (AC 7)', () => {
  it('is "End reason: Misconduct — <text>" for a misconduct end', () => {
    expect(endReasonDetail({ endReason: 'misconduct', endReasonText: 'Phone out' } as never)).toBe(
      'End reason: Misconduct — Phone out',
    )
  })

  it('names the technical kind', () => {
    expect(endReasonDetail({ endReason: 'technical', endReasonText: 'Power cut' } as never)).toBe(
      'End reason: Technical or medical — Power cut',
    )
  })

  it('is null without an endReason', () => {
    expect(endReasonDetail({ endReason: null, endReasonText: null } as never)).toBeNull()
  })
})
