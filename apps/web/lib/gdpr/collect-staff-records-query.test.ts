import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  fetchAttemptNotesAbout,
  fetchAttemptNotesAuthored,
  fetchIncidentsAuthored,
} from './collect-staff-records-query'

const { mockFetchAllRows } = vi.hoisted(() => ({ mockFetchAllRows: vi.fn() }))

vi.mock('@/lib/supabase-paginate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase-paginate')>()),
  fetchAllRows: mockFetchAllRows,
}))

const USER = 'user-1'
const ORG = 'org-1'

type Call = [string, unknown[]]

function makeClient() {
  const calls: Call[] = []
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, prop) {
      if (prop === 'then') return undefined
      return (...args: unknown[]) => {
        calls.push([String(prop), args])
        return new Proxy(target, handler)
      }
    },
  }
  const client = {
    from: (table: string) => {
      calls.push(['from', [table]])
      return new Proxy({} as Record<string, unknown>, handler)
    },
  } as unknown as SupabaseClient<Database>
  return { client, calls }
}

/** Runs both factories handed to fetchAllRows and returns what they recorded. */
async function run(
  fn: (c: SupabaseClient<Database>, u: string, o: string) => unknown,
): Promise<Call[]> {
  const { client, calls } = makeClient()
  mockFetchAllRows.mockImplementationOnce(
    async (count: () => unknown, page: (a: number, b: number) => unknown) => {
      count()
      page(0, 999)
      return { data: [], error: null }
    },
  )
  await fn(client, USER, ORG)
  return calls
}

const selects = (calls: Call[]) => calls.filter(([m]) => m === 'select').map(([, a]) => a)
const pageSelect = (calls: Call[]) =>
  String(selects(calls).find((a) => !(a[1] as { head?: boolean } | undefined)?.head)?.[0])
const eqs = (calls: Call[]) => calls.filter(([m]) => m === 'eq').map(([, a]) => a)
const cols = (s: string) => s.split(',').map((c) => c.trim())

beforeEach(() => vi.resetAllMocks())

describe('fetchAttemptNotesAbout (B12)', () => {
  it('reads exam_attempt_notes with the note text, edited_at and deleted_at', async () => {
    const calls = await run(fetchAttemptNotesAbout)
    expect(calls.filter(([m]) => m === 'from').map(([, a]) => a[0])).toEqual([
      'exam_attempt_notes',
      'exam_attempt_notes',
    ])
    expect(cols(pageSelect(calls))).toEqual(
      expect.arrayContaining([
        'id',
        'session_id',
        'author_id',
        'note',
        'created_at',
        'edited_at',
        'deleted_at',
      ]),
    )
  })

  it('scopes count and page to student_id and organization_id', async () => {
    const calls = await run(fetchAttemptNotesAbout)
    expect(eqs(calls).filter((a) => a[0] === 'student_id')).toEqual([
      ['student_id', USER],
      ['student_id', USER],
    ])
    expect(eqs(calls).filter((a) => a[0] === 'organization_id')).toEqual([
      ['organization_id', ORG],
      ['organization_id', ORG],
    ])
    expect(eqs(calls).some((a) => a[0] === 'author_id')).toBe(false)
  })

  it('has no deleted_at filter and pages in a stable order', async () => {
    const calls = await run(fetchAttemptNotesAbout)
    const filters = ['is', 'not', 'neq', 'filter', 'gt', 'gte', 'lt', 'lte', 'or']
    expect(calls.filter(([m, a]) => filters.includes(m) && String(a[0]) === 'deleted_at')).toEqual(
      [],
    )
    expect(eqs(calls).some((a) => a[0] === 'deleted_at')).toBe(false)
    expect(calls.filter(([m]) => m === 'order').map(([, a]) => a[0])).toEqual(['created_at', 'id'])
    expect(calls.some(([m, a]) => m === 'range' && a[0] === 0 && a[1] === 999)).toBe(true)
  })
})

