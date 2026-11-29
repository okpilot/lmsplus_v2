import { describe, expect, it } from 'vitest'
import { answeredText } from './roster-cells'

describe('answeredText', () => {
  it('formats answered / total', () => {
    expect(answeredText({ answeredCount: 12, totalQuestions: 40 })).toBe('12 / 40')
  })

  it('is an em dash when the total is unknown', () => {
    expect(answeredText({ answeredCount: 0, totalQuestions: null })).toBe('—')
  })
})
