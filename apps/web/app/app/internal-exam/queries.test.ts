import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

// queries.ts calls `supabase.rpc(fn, args)` on the injected client. We mock `rpc` on
// that client so the mocked result is delivered directly.
const { mockGetSessionUser, mockRpc, mockFrom, mockConfigIn, mockConfigEq, mockConfigIs } =
  vi.hoisted(() => {
    const mockConfigIn = vi.fn()
    const mockConfigEq = vi.fn()
    const mockConfigIs = vi.fn()
    const mockFrom = vi.fn()
    return {
      mockGetSessionUser: vi.fn(),
      mockRpc: vi.fn(),
      mockFrom,
      mockConfigIn,
      mockConfigEq,
      mockConfigIs,
    }
  })

vi.mock('@/lib/auth/get-session-user', () => ({
  getSessionUser: () => mockGetSessionUser(),
}))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => ({
    rpc: mockRpc,
    from: (table: string) => mockFrom(table),
  }),
}))

// ---- Subject under test ---------------------------------------------------

import { listAvailableInternalExams, listMyInternalExamHistory } from './queries'

// ---- Lifecycle ------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
  mockGetSessionUser.mockResolvedValue({ id: 'user-1' })
  mockFrom.mockImplementation((table: string) => ({
    select: (cols: string) => ({
      in: (col: string, ids: unknown[]) => {
        const result = mockConfigIn(table, cols, col, ids)
        const chain = {
          eq: (c: string, v: unknown) => {
            mockConfigEq(c, v)
            return chain
          },
          is: (c: string, v: unknown) => {
            mockConfigIs(c, v)
            return chain
          },
          // biome-ignore lint/suspicious/noThenProperty: awaitable query-builder stub
          then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
            Promise.resolve(result).then(resolve, reject),
        }
        return chain
      },
    }),
  }))
  mockConfigIn.mockResolvedValue({ data: [], error: null })
})

// ---- listAvailableInternalExams ------------------------------------------

