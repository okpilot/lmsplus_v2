import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const mockRevalidatePath = vi.hoisted(() => vi.fn())
const mockRequireAdmin = vi.hoisted(() => vi.fn())
const mockGetPools = vi.hoisted(() => vi.fn())
const mockShortfalls = vi.hoisted(() => vi.fn())

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/lib/auth/require-admin', () => ({ requireAdmin: mockRequireAdmin }))
vi.mock('@/lib/queries/vfr-rt-pools', () => ({
  getVfrRtPools: mockGetPools,
  vfrRtShortfalls: mockShortfalls,
}))

import { saveVfrRtExamConfig } from './save-vfr-rt-exam-config'

// ---- Fixtures --------------------------------------------------------------

const SUBJECT_ID = '00000000-0000-4000-a000-000000000001'
const ORG_ID = 'org-1'
const IN_USE_TEXT =
  'This exam is used by a scheduled or open sitting. Close or cancel that sitting, or remove this subject from its candidates, before disabling the exam.'
const S20 = 'There is no VFR RT exam to turn off. Turn on exam mode to save.'
const S16 = 'Failed to check VFR RT question pools'
const S17 = 'The VFR RT part settings saved for this school are not valid.'

type Res = { data: unknown; error: { message: string } | null }
type Call = [string, ...unknown[]]

type World = {
  subject?: Res
  config?: Res
  update?: Res
  rpc?: Res
}

function setup(world: World) {
  const tables: string[] = []
  const updates: unknown[] = []
  const calls: Call[] = []
  const rpc = vi.fn().mockResolvedValue(world.rpc ?? { data: 'cfg-new', error: null })
  const from = vi.fn((table: string) => {
    tables.push(table)
    let updating = false
    const proxy: unknown = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === 'maybeSingle') {
            return () =>
              Promise.resolve(
                table === 'easa_subjects'
                  ? (world.subject ?? { data: { code: 'RT' }, error: null })
                  : (world.config ?? { data: null, error: null }),
              )
          }
          if (prop === 'then') {
            return (resolve: (v: unknown) => void) =>
              resolve(
                updating
                  ? (world.update ?? { data: [{ id: 'c1' }], error: null })
                  : { data: [], error: null },
              )
          }
          return (...args: unknown[]) => {
            if (prop === 'update') {
              updating = true
              updates.push(args[0])
            }
            calls.push([String(prop), ...args])
            return proxy
          }
        },
      },
    )
    return proxy
  })
  const supabase = { from, rpc }
  mockRequireAdmin.mockResolvedValue({ supabase, organizationId: ORG_ID })
  return { supabase, tables, updates, calls, rpc }
}

function pools(subtopics: number) {
  return {
    total: 17 + 2 * subtopics,
    p1: { topicCode: 'P1_ACRONYMS', found: true, need: 8, have: 8 },
    p2: { topicCode: 'P2_DIALOG', found: true, need: 9, have: 9 },
    p3: {
      topicCode: 'P3_MC',
      found: true,
      subtopics: Array.from({ length: subtopics }, (_, i) => ({
        code: `S${i}`,
        name: `Sub ${i}`,
        need: 2,
        have: 2,
      })),
    },
  }
}

const row = (parts_config: unknown = {}) => ({ data: { id: 'c1', parts_config }, error: null })
const ENABLE = { subjectId: SUBJECT_ID, enabled: true }
const DISABLE = { subjectId: SUBJECT_ID, enabled: false }

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mockShortfalls.mockReturnValue([])
})

// ---- Tests -----------------------------------------------------------------

