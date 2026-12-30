// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { describe, expect, it } from 'vitest'
import { sessionStatusSchema } from './session-status-schema'

describe('sessionStatusSchema', () => {
  it('accepts { extraSeconds, ended } with a non-negative integer and a boolean', () => {
    const r = sessionStatusSchema.safeParse({ extraSeconds: 300, ended: false })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data).toEqual({ extraSeconds: 300, ended: false })
  })

  it('accepts the time of the server as `now`', () => {
    const body = { extraSeconds: 0, ended: false, now: 1_790_856_000_000 }
    expect(sessionStatusSchema.parse(body)).toEqual(body)
  })

  it.each([
    [{}],
    [{ extraSeconds: 300 }],
    [{ ended: true }],
    [{ extraSeconds: '300', ended: false }],
    [{ extraSeconds: 300, ended: 'yes' }],
    [{ extraSeconds: -1, ended: false }],
    [{ extraSeconds: 1.5, ended: false }],
    [{ extraSeconds: Number.NaN, ended: false }],
    [{ extraSeconds: 0, ended: false, now: '1' }],
    [{ extraSeconds: 0, ended: false, now: null }],
    [null],
    ['x'],
  ])('rejects the invalid body %j', (body) => {
    expect(sessionStatusSchema.safeParse(body).success).toBe(false)
  })
})
