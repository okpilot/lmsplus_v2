import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Mocks ----------------------------------------------------------------

const { mockVerifySessionUser, mockFrom } = vi.hoisted(() => ({
  mockVerifySessionUser: vi.fn(),
  mockFrom: vi.fn(),
}))

const mockClient = vi.hoisted(() => ({ from: mockFrom }))

vi.mock('@repo/db/server', () => ({
  createServerSupabaseClient: async () => mockClient,
}))

vi.mock('@/lib/auth/verify-session-user', () => ({
  verifySessionUser: mockVerifySessionUser,
}))

// ---- Subject under test ---------------------------------------------------

import { MAX_DRAFTS } from './draft-helpers'
import { loadDrafts } from './load-draft'

// ---- Fixtures -------------------------------------------------------------

const USER_ID = '00000000-0000-4000-a000-000000000001'
const DRAFT_ID = 'draft-00000000-0000-4000-a000-000000000001'

function buildDraftRow(overrides: Record<string, unknown> = {}) {
  return {
    id: DRAFT_ID,
    session_config: { sessionId: 'sess-abc', subjectName: 'Meteorology', subjectCode: 'MET' },
    question_ids: ['q1', 'q2'],
    answers: { q1: { selectedOptionId: 'a', responseTimeMs: 4000 } },
    created_at: '2026-03-12T10:00:00Z',
    ...overrides,
  }
}

function buildSelectChain(result: { data: unknown; error: unknown }) {
  // loadDrafts now awaits after `.limit(MAX_DRAFTS)`, so `.order()` chains and
  // `.limit()` is the terminal that resolves the result.
  return {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(result),
  }
}

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('loadDrafts', () => {
  it('returns an empty result when the session has no verified user', async () => {
    mockVerifySessionUser.mockResolvedValue(null)
    const result = await loadDrafts()
    expect(result).toEqual({ drafts: [] })
    expect(mockVerifySessionUser).toHaveBeenCalledWith(mockClient)
  })

  it('returns empty drafts when the DB query returns an error', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(
      buildSelectChain({ data: null, error: { message: 'DB connection error' } }),
    )

    const result = await loadDrafts()

    expect(result).toEqual({ drafts: [] })
  })

  it('returns empty drafts when the DB returns no rows', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(buildSelectChain({ data: [], error: null }))

    const result = await loadDrafts()

    expect(result).toEqual({ drafts: [] })
  })

  it('maps a valid draft row to DraftData with all fields', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(buildSelectChain({ data: [buildDraftRow()], error: null }))

    const result = await loadDrafts()

    expect(result.drafts).toHaveLength(1)
    expect(result.drafts[0]).toEqual({
      id: DRAFT_ID,
      sessionId: 'sess-abc',
      questionIds: ['q1', 'q2'],
      answers: { q1: { selectedOptionId: 'a', responseTimeMs: 4000 } },
      subjectName: 'Meteorology',
      subjectCode: 'MET',
      createdAt: '2026-03-12T10:00:00Z',
    })
  })

  it('asks for only the draft columns that the saved quiz list needs', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    const chain = buildSelectChain({ data: [buildDraftRow()], error: null })
    mockFrom.mockReturnValue(chain)

    await loadDrafts()

    expect(mockFrom).toHaveBeenCalledWith('quiz_drafts')
    const [[list]] = chain.select.mock.calls as [[string | undefined]]
    expect(
      list
        ?.split(',')
        .map((column) => column.trim())
        .sort(),
    ).toEqual(['answers', 'created_at', 'id', 'question_ids', 'session_config'])
  })

  it('bounds the read to the MAX_DRAFTS cap', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    const chain = buildSelectChain({ data: [buildDraftRow()], error: null })
    mockFrom.mockReturnValue(chain)

    await loadDrafts()

    expect(chain.limit).toHaveBeenCalledWith(MAX_DRAFTS)
  })

  it('gives a draft without the stored feedback, which holds the right answers', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    const feedback = {
      q1: { questionType: 'multiple_choice', isCorrect: true, correctOptionId: 'opt-a' },
    }
    mockFrom.mockReturnValue(buildSelectChain({ data: [buildDraftRow({ feedback })], error: null }))

    const result = await loadDrafts()

    expect(result.drafts[0]!.id).toBe(DRAFT_ID)
    expect(result.drafts[0]).not.toHaveProperty('feedback')
  })

  it('maps a valid draft row with no optional subject fields', async () => {
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(
      buildSelectChain({
        data: [buildDraftRow({ session_config: { sessionId: 'sess-xyz' } })],
        error: null,
      }),
    )

    const result = await loadDrafts()

    expect(result.drafts[0]!.subjectName).toBeUndefined()
    expect(result.drafts[0]!.subjectCode).toBeUndefined()
    expect(result.drafts[0]!.sessionId).toBe('sess-xyz')
  })

  it('returns sessionId as empty string when session_config is null', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(
      buildSelectChain({ data: [buildDraftRow({ session_config: null })], error: null }),
    )

    const result = await loadDrafts()

    expect(result.drafts[0]!.sessionId).toBe('')
    expect(consoleSpy).toHaveBeenCalledWith(
      '[rowToDraftData] Malformed session_config on draft',
      DRAFT_ID,
    )
    consoleSpy.mockRestore()
  })

  it('returns sessionId as empty string when session_config is missing sessionId', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(
      buildSelectChain({
        data: [buildDraftRow({ session_config: { subjectName: 'Navigation' } })],
        error: null,
      }),
    )

    const result = await loadDrafts()

    expect(result.drafts[0]!.sessionId).toBe('')
    expect(result.drafts[0]!.subjectName).toBeUndefined()
    expect(consoleSpy).toHaveBeenCalled()
    consoleSpy.mockRestore()
  })

  it('returns sessionId as empty string when session_config is a non-object primitive', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(
      buildSelectChain({
        data: [buildDraftRow({ session_config: 'malformed-string' })],
        error: null,
      }),
    )

    const result = await loadDrafts()

    expect(result.drafts[0]!.sessionId).toBe('')
    expect(consoleSpy).toHaveBeenCalled()
    consoleSpy.mockRestore()
  })

  it('preserves other draft fields even when session_config is malformed', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockVerifySessionUser.mockResolvedValue({ id: USER_ID, email: null })
    mockFrom.mockReturnValue(
      buildSelectChain({
        data: [buildDraftRow({ session_config: null })],
        error: null,
      }),
    )

    const result = await loadDrafts()

    const draft = result.drafts[0]!
    expect(draft.id).toBe(DRAFT_ID)
    expect(draft.questionIds).toEqual(['q1', 'q2'])
    consoleSpy.mockRestore()
  })

  it('returns empty drafts when an unexpected error is thrown', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockVerifySessionUser.mockRejectedValue(new Error('Unexpected failure'))

    const result = await loadDrafts()

    expect(result).toEqual({ drafts: [] })
    expect(consoleSpy).toHaveBeenCalledWith('[loadDrafts] Uncaught error:', expect.any(Error))
    consoleSpy.mockRestore()
  })
})