describe('listAvailableInternalExams', () => {
  it('returns an empty array when no user is authenticated', async () => {
    mockGetSessionUser.mockResolvedValue(null)
    const result = await listAvailableInternalExams()
    expect(result).toEqual({ success: true, data: [] })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('returns mapped rows omitting the code value', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'code-1',
          subject_id: 'sub-1',
          subject_name: 'Air Law',
          subject_short: 'ALW',
          expires_at: '2026-05-01T12:00:00.000Z',
          issued_at: '2026-04-29T12:00:00.000Z',
          sitting_id: 'sit-1',
          sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
          sitting_mode: 'remote',
          sitting_status: 'open',
        },
      ],
      error: null,
    })

    const result = await listAvailableInternalExams()

    expect(result).toEqual({
      success: true,
      data: [
        {
          id: 'code-1',
          subjectId: 'sub-1',
          subjectName: 'Air Law',
          subjectShort: 'ALW',
          issuedAt: '2026-04-29T12:00:00.000Z',
          sitting: {
            id: 'sit-1',
            scheduledAt: '2026-05-01T09:00:00.000Z',
            mode: 'remote',
            status: 'open',
            permittedMaterials: null,
          },
          briefing: null,
          admitted: false,
        },
      ],
    })
    // Privileged: code value must never be on the returned objects
    for (const entry of result.data) {
      expect(Object.keys(entry)).not.toContain('code')
    }
  })

  it('NEVER returns the code value even if the row contains one (defense-in-depth)', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'code-1',
          // Even if a future RPC change leaks `code` into the returned row,
          // the mapper must not expose it.
          code: 'SECRET-XYZ',
          subject_id: 'sub-1',
          subject_name: 'Air Law',
          subject_short: 'ALW',
          expires_at: '2026-05-01T12:00:00.000Z',
          issued_at: '2026-04-29T12:00:00.000Z',
          sitting_id: 'sit-1',
          sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
          sitting_mode: 'remote',
          sitting_status: 'open',
        },
      ],
      error: null,
    })

    const result = await listAvailableInternalExams()

    expect(result.data).toHaveLength(1)
    // The privileged code value must NOT appear anywhere in the serialized result.
    expect(JSON.stringify(result)).not.toContain('SECRET-XYZ')
    const entry = result.data[0]
    expect(entry).toBeDefined()
    if (!entry) return
    // The returned shape is fixed and intentionally omits `code`.
    expect(Object.keys(entry).sort()).toEqual(
      [
        'id',
        'subjectId',
        'subjectName',
        'subjectShort',
        'issuedAt',
        'sitting',
        'briefing',
        'admitted',
      ].sort(),
    )
  })

  it('loads active codes via the list_my_active_internal_exam_codes RPC', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    await listAvailableInternalExams()
    expect(mockRpc).toHaveBeenCalledWith('list_my_active_internal_exam_codes')
  })

  it('falls back to "Unknown subject" when subject_name is empty', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'code-2',
          subject_id: 'sub-2',
          subject_name: '',
          subject_short: '',
          expires_at: '2026-05-01T12:00:00.000Z',
          issued_at: '2026-04-29T12:00:00.000Z',
          sitting_id: 'sit-1',
          sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
          sitting_mode: 'remote',
          sitting_status: 'open',
        },
      ],
      error: null,
    })

    const result = await listAvailableInternalExams()
    expect(result.data[0]?.subjectName).toBe('Unknown subject')
    expect(result.data[0]?.subjectShort).toBe('')
  })

  it('returns success:false on RPC error and logs', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
      const result = await listAvailableInternalExams()
      expect(result.success).toBe(false)
      expect(result.data).toEqual([])
      expect(consoleSpy).toHaveBeenCalledWith('[listAvailableInternalExams] Query error:', 'boom')
    } finally {
      consoleSpy.mockRestore()
    }
  })

  it('returns success:true with empty data when data is null', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const result = await listAvailableInternalExams()
    expect(result).toEqual({ success: true, data: [] })
  })
})

// ---- listMyInternalExamHistory --------------------------------------------

