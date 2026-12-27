import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockVerifySessionUser, mockClient, mockRpc } = vi.hoisted(() => {
  const mockRpc = vi.fn()
  return { mockVerifySessionUser: vi.fn(), mockClient: { rpc: mockRpc }, mockRpc }
})

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => mockClient,
}))

vi.mock('@/lib/auth/verify-session-user', () => ({ verifySessionUser: mockVerifySessionUser }))

const mockRequireAuthUser = vi.hoisted(() => vi.fn())
const mockCapture = vi.hoisted(() => vi.fn())

vi.mock('@sentry/nextjs', () => ({ captureException: mockCapture }))

vi.mock('@/lib/auth/require-auth-user', () => ({
  requireAuthUser: mockRequireAuthUser,
}))

// ---- Subject under test ---------------------------------------------------

import { getFilteredCount } from './lookup'

// ---- Fixtures -------------------------------------------------------------

const USER_ID = '00000000-0000-4000-a000-000000000001'
const SUBJECT_ID = '00000000-0000-4000-a000-000000000010'
const TOPIC_ID = '00000000-0000-4000-a000-000000000020'
const TOPIC_ID_2 = '00000000-0000-4000-a000-000000000021'
const SUBTOPIC_ID = '00000000-0000-4000-a000-000000000030'
const SUBTOPIC_ID_2 = '00000000-0000-4000-a000-000000000031'

// ---- Helpers --------------------------------------------------------------

function setupAuthenticatedUser() {
  mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
}

function setupUnauthenticated() {
  mockVerifySessionUser.mockResolvedValue(null)
}

beforeEach(() => {
  vi.resetAllMocks()
  mockRequireAuthUser.mockResolvedValue({ id: USER_ID })
  // Default to empty count rows so tests that don't override don't crash on undefined.
  mockRpc.mockResolvedValue({ data: [], error: null })
})

// ---- getFilteredCount — auth & validation ---------------------------------

describe('getFilteredCount — auth and validation', () => {
  it('verifies the caller on the client that counts the questions', async () => {
    setupAuthenticatedUser()
    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })
    expect(mockVerifySessionUser).toHaveBeenCalledWith(mockClient)
    expect(mockRpc).toHaveBeenCalledWith('get_filtered_question_counts', expect.anything())
    expect(mockRpc.mock.contexts[0]).toBe(mockClient)
  })

  it('returns auth error when user is not authenticated', async () => {
    setupUnauthenticated()
    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })
    expect(result).toMatchObject({ count: 0, error: 'auth' })
    // RPC must not be called when auth gate fails.
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('returns empty count and logs when subjectId is not a valid UUID', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({ subjectId: 'not-a-uuid', filters: ['all'] })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith('[getFilteredCount] Invalid input')
    consoleSpy.mockRestore()
  })

  it('returns empty count and logs when filters contains an unknown value', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['random'] })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith('[getFilteredCount] Invalid input')
    consoleSpy.mockRestore()
  })

  it('returns empty count and logs when topicIds contains a non-UUID', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      topicIds: ['bad-id'],
      filters: ['all'],
    })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith('[getFilteredCount] Invalid input')
    consoleSpy.mockRestore()
  })
})

// ---- getFilteredCount — aggregation contract -----------------------------

