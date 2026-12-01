import { describe, expect, it } from 'vitest'
import { sittingDescription } from './sitting-header'

describe('sittingDescription', () => {
  it('joins status, mode and invigilator', () => {
    expect(
      sittingDescription({
        status: 'open',
        mode: 'in_person',
        invigilatorName: 'Ann Instructor',
      }),
    ).toBe('Open · In person · Invigilator Ann Instructor')
  })
})
