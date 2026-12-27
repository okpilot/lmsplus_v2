import { describe, expect, it } from 'vitest'
import { mapProgressRpcError } from '../../actions/progress-error-messages'
import { isTransientRefusal } from './refused-save'

const GENERIC = 'Could not save progress'
const refusal = (token: string) => ({
  success: false as const,
  error: mapProgressRpcError(token, GENERIC),
})

describe('isTransientRefusal over the save_quiz_answer error tokens', () => {
  it.each([
    ['invalid_answer', false],
    ['question_not_in_session', false],
    ['invalid_time_spent', false],
    ['session_ended', false],
    ['session_taken_over', false],
    ['not_authenticated', false],
    ['something_unmapped', true],
  ])('treats %s as transient: %s', (token, expected) => {
    expect(isTransientRefusal(refusal(token).error)).toBe(expected)
  })

  it('does not retry a failed input parse', () => {
    expect(isTransientRefusal('Invalid input')).toBe(false)
  })
})
