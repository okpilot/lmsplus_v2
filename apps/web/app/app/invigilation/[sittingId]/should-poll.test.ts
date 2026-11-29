import { describe, expect, it } from 'vitest'
import { shouldPoll } from './should-poll'

const NOW = Date.parse('2026-11-20T12:00:00Z')
const base = { running: 0, scheduledAt: '2026-11-20T09:30:00Z' }

describe('shouldPoll', () => {
  it('polls an open sitting', () => {
    expect(shouldPoll({ ...base, status: 'open' }, NOW)).toBe(true)
  })

  it('polls a closed sitting only while attempts are running', () => {
    expect(shouldPoll({ ...base, status: 'closed', running: 2 }, NOW)).toBe(true)
    expect(shouldPoll({ ...base, status: 'closed', running: 0 }, NOW)).toBe(false)
  })

  it('never polls a cancelled sitting', () => {
    expect(shouldPoll({ ...base, status: 'cancelled', running: 3 }, NOW)).toBe(false)
  })

  it.each([
    ['today', '2026-11-20T09:30:00Z', true],
    ['tomorrow', '2026-11-21T09:30:00Z', false],
    ['yesterday', '2026-11-19T09:30:00Z', false],
    ['start of today UTC', '2026-11-20T00:00:00Z', true],
    ['end of today UTC', '2026-11-20T23:59:59Z', true],
    ['first instant of tomorrow UTC', '2026-11-21T00:00:00Z', false],
    ['last instant of yesterday UTC', '2026-11-19T23:59:59Z', false],
    ['next UTC day, other offset', '2026-11-20T23:30:00-05:00', false],
    ['same UTC day, other offset', '2026-11-20T08:00:00+05:00', true],
    ['unparseable', 'nope', false],
  ])('scheduled %s -> %s', (_label, scheduledAt, expected) => {
    expect(shouldPoll({ ...base, status: 'scheduled', scheduledAt }, NOW)).toBe(expected)
  })
})
