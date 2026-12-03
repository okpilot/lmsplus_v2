import { describe, expect, it } from 'vitest'
import * as schema from './schema'

const SID = '00000000-0000-4000-a000-0000000000a1'
const ID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { sessionId: ID, sittingId: SID, reason: 'misconduct', text: 'phone' }

function parse(body: unknown) {
  const s = (schema as Record<string, unknown>).EndAttemptSchema as
    | { safeParse: (v: unknown) => { success: boolean; data?: { text: string } } }
    | undefined
  expect(s).toBeDefined()
  return (s as NonNullable<typeof s>).safeParse(body)
}

describe('EndAttemptSchema (AC 1, 2)', () => {
  it.each(['misconduct', 'technical'])('accepts reason %s', (reason) => {
    expect(parse({ ...VALID, reason }).success).toBe(true)
  })

  it('trims the text', () => {
    expect(parse({ ...VALID, text: '  hi  ' }).data?.text).toBe('hi')
  })

  it('accepts 500 chars and rejects 501', () => {
    expect(parse({ ...VALID, text: 'a'.repeat(500) }).success).toBe(true)
    expect(parse({ ...VALID, text: 'a'.repeat(501) }).success).toBe(false)
  })

  it.each([
    ['missing reason', { sessionId: ID, sittingId: SID, text: 'x' }],
    ['unknown reason', { ...VALID, reason: 'other' }],
    ['empty text', { ...VALID, text: '' }],
    ['whitespace text', { ...VALID, text: '   ' }],
    ['non-uuid sessionId', { ...VALID, sessionId: 'nope' }],
    ['non-uuid sittingId', { ...VALID, sittingId: 'nope' }],
    ['extra key', { ...VALID, extra: 1 }],
  ])('rejects %s', (_n, body) => {
    expect(parse(body).success).toBe(false)
  })
})
