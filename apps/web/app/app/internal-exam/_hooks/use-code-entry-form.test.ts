import { describe, expect, it } from 'vitest'
import { declarationFor } from '../_utils/declaration'
import { canStartExam } from './use-code-entry-form'

const declaration = declarationFor('remote')

describe('canStartExam', () => {
  it('blocks a start without an accepted declaration', () => {
    expect(canStartExam({ code: 'ABCD2345', declaration, accepted: false })).toBe(false)
  })

  it('blocks a start while the declaration is unknown', () => {
    expect(canStartExam({ code: 'ABCD2345', declaration: null, accepted: false })).toBe(false)
  })

  it('allows a start with a valid code and an accepted declaration', () => {
    expect(canStartExam({ code: 'ABCD2345', declaration, accepted: true })).toBe(true)
  })

  it('blocks an invalid code', () => {
    expect(canStartExam({ code: 'ABCD', declaration, accepted: true })).toBe(false)
  })
})