describe('listMyInternalExamHistory', () => {
  it('returns an empty array when no user is authenticated', async () => {
    mockGetSessionUser.mockResolvedValue(null)
    const result = await listMyInternalExamHistory()
    expect(result).toEqual({ success: true, data: [] })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('passes through sessions in the order and attempt numbers returned by the RPC', async () => {
    // The RPC returns rows already sorted newest-first with attempt_number
    // computed per subject (1 = oldest). The TS layer only renames keys.
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'sess-3',
          subject_id: 'sub-A',
          subject_name: 'Air Law',
          subject_short: 'ALW',
          started_at: '2026-04-29T15:00:00.000Z',
          ended_at: '2026-04-29T16:00:00.000Z',
          score_percentage: 80,
          passed: true,
          total_questions: 10,
          answered_count: 2,
          attempt_number: 2,
        },
        {
          id: 'sess-2',
          subject_id: 'sub-B',
          subject_name: 'Met',
          subject_short: 'MET',
          started_at: '2026-04-28T15:00:00.000Z',
          ended_at: '2026-04-28T16:00:00.000Z',
          score_percentage: 60,
          passed: false,
          total_questions: 10,
          answered_count: 1,
          attempt_number: 1,
        },
        {
          id: 'sess-1',
          subject_id: 'sub-A',
          subject_name: 'Air Law',
          subject_short: 'ALW',
          started_at: '2026-04-27T15:00:00.000Z',
          ended_at: '2026-04-27T16:00:00.000Z',
          score_percentage: 50,
          passed: false,
          total_questions: 10,
          answered_count: 3,
          attempt_number: 1,
        },
      ],
      error: null,
    })

    const result = await listMyInternalExamHistory()

    expect(result.data.map((r) => r.id)).toEqual(['sess-3', 'sess-2', 'sess-1'])
    const byId = new Map(result.data.map((r) => [r.id, r]))
    expect(byId.get('sess-1')?.attemptNumber).toBe(1)
    expect(byId.get('sess-3')?.attemptNumber).toBe(2)
    expect(byId.get('sess-2')?.attemptNumber).toBe(1)
    expect(byId.get('sess-1')?.answeredCount).toBe(3)
    expect(byId.get('sess-2')?.answeredCount).toBe(1)
    expect(byId.get('sess-3')?.answeredCount).toBe(2)
    expect(byId.get('sess-3')?.passed).toBe(true)
    expect(byId.get('sess-3')?.scorePercentage).toBe(80)
    expect(byId.get('sess-3')?.subjectName).toBe('Air Law')
    expect(byId.get('sess-3')?.subjectShort).toBe('ALW')
  })

  it('preserves answeredCount=0 when the RPC returns zero answers for a session', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'sess-x',
          subject_id: 'sub-x',
          subject_name: 'X',
          subject_short: 'X',
          started_at: '2026-04-29T15:00:00.000Z',
          ended_at: null,
          score_percentage: null,
          passed: null,
          total_questions: 10,
          answered_count: 0,
          attempt_number: 1,
        },
      ],
      error: null,
    })

    const result = await listMyInternalExamHistory()
    expect(result.data).toHaveLength(1)
    expect(result.data[0]?.answeredCount).toBe(0)
    expect(result.data[0]?.passed).toBe(null)
  })

  it('returns an empty array when no internal exam sessions exist', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    const result = await listMyInternalExamHistory()
    expect(result).toEqual({ success: true, data: [] })
  })

  it('returns success:false on RPC error and logs', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
      const result = await listMyInternalExamHistory()
      expect(result.success).toBe(false)
      expect(result.data).toEqual([])
      expect(consoleSpy).toHaveBeenCalledWith('[listMyInternalExamHistory] Query error:', 'boom')
    } finally {
      consoleSpy.mockRestore()
    }
  })

  it('loads history via the list_my_internal_exam_history RPC', async () => {
    mockRpc.mockResolvedValue({ data: [], error: null })
    await listMyInternalExamHistory()
    expect(mockRpc).toHaveBeenCalledWith('list_my_internal_exam_history')
  })

  it('falls back to "Unknown subject" when subject_name is empty', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'sess-y',
          subject_id: 'sub-y',
          subject_name: '',
          subject_short: '',
          started_at: '2026-04-29T15:00:00.000Z',
          ended_at: '2026-04-29T16:00:00.000Z',
          score_percentage: 75,
          passed: true,
          total_questions: 10,
          answered_count: 5,
          attempt_number: 1,
        },
      ],
      error: null,
    })

    const result = await listMyInternalExamHistory()
    expect(result.data[0]?.subjectName).toBe('Unknown subject')
    expect(result.data[0]?.subjectShort).toBe('')
  })

  it('returns success:true with empty data when data is null and there is no error', async () => {
    mockRpc.mockResolvedValue({ data: null, error: null })
    const result = await listMyInternalExamHistory()
    expect(result).toEqual({ success: true, data: [] })
  })

  it('converts a numeric-string score_percentage from the wire into a JavaScript number', async () => {
    // PostgREST serialises NUMERIC as a JSON string; asNullableNumber must accept
    // a numeric string and return the parsed float.
    mockRpc.mockResolvedValue({
      data: [
        {
          id: 'sess-coerce',
          subject_id: 'sub-A',
          subject_name: 'Air Law',
          subject_short: 'ALW',
          started_at: '2026-04-29T15:00:00.000Z',
          ended_at: '2026-04-29T16:00:00.000Z',
          score_percentage: '73.33',
          passed: true,
          total_questions: 10,
          answered_count: 8,
          attempt_number: 1,
        },
      ],
      error: null,
    })

    const result = await listMyInternalExamHistory()

    expect(result.data[0]?.scorePercentage).toBe(73.33)
    expect(typeof result.data[0]?.scorePercentage).toBe('number')
  })

  it('maps a NULL attempt_number to a null attemptNumber and passes numbers through', async () => {
    const row = (id: string, attempt: number | null) => ({
      id,
      subject_id: 'sub-z',
      subject_name: 'Air Law',
      subject_short: 'ALW',
      started_at: '2026-04-29T15:00:00.000Z',
      ended_at: '2026-04-29T16:00:00.000Z',
      score_percentage: null,
      passed: null,
      total_questions: 10,
      answered_count: 0,
      attempt_number: attempt,
    })
    mockRpc.mockResolvedValue({
      data: [row('sess-null', null), row('sess-two', 2)],
      error: null,
    })

    const result = await listMyInternalExamHistory()
    const byId = new Map(result.data.map((r) => [r.id, r]))
    expect(byId.get('sess-null')?.attemptNumber).toBeNull()
    expect(byId.get('sess-two')?.attemptNumber).toBe(2)
  })
})

