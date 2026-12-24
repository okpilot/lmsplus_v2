import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addOwnVoidedAnswers } from './collect-voided-answers-query'
import type { GdprExportPayload } from './types'

type Client = Parameters<typeof addOwnVoidedAnswers>[0]
type RpcResult = { data?: unknown; count?: number | null; error: { message: string } | null }
type RpcCall = { rpc: unknown[]; order: unknown[][]; range: unknown[][] }

const FN = 'get_own_voided_answers'
const NO_COUNT_OR_PAGE = { order: [], range: [] }
const EARLIER_WARNING = { section: 'fsrs_cards', message: 'earlier failure' }
const SESSIONS_WARNING = { section: 'quiz_sessions', message: 'sessions could not be read' }
const NOTE =
  'One or more of your exam attempts are voided, for example because of misconduct or a technical problem. Their results are not listed. voided_exam_answers is the section for the graded answers of your voided attempts, without right or wrong. quiz_progress is the section for the answers that you saved during an attempt, also during a voided attempt. An event with such a result is not listed in audit_events. Your training organisation can give you the rest.'
const NOT_VOIDED = { id: 'sess-0', voided_at: null }
const VOIDED = { id: 'sess-1', voided_at: '2026-03-27T09:30:00Z' }

function payload() {
  return {
    exported_at: '2026-03-27T10:00:00.000Z',
    warnings: [EARLIER_WARNING],
    user: { id: 'user-1' },
    quiz_sessions: [NOT_VOIDED],
    quiz_answers: [{ question_id: 'q-9', is_correct: true }],
  } as unknown as GdprExportPayload
}

/** A row as the function returns it, with an `is_correct` that the function must never send. */
function rpcRow(n: number) {
  return {
    source: 'quiz_session_answers',
    row_id: `row-${n}`,
    session_id: 'sess-1',
    question_id: `q-${n}`,
    selected_option_id: 'b',
    response_text: null,
    blank_index: null,
    response_time_ms: 1000,
    answered_at: '2026-03-27T09:00:00Z',
    is_correct: true,
  }
}

function exportedRow(n: number) {
  const { row_id: _rowId, is_correct: _isCorrect, ...rest } = rpcRow(n)
  return rest
}

/** A payload that lists one voided attempt beside one that is not voided. */
function voidedPayload() {
  return {
    ...payload(),
    quiz_sessions: [NOT_VOIDED, VOIDED],
  } as unknown as GdprExportPayload
}

