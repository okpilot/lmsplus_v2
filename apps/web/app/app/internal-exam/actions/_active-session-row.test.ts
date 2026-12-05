import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ActiveRow,
  AUTO_COMPLETE_FAILED,
  classifyActiveRow,
  classifyRows,
  FETCH_FAILED,
  loadActiveRows,
  loadOrgId,
} from './_active-session-row'

const NOW = new Date('2026-04-29T10:30:00.000Z')
const CONFIG = { question_ids: ['q1', 'q2'], pass_mark: 75 }

const row = (over: Partial<ActiveRow> = {}): ActiveRow => ({
  id: 'sess-1',
  subject_id: 'subj-1',
  started_at: '2026-04-29T10:29:00.000Z',
  time_limit_seconds: 3600,
  extra_seconds: 0,
  config: CONFIG,
  easa_subjects: { name: 'Air Law', short: 'ALW' },
  ...over,
})

type Reread = { data: unknown; error: { message: string } | null }

/** `reread` = the result of the single-row re-read after `session is not overdue`. */
function client(
  rpcResult: { error: { message: string } | null } = { error: null },
  reread: Reread = { data: null, error: null },
) {
  const rpc = vi.fn().mockResolvedValue(rpcResult)
  const calls: Array<[string, ...unknown[]]> = []
  const chain: Record<string, unknown> = {}
  for (const m of ['select', 'eq', 'is', 'order', 'limit']) {
    chain[m] = (...args: unknown[]) => {
      calls.push([m, ...args])
      return chain
    }
  }
  chain.maybeSingle = () => Promise.resolve(reread)
  chain.single = () => Promise.resolve(reread)
  const from = vi.fn((table: string) => {
    calls.push(['from', table])
    return chain
  })
  return { supabase: { rpc, from } as never, rpc, from, calls }
}

