import { describe, expect, it } from 'vitest'
import {
  answeredText,
  codeValidity,
  lastActivityText,
  showsSentMarker,
  visibleCode,
} from './roster-cells'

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

describe('visibleCode', () => {
  it('returns the code for a ready entry', () => {
    expect(visibleCode({ status: 'ready', code: 'ABCD-1234' })).toBe('ABCD-1234')
  })
  it('returns null for an expired entry', () => {
    expect(visibleCode({ status: 'expired', code: 'ABCD-1234' })).toBeNull()
  })
  it('returns null when the code is absent', () => {
    expect(visibleCode({ status: 'ready', code: null })).toBeNull()
  })
})

describe('codeValidity', () => {
  const at = '2026-12-01T18:00:00Z'
  it('says Valid until for a live code on every row', () => {
    expect(codeValidity({ status: 'ready', codeExpiresAt: at })).toMatch(/^Valid until /)
  })
  it('says Expired with the date for an expired code', () => {
    expect(codeValidity({ status: 'expired', codeExpiresAt: at })).toMatch(/^Expired /)
  })
  it('says Voided for a voided code', () => {
    expect(codeValidity({ status: 'voided', codeExpiresAt: at })).toMatch(/^Voided/)
  })
})

describe('showsSentMarker', () => {
  const at = '2026-11-30T08:00:00Z'
  it.each(['waiting', 'ready', 'running', 'finished'] as const)(
    'is true for an emailed %s row',
    (status) => {
      expect(showsSentMarker({ status, codeEmailedAt: at })).toBe(true)
    },
  )
  it.each(['voided', 'expired'] as const)('is false for an emailed %s row', (status) => {
    expect(showsSentMarker({ status, codeEmailedAt: at })).toBe(false)
  })
  it('is false when the code was never emailed', () => {
    expect(showsSentMarker({ status: 'ready', codeEmailedAt: null })).toBe(false)
  })
})