describe('listAvailableInternalExams sitting mapping', () => {
  const base = {
    id: 'code-1',
    subject_id: 'sub-1',
    subject_name: 'Air Law',
    subject_short: 'ALW',
    expires_at: '2026-05-01T12:00:00.000Z',
    issued_at: '2026-04-29T12:00:00.000Z',
  }

  it('maps the sitting fields into sitting for a sitting code', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          ...base,
          sitting_id: 'sit-1',
          sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
          sitting_mode: 'remote',
          sitting_status: 'scheduled',
        },
      ],
      error: null,
    })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.sitting).toEqual({
      id: 'sit-1',
      scheduledAt: '2026-05-01T09:00:00.000Z',
      mode: 'remote',
      status: 'scheduled',
      permittedMaterials: null,
    })
  })

  it('maps an unknown sitting status to null rather than to cancelled', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          ...base,
          sitting_id: 'sit-1',
          sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
          sitting_mode: 'remote',
          sitting_status: 'paused',
        },
      ],
      error: null,
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.sitting?.status).toBeNull()
  })

  it('maps an unknown sitting mode to null rather than guessing', async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          ...base,
          sitting_id: 'sit-1',
          sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
          sitting_mode: 'hybrid',
          sitting_status: 'open',
        },
      ],
      error: null,
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.sitting?.mode).toBeNull()
    expect(result.data[0]?.sitting?.status).toBe('open')
  })

  it('omits a row with a null sitting_id and returns the sitting rows of the same response', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      mockRpc.mockResolvedValue({
        data: [
          {
            ...base,
            id: 'code-legacy',
            sitting_id: null,
            sitting_scheduled_at: null,
            sitting_mode: null,
            sitting_status: null,
          },
          {
            ...base,
            id: 'code-sit',
            sitting_id: 'sit-1',
            sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
            sitting_mode: 'remote',
            sitting_status: 'open',
          },
        ],
        error: null,
      })
      const result = await listAvailableInternalExams()
      expect(result.success).toBe(true)
      expect(result.data.map((r) => r.id)).toEqual(['code-sit'])
      expect(spy).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(spy.mock.calls)).not.toMatch(/code-legacy|code-sit|sub-1/)
    } finally {
      spy.mockRestore()
    }
  })

  it.each([
    [true, true],
    [false, false],
    [null, false],
    [undefined, false],
    ['true', false],
    [1, false],
  ])('maps admitted %j to %j', async (admitted, expected) => {
    mockRpc.mockResolvedValue({
      data: [{ ...base, admitted, sitting_id: 'sit-1', sitting_mode: 'remote' }],
      error: null,
    })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.admitted).toBe(expected)
  })
})

