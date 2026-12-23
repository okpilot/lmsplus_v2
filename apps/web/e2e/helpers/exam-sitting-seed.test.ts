import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockGetAdminClient, mockSkip } = vi.hoisted(() => ({
  mockGetAdminClient: vi.fn(),
  mockSkip: vi.fn(),
}))
vi.mock('./utc-rollover', () => ({ skipNearUtcRollover: mockSkip }))
vi.mock('./supabase', () => ({ getAdminClient: mockGetAdminClient }))
vi.mock('./admin-supabase', () => ({
  getAdminClient: mockGetAdminClient,
  ADMIN_TEST_EMAIL: 'admin@lmsplus.local',
}))

import { EXAM_SITTING_E2E_PREFIX } from './exam-sitting-markers'
import { createStudent, insertPassedSession, seedSitting } from './exam-sitting-seed'

type Insert = { table: string; rows: Record<string, unknown>[] }

const isCalls: string[] = []
const questionEqs: string[] = []

function fakeAdmin(
  opts: {
    failUsersInsert?: boolean
    failRollback?: boolean
    dropFirstEntryId?: boolean
    malformedQuestions?: boolean
    questionCount?: number
  } = {},
) {
  const inserts: Insert[] = []
  isCalls.length = 0
  questionEqs.length = 0
  const createUserArgs: Record<string, unknown>[] = []
  const created: string[] = []
  const deleted: string[] = []
  const updates: Insert[] = []
  let n = 0
  const builder = (table: string) => {
    const api: Record<string, unknown> = {}
    let lastInsert: Record<string, unknown>[] = []
    const eqs = new Map<string, unknown>()
    const result = () => {
      if (table === 'easa_subjects') {
        return {
          data: [
            { id: 's-1', short: 'MET', course_id: 'c-1' },
            { id: 's-2', short: 'AIR', course_id: 'c-1' },
            { id: 's-3', short: 'NAV', course_id: 'c-2' },
          ],
          error: null,
        }
      }
      if (table === 'exam_sitting_entries' && lastInsert.length > 0) {
        // PostgREST does not promise input order: hand them back reversed.
        const rows = lastInsert.map((r) => ({ id: `e-${r.subject_id}`, subject_id: r.subject_id }))
        return { data: opts.dropFirstEntryId ? rows.slice(1) : rows.reverse(), error: null }
      }
      if (table === 'questions' && opts.malformedQuestions) return { data: [{}], error: null }
      if (table === 'questions') {
        const count = opts.questionCount ?? 3
        const pool = ['org-1', 'org-other'].flatMap((organization_id) =>
          ['s-1', 's-2', 's-3'].flatMap((subject_id) =>
            Array.from({ length: count }, (_, i) => ({
              id: `q-${organization_id}-${subject_id}-${i}`,
              organization_id,
              subject_id,
              options: [{ id: 'a' }, { id: 'b' }],
            })),
          ),
        )
        const rows = pool.filter((q) =>
          [...eqs].every(([col, val]) => (q as Record<string, unknown>)[col] === val),
        )
        return { data: rows.map(({ id, options }) => ({ id, options })), error: null }
      }
      return {
        data: [{ id: `id-${++n}`, short: 'FPM', course_id: 'course-1', organization_id: 'org-1' }],
        error: null,
      }
    }
    api.eq = (col: string, val: unknown) => {
      eqs.set(col, val)
      if (table === 'questions') questionEqs.push(`${col}=${val}`)
      return api
    }
    for (const m of ['select', 'in', 'order', 'limit', 'like', 'neq']) {
      api[m] = () => api
    }
    api.is = (col: string, val: unknown) => {
      isCalls.push(`is:${table}:${col}=${val}`)
      return api
    }
    api.insert = (rows: Record<string, unknown> | Record<string, unknown>[]) => {
      lastInsert = Array.isArray(rows) ? rows : [rows]
      inserts.push({ table, rows: lastInsert })
      if (table === 'users' && opts.failUsersInsert) {
        return Promise.resolve({ data: null, error: { message: 'duplicate key' } })
      }
      return api
    }
    api.update = (row: Record<string, unknown>) => {
      updates.push({ table, rows: [row] })
      return api
    }
    api.single = () =>
      Promise.resolve({ data: { id: `id-${++n}`, organization_id: 'org-1' }, error: null })
    api.maybeSingle = () =>
      Promise.resolve({
        data: table === 'exam_configs' ? { pass_mark: 70 } : { id: `id-${++n}` },
        error: null,
      })
    // biome-ignore lint/suspicious/noThenProperty: awaitable mock
    api.then = (r: (v: unknown) => void) => Promise.resolve(result()).then(r)
    return api
  }
  mockGetAdminClient.mockReturnValue({
    from: builder,
    auth: {
      admin: {
        createUser: async (attrs: Record<string, unknown>) => {
          createUserArgs.push(attrs)
          const id = `u-${++n}`
          created.push(id)
          return { data: { user: { id } }, error: null }
        },
        deleteUser: async (id: string) => {
          deleted.push(id)
          return { error: opts.failRollback ? { message: 'auth down' } : null }
        },
      },
    },
  })
  return { inserts, createUserArgs, created, deleted, updates }
}

