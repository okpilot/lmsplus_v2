import { describe, expect, it } from 'vitest'
import { answeredText, lastActivityText } from './roster-cells'

describe('answeredText', () => {
  it('formats answered / total', () => {
    expect(answeredText({ answeredCount: 12, totalQuestions: 40 })).toBe('12 / 40')
  })

  it('is an em dash when the total is unknown', () => {
    expect(answeredText({ answeredCount: 0, totalQuestions: null })).toBe('—')
  })
})

describe('lastActivityText', () => {
  it('is an em dash when there is no activity', () => {
    expect(lastActivityText({ lastActivity: null })).toBe('—')
  })

  it('formats the UTC time without a label', () => {
    expect(lastActivityText({ lastActivity: '2026-01-02T03:04:05Z' })).toBe('03:04:05')
  })
})