describe('listAvailableInternalExams briefing and permitted materials', () => {
  const base = {
    id: 'code-1',
    subject_id: 'sub-1',
    subject_name: 'Air Law',
    subject_short: 'ALW',
    expires_at: '2026-05-01T12:00:00.000Z',
    issued_at: '2026-04-29T12:00:00.000Z',
    sitting_id: 'sit-1',
    sitting_scheduled_at: '2026-05-01T09:00:00.000Z',
    sitting_mode: 'remote',
    sitting_status: 'open',
  }
  const CONFIG = {
    subject_id: 'sub-1',
    total_questions: 20,
    time_limit_seconds: 3600,
    pass_mark: 75,
  }

  it('maps permitted_materials into sitting.permittedMaterials', async () => {
    mockRpc.mockResolvedValue({
      data: [{ ...base, permitted_materials: 'Calculator' }],
      error: null,
    })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.sitting?.permittedMaterials).toBe('Calculator')
  })

  it('maps a missing permitted_materials to null', async () => {
    mockRpc.mockResolvedValue({ data: [base], error: null })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.sitting?.permittedMaterials).toBeNull()
  })

  it('builds briefing from the exam_configs row of the subject', async () => {
    mockRpc.mockResolvedValue({ data: [base], error: null })
    mockConfigIn.mockResolvedValue({ data: [CONFIG], error: null })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.briefing).toEqual({
      totalQuestions: 20,
      timeLimitSeconds: 3600,
      passMark: 75,
    })
    expect(mockFrom).toHaveBeenCalledWith('exam_configs')
  })

  it('filters the exam_configs read by the subject ids of the sitting rows only', async () => {
    mockRpc.mockResolvedValue({
      data: [
        base,
        { ...base, id: 'code-2', subject_id: 'sub-2' },
        { ...base, id: 'code-3', subject_id: 'sub-legacy', sitting_id: null, sitting_mode: null },
      ],
      error: null,
    })
    await listAvailableInternalExams()
    expect(mockConfigIn).toHaveBeenCalledTimes(1)
    const [table, cols, col, ids] = mockConfigIn.mock.calls[0] as [string, string, string, string[]]
    expect(table).toBe('exam_configs')
    expect(cols).toMatch(/total_questions/)
    expect(cols).toMatch(/time_limit_seconds/)
    expect(cols).toMatch(/pass_mark/)
    expect(col).toBe('subject_id')
    expect([...ids].sort()).toEqual(['sub-1', 'sub-2'])
  })

  it('reads only enabled, non-deleted exam_configs rows', async () => {
    mockRpc.mockResolvedValue({ data: [base], error: null })
    await listAvailableInternalExams()
    expect(mockConfigEq).toHaveBeenCalledWith('enabled', true)
    expect(mockConfigIs).toHaveBeenCalledWith('deleted_at', null)
  })

  it('gives briefing null when no enabled or enrolled config row is returned', async () => {
    mockRpc.mockResolvedValue({ data: [base], error: null })
    mockConfigIn.mockResolvedValue({ data: [], error: null })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.briefing).toBeNull()
  })

  it.each([
    ['total_questions', null],
    ['time_limit_seconds', null],
    ['pass_mark', null],
    ['pass_mark', 'abc'],
    ['total_questions', Number.POSITIVE_INFINITY],
  ])('gives briefing null when %s is %j', async (field, value) => {
    mockRpc.mockResolvedValue({ data: [base], error: null })
    mockConfigIn.mockResolvedValue({ data: [{ ...CONFIG, [field]: value }], error: null })
    const result = await listAvailableInternalExams()
    expect(result.data[0]?.briefing).toBeNull()
  })

  it('logs and gives every briefing null when the exam_configs query errors, list still succeeds', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValue({ data: [base, { ...base, id: 'code-2' }], error: null })
    mockConfigIn.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const result = await listAvailableInternalExams()
    expect(result.success).toBe(true)
    expect(result.data).toHaveLength(2)
    expect(result.data.every((r) => r.briefing === null)).toBe(true)
    expect(spy).toHaveBeenCalled()
  })
})
