import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addOwnVoidedAnswers } from './collect-voided-answers-query'
import type { GdprExportPayload } from './types'

type Client = Parameters<typeof addOwnVoidedAnswers>[0]
type RpcResult = { data?: unknown; count?: number | null; error: { message: string } | null }
type RpcCall = { rpc: unknown[]; order: unknown[][]; range: unknown[][] }

const FN = 'get_own_voided_answers'
const NO_COUNT_OR_PAGE = { order: [], range: [] }
const EARLIER_WARNING = { section: 'fsrs_cards', message: 'earlier failure' }

function payload() {
  return {
    exported_at: '2026-03-27T10:00:00.000Z',
    warnings: [EARLIER_WARNING],
    user: { id: 'user-1' },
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
      notes: [expect.stringContaining('voided_exam_answers')],
    })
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