describe('saveVfrRtExamConfig input validation', () => {
  it.each([
    ['a malformed subject id', { subjectId: 'nope', enabled: true }],
    ['an unknown extra key', { ...ENABLE, totalQuestions: 25 }],
    ['a non-boolean enabled', { subjectId: SUBJECT_ID, enabled: 'yes' }],
  ])('rejects %s before touching the database', async (_label, input) => {
    expect(await saveVfrRtExamConfig(input)).toEqual({ success: false, error: 'Invalid input' })
    expect(mockRequireAdmin).not.toHaveBeenCalled()
  })

  it('refuses a subject that is not VFR RT without reading its config', async () => {
    const w = setup({ subject: { data: { code: '010' }, error: null } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: false, error: 'Invalid input' })
    expect(w.tables).toEqual(['easa_subjects'])
  })

  it('refuses an unknown subject as invalid input', async () => {
    setup({ subject: { data: null, error: null } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: false, error: 'Invalid input' })
  })

  it('fails with the save text when the subject read fails', async () => {
    setup({ subject: { data: null, error: { message: 'boom' } } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({
      success: false,
      error: 'Failed to save exam configuration',
    })
  })

  it('fails with the save text when the config read fails', async () => {
    setup({ config: { data: null, error: { message: 'boom' } } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({
      success: false,
      error: 'Failed to save exam configuration',
    })
  })
})

describe('saveVfrRtExamConfig with an existing row', () => {
  it('turns it off by changing only enabled and updated_at, reading no pools', async () => {
    const w = setup({ config: row() })
    expect(await saveVfrRtExamConfig(DISABLE)).toEqual({ success: true })
    expect(w.updates).toHaveLength(1)
    const payload = w.updates[0] as Record<string, unknown>
    expect(Object.keys(payload).sort()).toEqual(['enabled', 'updated_at'])
    expect(payload.enabled).toBe(false)
    expect(w.tables).toEqual(['easa_subjects', 'exam_configs', 'exam_configs'])
    expect(w.calls).toContainEqual(['eq', 'organization_id', ORG_ID])
    expect(mockGetPools).not.toHaveBeenCalled()
    expect(w.rpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/exam-config')
  })

  it('turns it on, checking pools against the row parts_config and changing only enabled', async () => {
    mockGetPools.mockResolvedValue(pools(4))
    const w = setup({ config: row({ part1: { count: 20 } }) })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: true })
    expect(mockGetPools).toHaveBeenCalledTimes(1)
    expect(mockGetPools).toHaveBeenCalledWith(w.supabase, {
      organizationId: ORG_ID,
      subjectId: SUBJECT_ID,
      parts: {
        p1: { topicCode: 'P1_ACRONYMS', need: 20 },
        p2: { topicCode: 'P2_DIALOG', need: 9 },
        p3TopicCode: 'P3_MC',
      },
    })
    const payload = w.updates[0] as Record<string, unknown>
    expect(Object.keys(payload).sort()).toEqual(['enabled', 'updated_at'])
    expect(payload.enabled).toBe(true)
    expect(w.rpc).not.toHaveBeenCalled()
    expect(w.tables).not.toContain('exam_config_distributions')
    expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/exam-config')
  })

  it.each([
    [['Short: Part 1 (P1_ACRONYMS): 5 questions, 8 needed.']],
    [
      [
        'Short: Part 2 (P2_DIALOG): 2 questions, 9 needed.',
        'Part 3 (P3_MC) has no sub-topics. Add at least one.',
      ],
    ],
  ])('refuses to turn it on when pools are short: %j', async (lines) => {
    mockGetPools.mockResolvedValue(pools(4))
    mockShortfalls.mockReturnValue(lines.map((text) => ({ kind: 'short', text })))
    const w = setup({ config: row() })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({
      success: false,
      error: `Cannot turn on exam mode. ${lines.join(' ')}`,
    })
    expect(w.updates).toEqual([])
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('refuses to turn it on when parts_config is invalid', async () => {
    const w = setup({ config: row({ part1: { count: 0 } }) })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: false, error: S17 })
    expect(mockGetPools).not.toHaveBeenCalled()
    expect(w.updates).toEqual([])
  })

  it('fails with the pool-read text when pools cannot be read', async () => {
    mockGetPools.mockResolvedValue(null)
    const w = setup({ config: row() })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: false, error: S16 })
    expect(w.updates).toEqual([])
  })

  it('returns the in-use text when disabling is blocked by a sitting', async () => {
    setup({ config: row(), update: { data: null, error: { message: 'exam_config_in_use' } } })
    expect(await saveVfrRtExamConfig(DISABLE)).toEqual({ success: false, error: IN_USE_TEXT })
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})

describe('saveVfrRtExamConfig with no row', () => {
  it.each([
    [4, 25],
    [3, 23],
  ])(
    'creates the row with the live total when %i sub-topics give %i questions',
    async (n, total) => {
      mockGetPools.mockResolvedValue(pools(n))
      const w = setup({ config: { data: null, error: null } })
      expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: true })
      expect(mockGetPools).toHaveBeenCalledWith(w.supabase, {
        organizationId: ORG_ID,
        subjectId: SUBJECT_ID,
        parts: {
          p1: { topicCode: 'P1_ACRONYMS', need: 8 },
          p2: { topicCode: 'P2_DIALOG', need: 9 },
          p3TopicCode: 'P3_MC',
        },
      })
      expect(w.rpc).toHaveBeenCalledTimes(1)
      expect(w.rpc).toHaveBeenCalledWith('upsert_exam_config', {
        p_subject_id: SUBJECT_ID,
        p_enabled: true,
        p_total_questions: total,
        p_time_limit_seconds: 1800,
        p_pass_mark: 75,
        p_distributions: [],
      })
      expect(w.updates).toEqual([])
      expect(mockRevalidatePath).toHaveBeenCalledWith('/app/admin/exam-config')
    },
  )

  it('refuses to create the row when pools are short', async () => {
    mockGetPools.mockResolvedValue(pools(4))
    mockShortfalls.mockReturnValue([
      { kind: 'short', text: 'Short: Part 1 (P1_ACRONYMS): 3 questions, 8 needed.' },
    ])
    const w = setup({ config: { data: null, error: null } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({
      success: false,
      error: 'Cannot turn on exam mode. Short: Part 1 (P1_ACRONYMS): 3 questions, 8 needed.',
    })
    expect(w.rpc).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('fails with the pool-read text when pools cannot be read', async () => {
    mockGetPools.mockResolvedValue(null)
    const w = setup({ config: { data: null, error: null } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({ success: false, error: S16 })
    expect(w.rpc).not.toHaveBeenCalled()
  })

  it('refuses to turn off a row that does not exist and writes nothing', async () => {
    const w = setup({ config: { data: null, error: null } })
    expect(await saveVfrRtExamConfig(DISABLE)).toEqual({ success: false, error: S20 })
    expect(w.rpc).not.toHaveBeenCalled()
    expect(w.updates).toEqual([])
    expect(mockGetPools).not.toHaveBeenCalled()
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })

  it('fails with the save text when the create call fails', async () => {
    mockGetPools.mockResolvedValue(pools(4))
    setup({ config: { data: null, error: null }, rpc: { data: null, error: { message: 'boom' } } })
    expect(await saveVfrRtExamConfig(ENABLE)).toEqual({
      success: false,
      error: 'Failed to save exam configuration',
    })
    expect(mockRevalidatePath).not.toHaveBeenCalled()
  })
})

describe('saveVfrRtExamConfig auth guard', () => {
  it('propagates the error when requireAdmin throws', async () => {
    mockRequireAdmin.mockRejectedValue(new Error('Forbidden'))
    await expect(saveVfrRtExamConfig(ENABLE)).rejects.toThrow('Forbidden')
  })
})