/** Chain recorder: each `rpc` call takes the next result and records its `order` and `range` calls. */
function makeClient(results: RpcResult[]) {
  const calls: RpcCall[] = []
  const rpc = (...args: unknown[]) => {
    const call: RpcCall = { rpc: args, order: [], range: [] }
    const result = results[calls.length]
    calls.push(call)
    if (!result) throw new Error(`unexpected rpc call ${calls.length}`)
    const builder = Object.assign(Promise.resolve(result), {
      order: (...a: unknown[]) => {
        call.order.push(a)
        return builder
      },
      range: (...a: unknown[]) => {
        call.range.push(a)
        return builder
      },
    })
    return builder
  }
  return { client: { rpc } as unknown as Client, calls }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('addOwnVoidedAnswers', () => {
  it('reads the answers with one call of get_own_voided_answers', async () => {
    const { client, calls } = makeClient([{ data: [rpcRow(1)], error: null }])

    await addOwnVoidedAnswers(client, payload())

    expect(calls).toEqual([{ rpc: [FN, undefined], ...NO_COUNT_OR_PAGE }])
  })

  it('exports the answers without is_correct and row_id, and keeps the rest of the payload', async () => {
    const { client } = makeClient([{ data: [rpcRow(1), rpcRow(2)], error: null }])

    const result = await addOwnVoidedAnswers(client, payload())

    expect(result).toEqual({
      ...payload(),
      voided_exam_answers: [exportedRow(1), exportedRow(2)],
      notes: [NOTE],
    })
  })

  it('exports the typed text, blank number and origin of a fill-in answer', async () => {
    const row = {
      ...rpcRow(1),
      source: 'student_responses',
      selected_option_id: null,
      response_text: 'wilco',
      blank_index: 2,
    }
    const { client } = makeClient([{ data: [row], error: null }])

    const result = await addOwnVoidedAnswers(client, payload())

    expect(result.voided_exam_answers).toEqual([
      {
        source: 'student_responses',
        session_id: 'sess-1',
        question_id: 'q-1',
        selected_option_id: null,
        response_text: 'wilco',
        blank_index: 2,
        response_time_ms: 1000,
        answered_at: '2026-03-27T09:00:00Z',
      },
    ])
  })

  it('reads page by page in the order source, row_id when the first call returns a full page', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => rpcRow(i))
    const { client, calls } = makeClient([
      { data: rows.slice(0, 1000), error: null },
      { count: 1001, error: null },
      { data: rows.slice(0, 1000), error: null },
      { data: rows.slice(1000), error: null },
    ])

    const result = await addOwnVoidedAnswers(client, payload())

    const order = ['source', 'row_id'].map((c) => [c, { ascending: true, nullsFirst: true }])
    expect(calls).toEqual([
      { rpc: [FN, undefined], ...NO_COUNT_OR_PAGE },
      { rpc: [FN, undefined, { count: 'exact', head: true }], ...NO_COUNT_OR_PAGE },
      { rpc: [FN, undefined], order, range: [[0, 999]] },
      { rpc: [FN, undefined], order, range: [[1000, 1000]] },
    ])
    expect(result.voided_exam_answers).toEqual(rows.map((_, i) => exportedRow(i)))
  })

  it('returns the payload unchanged when there are no voided answers', async () => {
    const { client } = makeClient([{ data: [], error: null }])

    const result = await addOwnVoidedAnswers(client, payload())

    expect(result).toEqual(payload())
  })

  it('adds a warning and an empty section when the read fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient([{ data: null, error: { message: 'db detail' } }])

    const result = await addOwnVoidedAnswers(client, payload())

    expect(result).toEqual({
      ...payload(),
      voided_exam_answers: [],
      warnings: [
        EARLIER_WARNING,
        {
          section: 'voided_exam_answers',
          message: expect.stringContaining('could not be exported in full'),
        },
      ],
    })
    expect(JSON.stringify(result)).not.toContain('db detail')
    expect(consoleError).toHaveBeenCalledOnce()
  })

  it.each([
    ['a page fails', { data: null, error: { message: 'page detail' } }],
    ['a page is empty without an error', { data: [], error: null }],
  ])(
    'adds a warning and exports no partial section when %s after a good count',
    async (_name, secondPage) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const rows = Array.from({ length: 1000 }, (_, i) => rpcRow(i))
      const { client, calls } = makeClient([
        { data: rows, error: null },
        { count: 1001, error: null },
        { data: rows, error: null },
        secondPage,
      ])

      const result = await addOwnVoidedAnswers(client, payload())

      expect(calls).toHaveLength(4)
      expect(result.voided_exam_answers).toEqual([])
      expect(result.notes).toBeUndefined()
      expect(result.warnings.map((w) => w.section)).toEqual(['fsrs_cards', 'voided_exam_answers'])
      expect(JSON.stringify(result)).not.toContain('page detail')
      expect(consoleError).toHaveBeenCalledOnce()
    },
  )

  it('lists an empty section and the note when a voided attempt has no answers', async () => {
    const { client } = makeClient([{ data: [], error: null }])

    const result = await addOwnVoidedAnswers(client, voidedPayload())

    expect(result).toEqual({ ...voidedPayload(), voided_exam_answers: [], notes: [NOTE] })
  })

  it('keeps the note when the answers of a voided attempt cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient([{ data: null, error: { message: 'db detail' } }])

    const result = await addOwnVoidedAnswers(client, voidedPayload())

    expect(result).toEqual({
      ...voidedPayload(),
      voided_exam_answers: [],
      notes: [NOTE],
      warnings: [
        EARLIER_WARNING,
        {
          section: 'voided_exam_answers',
          message: expect.stringContaining('could not be exported in full'),
        },
      ],
    })
  })

  it('adds no section, note or warning when the sessions could not be read and no voided answer exists', async () => {
    const given = {
      ...payload(),
      quiz_sessions: [],
      warnings: [SESSIONS_WARNING],
    } as unknown as GdprExportPayload
    const { client } = makeClient([{ data: [], error: null }])

    const result = await addOwnVoidedAnswers(client, given)

    expect(result).toEqual(given)
  })

  it('does not change the payload object it receives', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const given = payload()
    const ok = makeClient([{ data: [rpcRow(1)], error: null }])
    const failed = makeClient([{ data: null, error: { message: 'boom' } }])

    await addOwnVoidedAnswers(ok.client, given)
    await addOwnVoidedAnswers(failed.client, given)

    expect(given).toEqual(payload())
  })
})
