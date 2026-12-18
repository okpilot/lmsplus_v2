import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readBackAnswer } from './read-back-answer'

const SESSION = '00000000-0000-4000-a000-000000000001'
const Q1 = '00000000-0000-4000-a000-000000000011'
const mockFetch = vi.fn()

function reply(body: unknown, status = 200) {
  mockFetch.mockResolvedValue(new Response(JSON.stringify(body), { status }))
}

beforeEach(() => {
  vi.stubGlobal('fetch', mockFetch)
})
afterEach(() => {
  vi.unstubAllGlobals()
  mockFetch.mockReset()
})

describe('readBackAnswer', () => {
  it.each(['open', 'saved'])(
    'returns the stored multiple-choice answer of an %s session',
    async (status) => {
      reply({ status, answer: { selected_option_id: 'b' } })
      expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'draft', optionId: 'b' })
    },
  )

  it('returns none when the question has no stored answer', async () => {
    reply({ status: 'open', answer: null })
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'none' })
  })

  it('returns other for an answer that is not multiple choice', async () => {
    reply({ status: 'open', answer: { response_text: 'x' } })
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'other' })
  })

  it('returns other for an option id it does not know', async () => {
    reply({ status: 'open', answer: { selected_option_id: 'zz' } })
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'other' })
  })

  it.each(['ended', 'discarded'])('does not trust the answer of a %s session', async (status) => {
    reply({ status, answer: { selected_option_id: 'b' } })
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'unreachable' })
  })

  it.each([401, 403, 404, 500])('is unreachable on HTTP %s', async (code) => {
    reply({ status: 'open', answer: null }, code)
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'unreachable' })
  })

  it('is unreachable on a body that is not the expected shape', async () => {
    reply({ nope: true })
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'unreachable' })
  })

  it('is unreachable on a network error', async () => {
    mockFetch.mockRejectedValue(new TypeError('network'))
    expect(await readBackAnswer(SESSION, Q1)).toEqual({ kind: 'unreachable' })
  })

  it('asks the route for this session and question with no caching and a time bound', async () => {
    reply({ status: 'open', answer: null })
    await readBackAnswer(SESSION, Q1)
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`/api/quiz/session-answer?sessionId=${SESSION}&questionId=${Q1}`)
    expect(init.cache).toBe('no-store')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })
})