const ROLLOVER_SKIP = new Error('rollover skip')
beforeEach(() => vi.resetAllMocks())

describe('seedSitting', () => {
  it('skips the test near the UTC rollover before seeding', async () => {
    fakeAdmin()
    mockSkip.mockImplementationOnce(() => {
      throw ROLLOVER_SKIP
    })
    await expect(seedSitting({ people: [{ name: 'Ann', entries: [] }] })).rejects.toBe(
      ROLLOVER_SKIP,
    )
    expect(mockGetAdminClient).not.toHaveBeenCalled()
  })

  it('inserts a sitting carrying the E2E-SIT- marker in permitted_materials', async () => {
    const { inserts } = fakeAdmin()
    await seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'live' }] }] })
    const sitting = inserts.find((i) => i.table === 'exam_sittings')
    expect(String(sitting?.rows[0]?.permitted_materials)).toMatch(
      new RegExp(`^${EXAM_SITTING_E2E_PREFIX}`),
    )
  })

  it('defaults the invigilator to the admin and honours invigilatorId', async () => {
    const first = fakeAdmin()
    await seedSitting({ people: [{ name: 'Ann', entries: [] }] })
    const dflt = first.inserts.find((i) => i.table === 'exam_sittings')?.rows[0]
    expect(typeof dflt?.invigilator_id).toBe('string')
    expect(typeof dflt?.created_by).toBe('string')
    expect(dflt?.invigilator_id).toBe(dflt?.created_by)
    const second = fakeAdmin()
    await seedSitting({ invigilatorId: 'instr-1', people: [{ name: 'Ann', entries: [] }] })
    const row = second.inserts.find((i) => i.table === 'exam_sittings')?.rows[0]
    expect(row?.invigilator_id).toBe('instr-1')
    expect(row?.created_by).toBe(dflt?.created_by)
    expect(row?.created_by).not.toBe('instr-1')
  })

  it('filters the admin lookup to non-deleted users', async () => {
    fakeAdmin()
    await seedSitting({ people: [{ name: 'Ann', entries: [] }] })
    expect(isCalls).toContain('is:users:deleted_at=null')
  })

  it('seeds one candidate per person and one entry per listed exam', async () => {
    const { inserts } = fakeAdmin()
    await seedSitting({
      people: [
        { name: 'Ann', entries: [{ state: 'live' }, { state: 'no_code' }] },
        { name: 'Bea', entries: [] },
      ],
    })
    const cands = inserts
      .filter((i) => i.table === 'exam_sitting_candidates')
      .flatMap((i) => i.rows)
    const entries = inserts.filter((i) => i.table === 'exam_sitting_entries').flatMap((i) => i.rows)
    expect(cands).toHaveLength(2)
    expect(entries).toHaveLength(2)
  })

  it('returns the sitting id and the seeded people', async () => {
    fakeAdmin()
    const r = await seedSitting({ people: [{ name: 'Ann', entries: [] }] })
    expect(typeof r.sittingId).toBe('string')
    expect(r.people[0]).toMatchObject({ name: 'Ann' })
    expect(typeof r.people[0]?.userId).toBe('string')
  })

  it('rolls the auth user back when the users insert fails', async () => {
    const { created, deleted } = fakeAdmin({ failUsersInsert: true })
    await expect(
      seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'live' }] }] }),
    ).rejects.toThrow(/users row/)
    expect(deleted).toEqual(created)
    expect(deleted).toHaveLength(1)
  })

  it('reports a failed rollback alongside the insert error', async () => {
    fakeAdmin({ failUsersInsert: true, failRollback: true })
    await expect(
      seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'live' }] }] }),
    ).rejects.toThrow(/rollback also failed: auth down/)
  })

  it('pairs each seeded code with its own entry when the insert returns rows out of order', async () => {
    const { inserts } = fakeAdmin()
    await seedSitting({
      people: [{ name: 'Ann', entries: [{ state: 'live' }, { state: 'expired' }] }],
    })
    const entries = inserts.filter((i) => i.table === 'exam_sitting_entries').flatMap((i) => i.rows)
    const codes = inserts.filter((i) => i.table === 'internal_exam_codes').flatMap((i) => i.rows)
    expect(entries).toHaveLength(2)
    expect(codes).toHaveLength(2)
    for (const c of codes) expect(c.sitting_entry_id).toBe(`e-${c.subject_id}`)
  })

  it('fails loudly when an entry id is missing from the insert result', async () => {
    fakeAdmin({ dropFirstEntryId: true })
    await expect(
      seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'live' }, { state: 'live' }] }] }),
    ).rejects.toThrow(/entry id/)
  })
})

