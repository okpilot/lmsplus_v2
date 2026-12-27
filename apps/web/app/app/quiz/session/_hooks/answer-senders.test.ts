import { describe, expect, it } from 'vitest'
import { checkErrorMessage } from './answer-senders'

const GENERAL = 'Failed to check answer. Please try again.'

describe('the message of a failed check', () => {
  it('is the mapped message of the server when there is one', () => {
    expect(checkErrorMessage(new Error('This session has already ended.'))).toBe(
      'This session has already ended.',
    )
  })

  it.each([
    ['an unmapped error', new Error('Could not check answer')],
    ['a thrown text', 'boom'],
  ])('is the general message for %s', (_label, thrown) => {
    expect(checkErrorMessage(thrown)).toBe(GENERAL)
  })
})
