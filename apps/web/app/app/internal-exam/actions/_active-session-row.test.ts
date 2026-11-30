import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type ActiveRow,
  AUTO_COMPLETE_FAILED,
  classifyActiveRow,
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

function client(rpcResult: { error: { message: string } | null } = { error: null }) {
  const rpc = vi.fn().mockResolvedValue(rpcResult)
  return { supabase: { rpc } as never, rpc }
}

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

  it('orphans an overdue row whose auto-complete fails', async () => {
    const { supabase } = client({ error: { message: 'session is not overdue' } })
    const c = await classifyActiveRow(
      supabase,
      row({ time_limit_seconds: 60, started_at: '2026-04-29T10:28:29.000Z' }),
    )
    expect(c).toEqual({ kind: 'orphaned', reason: AUTO_COMPLETE_FAILED })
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