describe('seedSitting addable people, enrolment and groups', () => {
  it('creates addable students that are not candidates and deactivates the flagged one', async () => {
    const { inserts, updates } = fakeAdmin()
    const r = await seedSitting({
      people: [{ name: 'Ann', entries: [] }],
      addable: [{ name: 'Zed' }, { name: 'Dee', deactivated: true }],
    })
    const cands = inserts
      .filter((i) => i.table === 'exam_sitting_candidates')
      .flatMap((i) => i.rows)
    expect(cands).toHaveLength(1)
    const users = inserts.filter((i) => i.table === 'users').flatMap((i) => i.rows)
    expect(users.map((u) => u.full_name)).toEqual(expect.arrayContaining(['Ann', 'Zed', 'Dee']))
    expect(users.every((u) => String(u.email).startsWith('e2e-sit-'))).toBe(true)
    expect(r.addable.map((a) => a.name)).toEqual(['Zed', 'Dee'])
    const dead = updates.find((u) => u.table === 'users')
    expect(dead?.rows[0]).toHaveProperty('deleted_at')
  })

  it('enrols an enrolled person without exams in the first configured subject course', async () => {
    const { inserts } = fakeAdmin()
    await seedSitting({
      people: [
        { name: 'Ann', entries: [], enrolled: true },
        { name: 'Bea', entries: [] },
      ],
    })
    const enrol = inserts.filter((i) => i.table === 'course_enrolments').flatMap((i) => i.rows)
    expect(enrol).toHaveLength(1)
    expect(enrol[0]).toMatchObject({ course_id: 'c-1' })
  })

  it('builds groups named E2E-GRP-SIT- with the listed people and addable people as members', async () => {
    const { inserts } = fakeAdmin()
    const r = await seedSitting({
      people: [{ name: 'Ann', entries: [] }],
      addable: [{ name: 'Zed' }],
      groups: [{ name: 'Alpha', members: ['Ann', 'Zed'] }],
    })
    const group = inserts.find((i) => i.table === 'student_groups')
    expect(group?.rows[0]).toMatchObject({ name: 'E2E-GRP-SIT-Alpha' })
    const members = inserts.find((i) => i.table === 'student_group_members')
    expect(members?.rows.map((m) => m.user_id)).toEqual([r.people[0]?.userId, r.addable[0]?.userId])
    expect(r.groups[0]?.name).toBe('E2E-GRP-SIT-Alpha')
  })

  it('rejects a group member that is not a seeded person', async () => {
    fakeAdmin()
    await expect(
      seedSitting({ people: [], groups: [{ name: 'Alpha', members: ['Nobody'] }] }),
    ).rejects.toThrow(/unknown member Nobody/)
  })
})

