import { describe, expect, it } from 'vitest'
import * as schema from './schema'

const SID = '00000000-0000-4000-a000-0000000000a1'
const ID = '00000000-0000-4000-a000-0000000000b2'
const VALID = { sessionId: ID, sittingId: SID, seconds: 300, reason: 'late start' }

type Parsed = { success: boolean; data?: { reason: string; seconds: number } }
const mod = schema as Record<string, unknown>

function parse(body: unknown): Parsed {
  const s = mod.ExtendAttemptSchema as { safeParse: (v: unknown) => Parsed } | undefined
  expect(s).toBeDefined()
  return (s as NonNullable<typeof s>).safeParse(body)
}

describe('ExtendAttemptSchema (AC 1)', () => {
  it('exports the presets, the cap and the reason max', () => {
    expect(mod.EXTEND_PRESETS).toEqual([300, 600, 900])
    expect(mod.EXTEND_CAP_SECONDS).toBe(1800)
    expect(mod.EXTEND_REASON_MAX).toBe(500)
  })

  it.each([300, 600, 900])('accepts seconds %s', (seconds) => {
    expect(parse({ ...VALID, seconds }).success).toBe(true)
  })

  it('trims the reason and accepts 500 chars', () => {
    expect(parse({ ...VALID, reason: '  hi  ' }).data?.reason).toBe('hi')
    expect(parse({ ...VALID, reason: 'a'.repeat(500) }).success).toBe(true)
  })

  it.each([
    ['seconds 120', { ...VALID, seconds: 120 }],
    ['seconds 1800', { ...VALID, seconds: 1800 }],
    ['missing seconds', { sessionId: ID, sittingId: SID, reason: 'x' }],
    ['empty reason', { ...VALID, reason: '' }],
    ['whitespace reason', { ...VALID, reason: '   ' }],
    ['501-char reason', { ...VALID, reason: 'a'.repeat(501) }],
    ['non-uuid sessionId', { ...VALID, sessionId: 'nope' }],
    ['non-uuid sittingId', { ...VALID, sittingId: 'nope' }],
    ['extra key', { ...VALID, extra: 1 }],
  ])('rejects %s', (_n, body) => {
    expect(parse(body).success).toBe(false)
  })
})