describe('getFilteredCount — aggregation from grouped rpc rows', () => {
  it('sums total count and groups counts by topic and subtopic', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: 2 },
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID_2, n: 3 },
        { topic_id: TOPIC_ID_2, subtopic_id: null, n: 1 },
      ],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(result).toEqual({
      count: 6,
      byTopic: { [TOPIC_ID]: 5, [TOPIC_ID_2]: 1 },
      bySubtopic: { [SUBTOPIC_ID]: 2, [SUBTOPIC_ID_2]: 3 },
    })
  })

  it('coerces string-encoded bigint n to a number when summing', async () => {
    // PostgREST serializes COUNT(*)::bigint as a JSON string; Number(r.n) ensures '1' + '2' = 3, not '12'.
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: '1' },
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: '2' },
      ],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(result.count).toBe(3)
    expect(result.byTopic[TOPIC_ID]).toBe(3)
    expect(result.bySubtopic[SUBTOPIC_ID]).toBe(3)
  })

  it("strips 'all' from p_filters and passes the remaining filters through", async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({
      subjectId: SUBJECT_ID,
      filters: ['all', 'unseen'],
    })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({
        p_subject_id: SUBJECT_ID,
        p_filters: ['unseen'],
      }),
    )
  })

  it("defaults p_calc_mode to 'all' when calcMode is omitted", async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_calc_mode: 'all' }),
    )
  })

  it("passes p_calc_mode through literally (does NOT strip 'all')", async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'], calcMode: 'exclude' })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_calc_mode: 'exclude' }),
    )
  })

  it('returns empty count and logs when calcMode is an unknown value', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      filters: ['all'],
      calcMode: 'sometimes',
    })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith('[getFilteredCount] Invalid input')
    consoleSpy.mockRestore()
  })

  it("defaults p_has_image to 'all' when imageMode is omitted", async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_has_image: 'all' }),
    )
  })

  it("passes p_has_image through literally (does NOT strip 'all')", async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'], imageMode: 'exclude' })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_has_image: 'exclude' }),
    )
  })

  it('returns empty count and logs when imageMode is an unknown value', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      filters: ['all'],
      imageMode: 'sometimes',
    })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith('[getFilteredCount] Invalid input')
    consoleSpy.mockRestore()
  })

  it('sends p_topic_ids and p_subtopic_ids as null when callers omit them', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_topic_ids: null, p_subtopic_ids: null }),
    )
  })

  it('returns a failed result, logs and reports to Sentry when the rpc returns an error', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rpcError = { message: 'rpc boom' }
    mockRpc.mockResolvedValueOnce({ data: null, error: rpcError })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('[getFilteredCount]'),
      'rpc boom',
    )
    expect(mockCapture).toHaveBeenCalledWith(expect.any(Error))
    const captured = mockCapture.mock.calls[0]?.[0]
    expect(captured).toBeInstanceOf(Error)
    expect((captured as Error).message).toContain('get_filtered_question_counts error')
    expect((captured as Error).message).toContain('rpc boom')
    consoleSpy.mockRestore()
  })

  it('returns a failed result when the rpc data is not an array', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockRpc.mockResolvedValueOnce({ data: null, error: null })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    consoleSpy.mockRestore()
  })

  it('returns the summed counts with no error key when the rpc succeeds', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [{ topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: 4 }],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(result).toEqual({
      count: 4,
      byTopic: { [TOPIC_ID]: 4 },
      bySubtopic: { [SUBTOPIC_ID]: 4 },
    })
    expect('error' in result).toBe(false)
  })

  it('excludes malformed rows from aggregation totals', async () => {
    // Defensive per-row filter — if the RPC ever returns malformed rows, NaN
    // must not poison count/byTopic and non-string topic_id keys must not
    // index into the record under a coerced key like "undefined".
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: 2 },
        null,
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: 'not-a-number' },
        { topic_id: 42, subtopic_id: SUBTOPIC_ID, n: 5 },
        { topic_id: TOPIC_ID_2, subtopic_id: 99, n: 3 },
      ],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    // Only the first and fifth rows are well-formed (the fifth's numeric
    // subtopic_id is dropped from bySubtopic by the typeof string guard).
    expect(result).toEqual({
      count: 5,
      byTopic: { [TOPIC_ID]: 2, [TOPIC_ID_2]: 3 },
      bySubtopic: { [SUBTOPIC_ID]: 2 },
    })
  })
})

// ---- getFilteredCount — questionType (#1008) -----------------------------

describe('getFilteredCount — questionType (MC-aware Study/Discovery count)', () => {
  it("passes p_question_type 'multiple_choice' when questionType is 'multiple_choice'", async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({
      subjectId: SUBJECT_ID,
      filters: ['all'],
      questionType: 'multiple_choice',
    })

    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_question_type: 'multiple_choice' }),
    )
  })

  it('omits p_question_type when questionType is omitted (type-agnostic quiz/exam count)', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'] })

    expect(mockRpc).toHaveBeenCalledWith('get_filtered_question_counts', expect.any(Object))
    expect(mockRpc.mock.calls[0]?.[1].p_question_type).toBeUndefined()
  })

  it('returns empty count and logs when questionType is an unsupported value', async () => {
    setupAuthenticatedUser()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      filters: ['all'],
      questionType: 'short_answer',
    })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(consoleSpy).toHaveBeenCalledWith('[getFilteredCount] Invalid input')
    // Invalid client input must be rejected at the Zod boundary before any RPC call.
    expect(mockRpc).not.toHaveBeenCalled()
    consoleSpy.mockRestore()
  })
})

// ---- getFilteredCount — filters: ['unseen'] ------------------------------

describe("getFilteredCount — filters: ['unseen']", () => {
  it('returns the rpc-aggregated count for unseen questions', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [{ topic_id: TOPIC_ID, subtopic_id: null, n: 2 }],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['unseen'] })

    expect(result).toMatchObject({ count: 2 })
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_filters: ['unseen'] }),
    )
  })

  it('returns count 0 when the rpc yields no rows', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['unseen'] })

    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {} })
  })
})

// ---- getFilteredCount — filters: ['incorrect'] ---------------------------

