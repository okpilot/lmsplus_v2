import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { collectUserData } from './collect-user-data'

const USER = {
  id: 'user-1',
  email: 's@example.com',
  full_name: 'Jane',
  role: 'student',
  created_at: '2026-01-01T00:00:00Z',
  last_active_at: null,
}

const PROGRESS = {
  session_id: 'sess-1',
  question_id: 'q-1',
  answer: { selected_option_id: 'a' },
  time_spent_ms: 1200,
  answered_at: '2026-03-01T10:00:00Z',
  updated_at: '2026-03-01T10:00:01Z',
}

const SESSION = {
  id: 'sess-1',
  mode: 'quick_quiz',
  subject_id: null,
  topic_id: null,
  total_questions: 5,
  correct_count: 2,
  score_percentage: 40,
  started_at: '2026-03-01T09:00:00Z',
  ended_at: null,
  voided_at: null,
  current_index: 3,
  pinned_question_ids: ['q-1', 'q-2'],
  active_device_id: 'dev-1',
  declaration_version: 'remote-v1',
  declaration_accepted_at: '2026-03-01T09:00:05Z',
  extra_seconds: 600,
  end_reason: 'misconduct',
  end_reason_text: 'Phone in use',
}

type Mode = { kind: 'rows'; rows: unknown[] } | { kind: 'pageError'; message: string }

/** Proxy chain: count (head) selects resolve a count, page selects resolve rows or an error. */
function makeChain(mode: Mode) {
  const state = { head: false, from: 0, to: Number.MAX_SAFE_INTEGER }
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void) => {
          if (mode.kind === 'pageError') {
            return resolve(
              state.head
                ? { count: 3, error: null }
                : { data: null, error: { message: mode.message } },
            )
          }
          return resolve(
            state.head
              ? { count: mode.rows.length, error: null }
              : { data: mode.rows.slice(state.from, state.to + 1), error: null },
          )
        }
      }
      if (prop === 'single') return () => Promise.resolve({ data: USER, error: null })
      if (prop === 'select') {
        return (_c: unknown, opts?: { head?: boolean }) => {
          state.head = Boolean(opts?.head)
          return new Proxy(target, handler)
        }
      }
      if (prop === 'range') {
        return (from: number, to: number) => {
          state.from = from
          state.to = to
          return new Proxy(target, handler)
        }
      }
      return () => new Proxy(target, handler)
    },
  }
  return new Proxy({} as Record<string, unknown>, handler)
}

function makeClient(progress: Mode, sessions: unknown[] = [SESSION]) {
  const tables: string[] = []
  const client = {
    from: (table: string) => {
      tables.push(table)
      if (table === 'quiz_session_progress') return makeChain(progress)
      if (table === 'quiz_sessions') return makeChain({ kind: 'rows', rows: sessions })
      return makeChain({ kind: 'rows', rows: [] })
    },
  } as unknown as SupabaseClient<Database>
  return { client, tables }
}