describe('seedSitting subjects', () => {
  it('returns the subjects its exams are drawn from', async () => {
    fakeAdmin()
    const r = await seedSitting({ people: [{ name: 'Ann', entries: [] }] })
    expect(r.subjects[0]).toMatchObject({ short: 'MET', course_id: 'c-1' })
  })
})

describe('insertPassedSession', () => {
  function configAdmin(res: { data: unknown; error: { message: string } | null }) {
    const filters: string[] = []
    const insert = vi.fn()
    const chain: Record<string, unknown> = {}
    for (const m of ['select', 'order', 'limit']) chain[m] = () => chain
    chain.eq = (col: string, v: unknown) => {
      filters.push(`eq:${col}=${String(v)}`)
      return chain
    }
    chain.is = (col: string, v: unknown) => {
      filters.push(`is:${col}=${String(v)}`)
      return chain
    }
    chain.maybeSingle = () => Promise.resolve(res)
    const admin = {
      from: (t: string) => (t === 'exam_configs' ? chain : { insert }),
    }
    return { admin, filters, insert }
  }
  const session = {
    orgId: 'o',
    userId: 'u',
    subjectId: 's',
    score: 83,
    endedAt: new Date('2026-11-19T10:00:00.000Z'),
  }

  it('looks the pass mark up by org, subject, enabled and not deleted', async () => {
    const { admin, filters } = configAdmin({ data: null, error: null })
    await insertPassedSession(admin as never, session).catch(() => undefined)
    expect(filters).toEqual(
      expect.arrayContaining([
        'eq:organization_id=o',
        'eq:subject_id=s',
        'eq:enabled=true',
        'is:deleted_at=null',
      ]),
    )
  })

  it('throws without inserting when the subject has no enabled exam config', async () => {
    const { admin, insert } = configAdmin({ data: null, error: null })
    await expect(insertPassedSession(admin as never, session)).rejects.toThrow(
      /^insertPassedSession enabled exam config for subject s \(ensureExamConfigs configures only MIN_CONFIGS subjects\): no data$/,
    )
    expect(insert).not.toHaveBeenCalled()
  })

  it('throws without inserting when the exam config lookup errors', async () => {
    const { admin, insert } = configAdmin({ data: null, error: { message: 'boom' } })
    await expect(insertPassedSession(admin as never, session)).rejects.toThrow(
      'insertPassedSession exam config lookup: boom',
    )
    expect(insert).not.toHaveBeenCalled()
  })

  it("takes the pass mark from the subject's enabled exam config", async () => {
    const { inserts } = fakeAdmin()
    await insertPassedSession(mockGetAdminClient(), {
      orgId: 'o',
      userId: 'u',
      subjectId: 's',
      score: 83,
      endedAt: new Date('2026-11-19T10:00:00.000Z'),
    })
    expect(inserts.find((i) => i.table === 'quiz_sessions')?.rows[0]).toMatchObject({
      config: { pass_mark: 70, question_ids: [] },
    })
  })

  it('inserts a passed internal-exam session ending at the given time with the score', async () => {
    const { inserts } = fakeAdmin()
    const endedAt = new Date('2026-11-19T10:00:00.000Z')
    const id = await insertPassedSession(mockGetAdminClient(), {
      orgId: 'o',
      userId: 'u',
      subjectId: 's',
      score: 83,
      endedAt,
    })
    expect(typeof id).toBe('string')
    expect(inserts.find((i) => i.table === 'quiz_sessions')?.rows[0]).toMatchObject({
      student_id: 'u',
      mode: 'internal_exam',
      passed: true,
      score_percentage: 83,
      ended_at: endedAt.toISOString(),
      started_at: '2026-11-19T09:30:00.000Z',
    })
  })
})

