import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { putUnsent, removeUnsent, type UnsentAnswer, unsentAreStored } from './unsent-answers'

const KEY = 'quiz-unsent:user-1:session-1'
const ANSWER: UnsentAnswer = {
  questionType: 'multiple_choice',
  answer: { selectedOptionId: 'opt-a' },
  responseTimeMs: 1_000,
}

function failTheWriteOf(questionId: string) {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError')
  })
  putUnsent(KEY, questionId, ANSWER)
  write.mockRestore()
}

beforeEach(() => sessionStorage.clear())

afterEach(() => {
  vi.restoreAllMocks()
  removeUnsent(KEY, 'q3')
  removeUnsent(KEY, 'q4')
})

describe('after the answer of one question could not be stored', () => {
  it('still says that answers are not stored when the answer of another question is stored', () => {
    failTheWriteOf('q3')

    putUnsent(KEY, 'q4', ANSWER)

    expect(unsentAreStored()).toBe(false)
  })

  it.each([
    ['a later answer of that question is stored', () => putUnsent(KEY, 'q3', ANSWER)],
    ['that question has no answer left to send', () => removeUnsent(KEY, 'q3')],
  ])('says that answers are stored again when %s', (_l, recover) => {
    failTheWriteOf('q3')
    putUnsent(KEY, 'q4', ANSWER)
    expect(unsentAreStored()).toBe(false)

    recover()

    expect(unsentAreStored()).toBe(true)
  })
})
