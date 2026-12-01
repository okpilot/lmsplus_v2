import { describe, expect, it } from 'vitest'
import { declarationFor } from '../_utils/declaration'
import { canStartExam } from './use-code-entry-form'

const declaration = declarationFor('remote')

describe('canStartExam', () => {
  it('allows a legacy row with a valid code', () => {
    expect(
      canStartExam({ code: 'ABCD2345', hasSitting: false, declaration: null, accepted: false }),
    ).toBe(true)
  })

  it('blocks a sitting row that is not accepted', () => {
    expect(canStartExam({ code: 'ABCD2345', hasSitting: true, declaration, accepted: false })).toBe(
      false,
    )
  })

  it('allows a sitting row that is accepted', () => {
    expect(canStartExam({ code: 'ABCD2345', hasSitting: true, declaration, accepted: true })).toBe(
      true,
    )
  })

  it('blocks an invalid code', () => {
    expect(canStartExam({ code: 'ABCD', hasSitting: true, declaration, accepted: true })).toBe(
      false,
    )
    expect(
      canStartExam({ code: 'ABCD', hasSitting: false, declaration: null, accepted: false }),
    ).toBe(false)
  })
})
