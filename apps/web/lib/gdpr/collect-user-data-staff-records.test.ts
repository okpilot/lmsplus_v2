import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ about: vi.fn(), authored: vi.fn(), incidents: vi.fn() }))

vi.mock('./collect-staff-records-query', () => ({
  fetchAttemptNotesAbout: m.about,
  fetchAttemptNotesAuthored: m.authored,
  fetchIncidentsAuthored: m.incidents,
}))

import { collectUserData } from './collect-user-data'

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000001'
const ORG_ID = 'bbbbbbbb-0000-4000-a000-000000000002'
const KEYS = ['exam_attempt_notes', 'exam_attempt_notes_authored', 'exam_sitting_incidents']

const MOCK_USER = {
  id: USER_ID,
  email: 'u@example.com',
  full_name: 'Jane Smith',
  role: 'instructor',
  created_at: '2026-01-01T00:00:00Z',
  last_active_at: null,
}

/** Every read resolves empty; `.single()` resolves the user row. Records tables read. */
function makeClient(userResult: unknown = { data: MOCK_USER, error: null }) {
  const tables: string[] = []
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void) => resolve({ data: [], count: 0, error: null })
      }
      if (prop === 'single') return () => Promise.resolve(userResult)
      return () => new Proxy(target, handler)
    },
  }
  const client = {
    from: (t: string) => {
      tables.push(t)
      return new Proxy({} as Record<string, unknown>, handler)
    },
  } as unknown as SupabaseClient<Database>
  return { client, tables }
}

const NOTE_ABOUT = {
  id: 'n-1',
  session_id: 's-1',
  author_id: 'u-2',
  note: 'text',
  created_at: 't',
  edited_at: null,
  deleted_at: null,
}
const NOTE_AUTHORED = {
  id: 'n-2',
  session_id: 's-2',
  created_at: 't',
  edited_at: null,
  deleted_at: null,
}
const INCIDENT = {
  id: 'i-1',
  sitting_id: 'x-1',
  category: 'other',
  created_at: 't',
  edited_at: null,
  deleted_at: null,
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  m.about.mockResolvedValue({ data: [NOTE_ABOUT], error: null })
  m.authored.mockResolvedValue({ data: [NOTE_AUTHORED], error: null })
  m.incidents.mockResolvedValue({ data: [INCIDENT], error: null })
})

describe('collectUserData staffRecords option (B13)', () => {
  it('adds the three sections when requested, reading with the user and organization ids', async () => {
    const { client } = makeClient()
    const result = await collectUserData(client, USER_ID, {
      staffRecords: { organizationId: ORG_ID },
    })
    const r = result as unknown as Record<string, unknown>
    expect(r.exam_attempt_notes).toEqual([NOTE_ABOUT])
    expect(r.exam_attempt_notes_authored).toEqual([NOTE_AUTHORED])
    expect(r.exam_sitting_incidents).toEqual([INCIDENT])
    expect(m.about).toHaveBeenCalledWith(client, USER_ID, ORG_ID)
    expect(m.authored).toHaveBeenCalledWith(client, USER_ID, ORG_ID)
    expect(m.incidents).toHaveBeenCalledWith(client, USER_ID, ORG_ID)
    expect(result.warnings).toEqual([])
  })

  it.each([
    ['exam_attempt_notes', () => m.about],
    ['exam_attempt_notes_authored', () => m.authored],
    ['exam_sitting_incidents', () => m.incidents],
  ])('adds one %s warning and an empty section when that read fails', async (section, mock) => {
    mock().mockResolvedValue({ data: [], error: { message: 'pg: secret detail' } })
    const { client } = makeClient()
    const result = await collectUserData(client, USER_ID, {
      staffRecords: { organizationId: ORG_ID },
    })
    expect(result.warnings.filter((w) => w.section === section)).toHaveLength(1)
    expect(result.warnings).toHaveLength(1)
    expect(JSON.stringify(result.warnings)).not.toContain('secret')
    expect((result as unknown as Record<string, unknown>)[section]).toEqual([])
  })

  it('omits the keys, never calls a staff reader and never reads either table by default', async () => {
    const { client, tables } = makeClient()
    const result = await collectUserData(client, USER_ID)
    for (const k of KEYS) expect(Object.keys(result)).not.toContain(k)
    expect(m.about).not.toHaveBeenCalled()
    expect(m.authored).not.toHaveBeenCalled()
    expect(m.incidents).not.toHaveBeenCalled()
    expect(tables).not.toContain('exam_attempt_notes')
    expect(tables).not.toContain('exam_sitting_incidents')
    expect(result.warnings.map((w) => w.section)).not.toEqual(expect.arrayContaining(KEYS))
  })

  it('omits the keys when the option is passed without staffRecords', async () => {
    const { client } = makeClient()
    const result = await collectUserData(client, USER_ID, {})
    for (const k of KEYS) expect(Object.keys(result)).not.toContain(k)
    expect(m.about).not.toHaveBeenCalled()
  })

  it('throws User not found without calling any staff reader', async () => {
    const { client: failing } = makeClient({ data: null, error: { message: 'x' } })
    await expect(
      collectUserData(failing, USER_ID, { staffRecords: { organizationId: ORG_ID } }),
    ).rejects.toThrow('User not found')
    expect(m.about).not.toHaveBeenCalled()
    expect(m.authored).not.toHaveBeenCalled()
    expect(m.incidents).not.toHaveBeenCalled()
  })
})