const OVERDUE = { time_limit_seconds: 60, started_at: '2026-04-29T10:28:29.000Z' }
const NOT_OVERDUE = { error: { message: 'session is not overdue' } }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('classifyActiveRow', () => {
  it('maps a valid row to a session', async () => {
    const { supabase, rpc } = client()
    expect(await classifyActiveRow(supabase, row())).toEqual({
      kind: 'session',
      session: {
        sessionId: 'sess-1',
        subjectId: 'subj-1',
        subjectName: 'Air Law',
        subjectCode: 'ALW',
        startedAt: '2026-04-29T10:29:00.000Z',
        timeLimitSeconds: 3600,
        passMark: 75,
        questionIds: ['q1', 'q2'],
      },
    })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('falls back when the subject join is missing', async () => {
    const { supabase } = client()
    const c = await classifyActiveRow(supabase, row({ easa_subjects: null, subject_id: null }))
    expect(c).toMatchObject({
      kind: 'session',
      session: { subjectId: '', subjectName: 'Unknown subject', subjectCode: '' },
    })
  })

  it.each([
    ['missing question_ids', { config: { pass_mark: 75 } }, 'malformed questionIds'],
    ['missing pass_mark', { config: { question_ids: ['q1'] } }, 'malformed pass_mark'],
    ['limit 0', { time_limit_seconds: 0 }, 'invalid time_limit_seconds'],
    ['limit -1', { time_limit_seconds: -1 }, 'invalid time_limit_seconds'],
    ['limit 1.5', { time_limit_seconds: 1.5 }, 'invalid time_limit_seconds'],
    ['limit NaN', { time_limit_seconds: Number.NaN }, 'invalid time_limit_seconds'],
    [
      'limit string',
      { time_limit_seconds: '60' as unknown as number },
      'invalid time_limit_seconds',
    ],
    ['limit null', { time_limit_seconds: null }, 'invalid time_limit_seconds'],
    ['unparseable started_at', { started_at: 'nope' }, 'invalid started_at'],
  ])('orphans %s', async (_name, over, reason) => {
    const { supabase, rpc } = client()
    expect(await classifyActiveRow(supabase, row(over))).toEqual({ kind: 'orphaned', reason })
    expect(rpc).not.toHaveBeenCalled()
  })

  it('completes an overdue row and reports it expired', async () => {
    const { supabase, rpc } = client()
    const c = await classifyActiveRow(
      supabase,
      row({ time_limit_seconds: 60, started_at: '2026-04-29T10:28:29.000Z' }),
    )
    expect(c).toEqual({ kind: 'expired' })
    expect(rpc).toHaveBeenCalledWith('complete_overdue_exam_session', { p_session_id: 'sess-1' })
  })

  it('orphans an overdue row whose auto-complete fails with another error; no re-read', async () => {
    const { supabase, from } = client({ error: { message: 'rpc down' } })
    const c = await classifyActiveRow(supabase, row(OVERDUE))
    expect(c).toEqual({ kind: 'orphaned', reason: AUTO_COMPLETE_FAILED })
    expect(from).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith(
      '[getActiveInternalExamSession] Auto-complete failed:',
      'sess-1',
      'rpc down',
    )
  })

  describe('settleOverdue reclassify after "session is not overdue"', () => {
    it('returns a session when the re-read row has a larger extra_seconds; one RPC, one re-read', async () => {
      const { supabase, rpc, from } = client(NOT_OVERDUE, {
        data: row({ ...OVERDUE, extra_seconds: 900 }),
        error: null,
      })
      const c = await classifyActiveRow(supabase, row(OVERDUE))
      expect(c.kind).toBe('session')
      expect(c).toMatchObject({ session: { sessionId: 'sess-1', timeLimitSeconds: 60 } })
      expect(rpc).toHaveBeenCalledTimes(1)
      expect(from).toHaveBeenCalledTimes(1)
    })

    it('does not log an error when the re-read reclassifies to a session', async () => {
      const { supabase } = client(NOT_OVERDUE, {
        data: row({ ...OVERDUE, extra_seconds: 900 }),
        error: null,
      })
      await classifyActiveRow(supabase, row(OVERDUE))
      expect(console.error).not.toHaveBeenCalled()
    })

    it('re-reads quiz_sessions by id, mode internal_exam and deleted_at null', async () => {
      const { supabase, calls } = client(NOT_OVERDUE, {
        data: row({ ...OVERDUE, extra_seconds: 900 }),
        error: null,
      })
      await classifyActiveRow(supabase, row(OVERDUE))
      expect(calls).toContainEqual(['from', 'quiz_sessions'])
      expect(calls).toContainEqual(['eq', 'id', 'sess-1'])
      expect(calls).toContainEqual(['eq', 'mode', 'internal_exam'])
      expect(calls).toContainEqual(['is', 'deleted_at', null])
    })

    it('returns expired when the re-read row has ended_at set', async () => {
      const { supabase, rpc } = client(NOT_OVERDUE, {
        data: { ...row(OVERDUE), ended_at: '2026-04-29T10:29:59.000Z' },
        error: null,
      })
      expect(await classifyActiveRow(supabase, row(OVERDUE))).toEqual({ kind: 'expired' })
      expect(rpc).toHaveBeenCalledTimes(1)
    })

    it('returns expired when the re-read row is gone', async () => {
      const { supabase } = client(NOT_OVERDUE, { data: null, error: null })
      expect(await classifyActiveRow(supabase, row(OVERDUE))).toEqual({ kind: 'expired' })
    })

    it('returns the session when the RPC says not overdue even if the app clock reads overdue (DB clock wins); RPC once, one re-read', async () => {
      const { supabase, rpc, from } = client(NOT_OVERDUE, {
        data: row(OVERDUE),
        error: null,
      })
      expect(await classifyActiveRow(supabase, row(OVERDUE))).toMatchObject({
        kind: 'session',
        session: { sessionId: 'sess-1' },
      })
      expect(rpc).toHaveBeenCalledTimes(1)
      expect(from).toHaveBeenCalledTimes(1)
      expect(console.error).not.toHaveBeenCalled()
    })

    it('orphans when the re-read errors', async () => {
      const { supabase, rpc, from } = client(NOT_OVERDUE, {
        data: null,
        error: { message: 'boom' },
      })
      expect(await classifyActiveRow(supabase, row(OVERDUE))).toEqual({
        kind: 'orphaned',
        reason: AUTO_COMPLETE_FAILED,
      })
      expect(rpc).toHaveBeenCalledTimes(1)
      expect(from).toHaveBeenCalledTimes(1)
      expect(console.error).toHaveBeenCalledWith(
        '[getActiveInternalExamSession] Re-read failed:',
        'sess-1',
        'boom',
      )
    })

    it('classifyRows lists the extended session and leaves orphanedSessionIds empty', async () => {
      const { supabase } = client(NOT_OVERDUE, {
        data: row({ ...OVERDUE, extra_seconds: 900 }),
        error: null,
      })
      const r = await classifyRows(supabase, [row(OVERDUE)])
      expect(r.sessions.map((x) => x.sessionId)).toEqual(['sess-1'])
      expect(r.orphanedSessionIds).toEqual([])
      expect(r.expiredSessionIds).toEqual([])
    })
  })

  it('keeps an overdue-by-base row inside its extended window', async () => {
    const { supabase, rpc } = client()
    const c = await classifyActiveRow(
      supabase,
      row({ time_limit_seconds: 60, extra_seconds: 600, started_at: '2026-04-29T10:28:29.000Z' }),
    )
    expect(c.kind).toBe('session')
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('loadOrgId', () => {
  const users = (result: { data: unknown; error: { message: string } | null }) =>
    ({
      from: () => ({
        select: () => ({
          eq: () => ({ is: () => ({ maybeSingle: () => Promise.resolve(result) }) }),
        }),
      }),
    }) as never

  it('returns the organization id', async () => {
    expect(await loadOrgId(users({ data: { organization_id: 'org-1' }, error: null }), 'u')).toBe(
      'org-1',
    )
  })

  it('returns null when there is no live user row', async () => {
    expect(await loadOrgId(users({ data: null, error: null }), 'u')).toBeNull()
  })

  it('returns an Error on a lookup failure', async () => {
    expect(await loadOrgId(users({ data: null, error: { message: 'boom' } }), 'u')).toBeInstanceOf(
      Error,
    )
  })

  it('returns an Error when the row has no organization', async () => {
    expect(
      await loadOrgId(users({ data: { organization_id: null }, error: null }), 'u'),
    ).toBeInstanceOf(Error)
  })
})

describe('loadActiveRows', () => {
  function queries(result: { data: unknown; error: { message: string } | null }) {
    const calls: Array<[string, ...unknown[]]> = []
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'is', 'order']) {
      chain[m] = (...args: unknown[]) => {
        calls.push([m, ...args])
        return chain
      }
    }
    chain.limit = (n: number) => {
      calls.push(['limit', n])
      return Promise.resolve(result)
    }
    return { supabase: { from: () => chain } as never, calls }
  }

  it('applies every filter, the order and the limit', async () => {
    const { supabase, calls } = queries({ data: [row()], error: null })
    expect(await loadActiveRows(supabase, 'u-1', 'org-1')).toEqual([row()])
    expect(calls).toEqual([
      [
        'select',
        'id, subject_id, started_at, time_limit_seconds, extra_seconds, config, easa_subjects(name, short)',
      ],
      ['eq', 'student_id', 'u-1'],
      ['eq', 'organization_id', 'org-1'],
      ['is', 'ended_at', null],
      ['is', 'deleted_at', null],
      ['eq', 'mode', 'internal_exam'],
      ['order', 'started_at', { ascending: false }],
      ['limit', 50],
    ])
  })

  it('returns an Error and logs on a query error', async () => {
    const { supabase } = queries({ data: null, error: { message: 'boom' } })
    const r = await loadActiveRows(supabase, 'u-1', 'org-1')
    expect(r).toBeInstanceOf(Error)
    expect((r as Error).message).toBe(FETCH_FAILED)
    expect(console.error).toHaveBeenCalledWith(
      '[getActiveInternalExamSession] Query error:',
      'boom',
    )
  })

  it('returns [] when data is null', async () => {
    const { supabase } = queries({ data: null, error: null })
    expect(await loadActiveRows(supabase, 'u-1', 'org-1')).toEqual([])
  })
})

describe('classifyRows', () => {
  it('sorts a mixed batch into three buckets', async () => {
    const { supabase } = client()
    const rows = [
      row({ id: 'ok' }),
      row({ id: 'late', started_at: '2026-04-29T08:00:00.000Z' }),
      row({ id: 'bad', config: null }),
    ]
    const r = await classifyRows(supabase, rows)
    expect(r.sessions.map((s) => s.sessionId)).toEqual(['ok'])
    expect(r.expiredSessionIds).toEqual(['late'])
    expect(r.orphanedSessionIds).toEqual(['bad'])
  })

  it('does not log an AUTO_COMPLETE_FAILED orphan', async () => {
    const { supabase } = client({ error: { message: 'rpc down' } })
    const r = await classifyRows(supabase, [row({ started_at: '2026-04-29T08:00:00.000Z' })])
    expect(r.orphanedSessionIds).toEqual(['sess-1'])
    const skipped = vi
      .mocked(console.error)
      .mock.calls.filter((c) => String(c[0]).includes('Skipping row'))
    expect(skipped).toHaveLength(0)
  })

  it('logs any other orphan', async () => {
    const { supabase } = client()
    await classifyRows(supabase, [row({ config: null })])
    expect(console.error).toHaveBeenCalledWith(
      '[getActiveInternalExamSession] Skipping row (malformed questionIds):',
      'sess-1',
    )
  })
})