describe('fetchAttemptNotesAuthored (B12)', () => {
  it('selects metadata only: no note, no student_id', async () => {
    const calls = await run(fetchAttemptNotesAuthored)
    const c = cols(pageSelect(calls))
    expect(c).toEqual(
      expect.arrayContaining(['id', 'session_id', 'created_at', 'edited_at', 'deleted_at']),
    )
    expect(c).not.toContain('note')
    expect(c).not.toContain('student_id')
    expect(c).not.toContain('*')
  })

  it('scopes to author_id and organization_id, no deleted_at filter, stable order', async () => {
    const calls = await run(fetchAttemptNotesAuthored)
    expect(calls.filter(([m]) => m === 'from').map(([, a]) => a[0])).toEqual([
      'exam_attempt_notes',
      'exam_attempt_notes',
    ])
    expect(eqs(calls).filter((a) => a[0] === 'author_id')).toHaveLength(2)
    expect(eqs(calls)).toContainEqual(['author_id', USER])
    expect(eqs(calls)).toContainEqual(['organization_id', ORG])
    expect(eqs(calls).some((a) => a[0] === 'student_id' || a[0] === 'deleted_at')).toBe(false)
    expect(calls.filter(([m]) => m === 'order').map(([, a]) => a[0])).toEqual(['created_at', 'id'])
  })
})

describe('fetchIncidentsAuthored (B12)', () => {
  it('reads exam_sitting_incidents with category and no incident_text or student_id', async () => {
    const calls = await run(fetchIncidentsAuthored)
    expect(calls.filter(([m]) => m === 'from').map(([, a]) => a[0])).toEqual([
      'exam_sitting_incidents',
      'exam_sitting_incidents',
    ])
    const c = cols(pageSelect(calls))
    expect(c).toEqual(
      expect.arrayContaining([
        'id',
        'sitting_id',
        'category',
        'created_at',
        'edited_at',
        'deleted_at',
      ]),
    )
    expect(c).not.toContain('incident_text')
    expect(c).not.toContain('student_id')
    expect(c).not.toContain('*')
  })

  it('scopes to author_id and organization_id, no deleted_at filter, stable order', async () => {
    const calls = await run(fetchIncidentsAuthored)
    expect(eqs(calls)).toContainEqual(['author_id', USER])
    expect(eqs(calls)).toContainEqual(['organization_id', ORG])
    expect(eqs(calls).some((a) => a[0] === 'deleted_at')).toBe(false)
    expect(calls.filter(([m]) => m === 'order').map(([, a]) => a[0])).toEqual(['created_at', 'id'])
  })
})

describe('every reader (B12)', () => {
  it.each([
    ['fetchAttemptNotesAbout', fetchAttemptNotesAbout],
    ['fetchAttemptNotesAuthored', fetchAttemptNotesAuthored],
    ['fetchIncidentsAuthored', fetchIncidentsAuthored],
  ])('%s returns the fetchAllRows result unchanged', async (_n, fn) => {
    mockFetchAllRows.mockResolvedValueOnce({ data: [{ id: 'r-1' }], error: null })
    const { client } = makeClient()
    expect(await fn(client, USER, ORG)).toEqual({ data: [{ id: 'r-1' }], error: null })
  })

  it.each([
    ['fetchAttemptNotesAbout', fetchAttemptNotesAbout],
    ['fetchAttemptNotesAuthored', fetchAttemptNotesAuthored],
    ['fetchIncidentsAuthored', fetchIncidentsAuthored],
  ])('%s returns the page error after a successful count', async (_n, fn) => {
    const error = { message: 'page failed' }
    mockFetchAllRows.mockImplementationOnce(async (count: () => unknown) => {
      count()
      return { data: [], error }
    })
    const { client } = makeClient()
    const result = await fn(client, USER, ORG)
    expect(result.error).toBe(error)
  })
})