describe("getFilteredCount — filters: ['incorrect']", () => {
  it('returns the rpc-aggregated count for incorrectly-answered questions', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [
        { topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: 1 },
        { topic_id: TOPIC_ID, subtopic_id: null, n: 1 },
      ],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['incorrect'] })

    expect(result).toMatchObject({ count: 2, byTopic: { [TOPIC_ID]: 2 } })
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_filters: ['incorrect'] }),
    )
  })

  it('returns count 0 when no incorrectly-answered questions exist', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['incorrect'] })

    expect(result).toMatchObject({ count: 0 })
  })
})

// ---- getFilteredCount — filters: ['flagged'] -----------------------------

describe("getFilteredCount — filters: ['flagged']", () => {
  it('returns the rpc-aggregated count for flagged questions', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({
      data: [{ topic_id: TOPIC_ID, subtopic_id: SUBTOPIC_ID, n: 1 }],
      error: null,
    })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['flagged'] })

    expect(result).toMatchObject({ count: 1, bySubtopic: { [SUBTOPIC_ID]: 1 } })
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_filters: ['flagged'] }),
    )
  })

  it('returns count 0 when student has no flagged questions', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['flagged'] })

    expect(result).toMatchObject({ count: 0 })
  })
})

// ---- getFilteredCount — empty-array semantics ----------------------------

describe('getFilteredCount — empty-array semantics (empty array = match nothing, aligned to quiz selection)', () => {
  // #668/#678/#679: the count RPC and the random-id RPC share `_filtered_question_pool`,
  // so an empty `p_topic_ids` (or `p_subtopic_ids`) matches nothing in BOTH paths.
  // This restores count == quiz consistency: the count badge can no longer claim
  // there are questions to start, when the same selection would actually start zero.

  it('returns count 0 when topicIds is empty and subtopicIds is undefined (RPC matches nothing)', async () => {
    setupAuthenticatedUser()
    // RPC is now always called; with topic_id = ANY('{}') the DB returns zero rows.
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      topicIds: [],
      subtopicIds: undefined,
      filters: ['all'],
    })

    expect(result).toMatchObject({ count: 0 })
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_topic_ids: [], p_subtopic_ids: null }),
    )
  })

  it('returns count 0 when subtopicIds is empty and topicIds is undefined (RPC matches nothing)', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      topicIds: undefined,
      subtopicIds: [],
      filters: ['all'],
    })

    expect(result).toMatchObject({ count: 0 })
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_topic_ids: null, p_subtopic_ids: [] }),
    )
  })

  it('returns count 0 when both topicIds and subtopicIds are empty arrays (RPC called with empty arrays)', async () => {
    setupAuthenticatedUser()
    mockRpc.mockResolvedValueOnce({ data: [], error: null })

    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      topicIds: [],
      subtopicIds: [],
      filters: ['all'],
    })

    expect(result).toMatchObject({ count: 0 })
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_topic_ids: [], p_subtopic_ids: [] }),
    )
  })
})

// ---- getFilteredCount — list maximums -------------------------------------

describe('getFilteredCount — list maximums', () => {
  function uuids(count: number) {
    return Array.from(
      { length: count },
      (_, i) => `00000000-0000-4000-a000-${String(i).padStart(12, '0')}`,
    )
  }
  const FIVE_FILTERS = ['unseen', 'incorrect', 'flagged', 'unseen', 'incorrect']
  const FOUR_FILTERS = ['unseen', 'incorrect', 'flagged', 'unseen']

  it.each([
    ['501 topic ids', { topicIds: uuids(501) }],
    ['501 subtopic ids', { subtopicIds: uuids(501) }],
    ['five filters', { filters: FIVE_FILTERS }],
  ])('refuses %s without calling the database', async (_label, lists) => {
    setupAuthenticatedUser()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await getFilteredCount({ subjectId: SUBJECT_ID, filters: ['all'], ...lists })
    expect(result).toEqual({ count: 0, byTopic: {}, bySubtopic: {}, error: 'failed' })
    expect(mockRpc).not.toHaveBeenCalled()
  })

  it('accepts 500 topic ids, 500 subtopic ids and four filters', async () => {
    setupAuthenticatedUser()
    const topicIds = uuids(500)
    const subtopicIds = uuids(500)
    const result = await getFilteredCount({
      subjectId: SUBJECT_ID,
      topicIds,
      subtopicIds,
      filters: FOUR_FILTERS,
    })
    expect(result.error).toBeUndefined()
    expect(mockRpc).toHaveBeenCalledWith(
      'get_filtered_question_counts',
      expect.objectContaining({ p_topic_ids: topicIds, p_subtopic_ids: subtopicIds }),
    )
  })
})