/** quiz_sessions rows are projected to the columns the select string names, as PostgREST does. */
function makeSelectAwareClient(sessions: Record<string, unknown>[]) {
  const base = makeClient({ kind: 'rows', rows: [] }, sessions).client
  return {
    from: (table: string) => {
      if (table !== 'quiz_sessions')
        return (base as unknown as { from: (t: string) => unknown }).from(table)
      return {
        select: (cols: unknown, opts?: unknown) => {
          const named = new Set(
            String(cols)
              .split(',')
              .map((c) => c.trim()),
          )
          const projected = sessions.map((row) =>
            Object.fromEntries(Object.entries(row).filter(([k]) => named.has(k))),
          )
          const chain = makeChain({ kind: 'rows', rows: projected }) as unknown as {
            select: (c: unknown, o?: unknown) => unknown
          }
          return chain.select(cols, opts)
        },
      }
    },
  } as unknown as SupabaseClient<Database>
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('collectUserData — progress and session columns', () => {
  it('includes the student in-progress answers and timings in the export', async () => {
    const payload = await collectUserData(
      makeClient({ kind: 'rows', rows: [PROGRESS] }).client,
      'user-1',
    )

    expect(payload.quiz_progress).toEqual([PROGRESS])
    expect(payload.warnings).toEqual([])
  })

  it('warns and exports an empty progress section when a page read fails after a successful count', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    const payload = await collectUserData(
      makeClient({ kind: 'pageError', message: 'boom' }).client,
      'user-1',
    )

    expect(payload.quiz_progress).toEqual([])
    expect(payload.warnings.map((w) => w.section)).toEqual(['quiz_progress'])
    expect(errSpy).toHaveBeenCalledWith('[collectUserData] quiz_progress query failed:', 'boom')
  })

  it('exports the resume position, pinned questions and active device on each session', async () => {
    const payload = await collectUserData(makeClient({ kind: 'rows', rows: [] }).client, 'user-1')

    expect(payload.quiz_sessions[0]).toMatchObject({
      current_index: 3,
      pinned_question_ids: ['q-1', 'q-2'],
      active_device_id: 'dev-1',
    })
  })

  it('exports declaration_version and declaration_accepted_at on each session, null for legacy-code sessions', async () => {
    const payload = await collectUserData(
      makeClient({ kind: 'rows', rows: [] }, [
        SESSION,
        { ...SESSION, id: 'sess-2', declaration_version: null, declaration_accepted_at: null },
      ]).client,
      'user-1',
    )

    expect(payload.quiz_sessions[0]).toMatchObject({
      declaration_version: 'remote-v1',
      declaration_accepted_at: '2026-03-01T09:00:05Z',
    })
    expect(payload.quiz_sessions[1]).toHaveProperty('declaration_version', null)
    expect(payload.quiz_sessions[1]).toHaveProperty('declaration_accepted_at', null)
  })

  it('selects declaration_version and declaration_accepted_at from quiz_sessions', async () => {
    const selects: string[] = []
    const base = makeClient({ kind: 'rows', rows: [] }).client
    const client = {
      from: (table: string) => {
        const chain = (base as unknown as { from: (t: string) => Record<string, unknown> }).from(
          table,
        )
        if (table !== 'quiz_sessions') return chain
        return new Proxy(chain, {
          get(target, prop, recv) {
            if (prop === 'select') {
              return (cols: unknown, opts?: unknown) => {
                selects.push(String(cols))
                return (target.select as (c: unknown, o?: unknown) => unknown)(cols, opts)
              }
            }
            return Reflect.get(target, prop, recv)
          },
        })
      },
    } as unknown as SupabaseClient<Database>

    await collectUserData(client, 'user-1')

    expect(selects.some((c) => /\bdeclaration_version\b/.test(c))).toBe(true)
    expect(selects.some((c) => /\bdeclaration_accepted_at\b/.test(c))).toBe(true)
  })

  it('exports progress even when the student has no non-discarded sessions', async () => {
    const { client, tables } = makeClient({ kind: 'rows', rows: [PROGRESS] }, [])

    const payload = await collectUserData(client, 'user-1')

    expect(payload.quiz_sessions).toEqual([])
    expect(payload.quiz_progress).toEqual([PROGRESS])
    expect(payload.warnings).toEqual([])
    expect(tables).toContain('quiz_session_progress')
  })

  it('exports voided_at on each session, null and set', async () => {
    const voidedAt = '2026-03-01T09:30:00Z'
    const payload = await collectUserData(
      makeClient({ kind: 'rows', rows: [] }, [
        SESSION,
        { ...SESSION, id: 'sess-2', voided_at: voidedAt },
      ]).client,
      'user-1',
    )

    expect(payload.quiz_sessions[0]).toHaveProperty('voided_at', null)
    expect(payload.quiz_sessions[1]).toHaveProperty('voided_at', voidedAt)
  })

  it('selects voided_at from quiz_sessions', async () => {
    const selects: string[] = []
    const base = makeClient({ kind: 'rows', rows: [] }).client
    const client = {
      from: (table: string) => {
        const chain = (base as unknown as { from: (t: string) => Record<string, unknown> }).from(
          table,
        )
        if (table !== 'quiz_sessions') return chain
        return new Proxy(chain, {
          get(target, prop, recv) {
            if (prop === 'select') {
              return (cols: unknown, opts?: unknown) => {
                selects.push(String(cols))
                return (target.select as (c: unknown, o?: unknown) => unknown)(cols, opts)
              }
            }
            return Reflect.get(target, prop, recv)
          },
        })
      },
    } as unknown as SupabaseClient<Database>

    await collectUserData(client, 'user-1')

    expect(selects.some((c) => /\bvoided_at\b/.test(c))).toBe(true)
  })
  it('3.16c C7: exports end_reason and end_reason_text on each session', async () => {
    const payload = await collectUserData(
      makeSelectAwareClient([
        SESSION,
        { ...SESSION, id: 'sess-2', end_reason: null, end_reason_text: null },
      ]),
      'user-1',
    )

    expect(payload.quiz_sessions[0]).toHaveProperty('end_reason', 'misconduct')
    expect(payload.quiz_sessions[0]).toHaveProperty('end_reason_text', 'Phone in use')
    expect(payload.quiz_sessions[1]).toHaveProperty('end_reason', null)
    expect(payload.quiz_sessions[1]).toHaveProperty('end_reason_text', null)
  })

  it('3.16c C7: selects end_reason and end_reason_text from quiz_sessions', async () => {
    const selects: string[] = []
    const base = makeClient({ kind: 'rows', rows: [] }).client
    const client = {
      from: (table: string) => {
        const chain = (base as unknown as { from: (t: string) => Record<string, unknown> }).from(
          table,
        )
        if (table !== 'quiz_sessions') return chain
        return new Proxy(chain, {
          get(target, prop, recv) {
            if (prop === 'select') {
              return (cols: unknown, opts?: unknown) => {
                selects.push(String(cols))
                return (target.select as (c: unknown, o?: unknown) => unknown)(cols, opts)
              }
            }
            return Reflect.get(target, prop, recv)
          },
        })
      },
    } as unknown as SupabaseClient<Database>

    await collectUserData(client, 'user-1')

    expect(selects.some((c) => /\bend_reason\b/.test(c) && /\bend_reason_text\b/.test(c))).toBe(
      true,
    )
  })

  it('3.16e T7: exports end_actor on each session', async () => {
    const payload = await collectUserData(
      makeSelectAwareClient([
        { ...SESSION, end_actor: 'admin' },
        { ...SESSION, id: 'sess-2', end_reason: null, end_reason_text: null, end_actor: null },
      ]),
      'user-1',
    )

    expect(payload.quiz_sessions[0]).toHaveProperty('end_actor', 'admin')
    expect(payload.quiz_sessions[1]).toHaveProperty('end_actor', null)
  })

  it('3.16e T7: selects end_actor from quiz_sessions', async () => {
    const selects: string[] = []
    const base = makeClient({ kind: 'rows', rows: [] }).client
    const client = {
      from: (table: string) => {
        const chain = (base as unknown as { from: (t: string) => Record<string, unknown> }).from(
          table,
        )
        if (table !== 'quiz_sessions') return chain
        return new Proxy(chain, {
          get(target, prop, recv) {
            if (prop === 'select') {
              return (cols: unknown, opts?: unknown) => {
                selects.push(String(cols))
                return (target.select as (c: unknown, o?: unknown) => unknown)(cols, opts)
              }
            }
            return Reflect.get(target, prop, recv)
          },
        })
      },
    } as unknown as SupabaseClient<Database>

    await collectUserData(client, 'user-1')

    expect(selects.some((c) => /\bend_actor\b/.test(c))).toBe(true)
  })

  it('exports extra_seconds on each session', async () => {
    const payload = await collectUserData(makeClient({ kind: 'rows', rows: [] }).client, 'user-1')

    expect(payload.quiz_sessions[0]).toHaveProperty('extra_seconds', 600)
  })

  it('selects extra_seconds from quiz_sessions', async () => {
    const selects: string[] = []
    const base = makeClient({ kind: 'rows', rows: [] }).client
    const client = {
      from: (table: string) => {
        const chain = (base as unknown as { from: (t: string) => Record<string, unknown> }).from(
          table,
        )
        if (table !== 'quiz_sessions') return chain
        return new Proxy(chain, {
          get(target, prop, recv) {
            if (prop === 'select') {
              return (cols: unknown, opts?: unknown) => {
                selects.push(String(cols))
                return (target.select as (c: unknown, o?: unknown) => unknown)(cols, opts)
              }
            }
            return Reflect.get(target, prop, recv)
          },
        })
      },
    } as unknown as SupabaseClient<Database>

    await collectUserData(client, 'user-1')

    expect(selects.some((c) => /\bextra_seconds\b/.test(c))).toBe(true)
  })
})