describe('createStudent', () => {
  it('gives a seeded student a confirmed date of birth', async () => {
    const { inserts } = fakeAdmin()

    await createStudent(mockGetAdminClient(), 'o', 'Ann')

    expect(inserts.find((i) => i.table === 'users')?.rows[0]).toMatchObject({
      date_of_birth: '1990-01-01',
      date_of_birth_confirmed_at: '2026-01-01T00:00:00.000Z',
    })
  })

  it('creates an auth user with no credential, so a seeded student can never sign in', async () => {
    // The teardown hard-deletes these students' sessions; answers are immutable, so a student
    // that could sign in and answer would make that delete a 23503 with no legal fix.
    const { createUserArgs } = fakeAdmin()
    await createStudent(mockGetAdminClient(), 'o', 'Ann')
    expect(createUserArgs).toHaveLength(1)
    expect(createUserArgs[0]).toHaveProperty('email')
    expect(createUserArgs[0]).not.toHaveProperty('password')
    expect(createUserArgs[0]).not.toHaveProperty('phone')
  })

  it('heads a failure with the caller prefix', async () => {
    mockGetAdminClient.mockReturnValue({
      auth: { admin: { createUser: async () => ({ data: {}, error: { message: 'nope' } }) } },
    })
    await expect(createStudent(mockGetAdminClient(), 'o', 'Ann', 'flowSeed')).rejects.toThrow(
      'flowSeed auth user: nope',
    )
  })
})

describe('seedSitting running entries', () => {
  it('seeds a live unfinished session, a consumed code and three answered progress rows', async () => {
    const { inserts } = fakeAdmin()
    const before = Date.now()
    await seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'running' }] }] })
    const session = inserts.find((i) => i.table === 'quiz_sessions')?.rows[0]
    expect(session).toMatchObject({ student_id: expect.any(String), mode: 'internal_exam' })
    expect(session?.ended_at ?? null).toBeNull()
    expect(Date.parse(String(session?.started_at))).toBeGreaterThanOrEqual(before - 60_000)
    const progress = inserts
      .filter((i) => i.table === 'quiz_session_progress')
      .flatMap((i) => i.rows)
    expect(progress).toHaveLength(3)
    expect(progress.map((r) => r.answer)).toEqual(
      Array.from({ length: 3 }, () => ({ selected_option_id: 'a' })),
    )
    const code = inserts.find((i) => i.table === 'internal_exam_codes')?.rows[0]
    expect(code?.consumed_at).toBeTruthy()
    expect(code?.consumed_session_id).toEqual(expect.any(String))
  })

  it('looks questions up by the entry subject only', async () => {
    fakeAdmin()
    await seedSitting({
      people: [{ name: 'Ann', entries: [{ state: 'live' }, { state: 'running' }] }],
    })
    expect(questionEqs).toContain('subject_id=s-2')
    expect(questionEqs.filter((e) => e.startsWith('subject_id='))).toEqual(['subject_id=s-2'])
  })

  it('scopes the question lookup to the org the session is inserted under', async () => {
    const { inserts } = fakeAdmin()
    await seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'running' }] }] })
    const orgId = inserts.find((i) => i.table === 'quiz_sessions')?.rows[0]?.organization_id
    expect(typeof orgId).toBe('string')
    expect(questionEqs).toContain(`organization_id=${String(orgId)}`)
  })

  it('stores only in-scope question ids in session config and progress rows', async () => {
    const { inserts } = fakeAdmin()
    await seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'running' }] }] })
    const session = inserts.find((i) => i.table === 'quiz_sessions')?.rows[0]
    const subjectId = String(session?.subject_id)
    const orgId = String(session?.organization_id)
    const ids = (session?.config as { question_ids: string[] } | undefined)?.question_ids ?? []
    expect(ids).toHaveLength(3)
    const prefix = `q-${orgId}-${subjectId}-`
    expect(ids.every((id) => id.startsWith(prefix))).toBe(true)
    const progress = inserts.find((i) => i.table === 'quiz_session_progress')?.rows ?? []
    expect(progress.map((r) => r.question_id)).toEqual(ids)
  })

  it('fails when the entry subject has fewer than 3 questions', async () => {
    fakeAdmin({ questionCount: 2 })
    await expect(
      seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'running' }] }] }),
    ).rejects.toThrow(/questions: fewer than 3 in subject s-1 of org /)
  })

  it('fails when a question row has no string id', async () => {
    fakeAdmin({ malformedQuestions: true })
    await expect(
      seedSitting({ people: [{ name: 'Ann', entries: [{ state: 'running' }] }] }),
    ).rejects.toThrow(/seedSitting question lookup/)
  })
})
