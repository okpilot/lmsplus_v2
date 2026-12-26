import { describe, expect, it, vi } from 'vitest'
import { rowToDraftData } from './load-draft-helpers'

type DraftRow = Parameters<typeof rowToDraftData>[0]

function buildRow(overrides: Record<string, unknown> = {}): DraftRow {
  return {
    id: 'draft-1',
    session_config: { sessionId: 'sess-abc', subjectName: 'Meteorology', subjectCode: 'MET' },
    question_ids: ['q1', 'q2'],
    answers: { q1: { selectedOptionId: 'a', responseTimeMs: 4000 } },
    created_at: '2026-06-24T10:00:00Z',
    ...overrides,
  } as unknown as DraftRow
}

describe('rowToDraftData — session_config', () => {
  it('maps a well-formed row to DraftData', () => {
    const draft = rowToDraftData(buildRow())
    expect(draft.sessionId).toBe('sess-abc')
    expect(draft.subjectName).toBe('Meteorology')
  })

  it('falls back to an empty sessionId and logs when session_config is malformed', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const draft = rowToDraftData(buildRow({ session_config: null }))
    expect(draft.sessionId).toBe('')
    expect(draft.questionIds).toEqual(['q1', 'q2'])
    expect(consoleSpy).toHaveBeenCalledWith(
      '[rowToDraftData] Malformed session_config on draft',
      'draft-1',
    )
    consoleSpy.mockRestore()
  })

  it('falls back to an empty sessionId and logs when subjectName is not a string', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const draft = rowToDraftData(
      buildRow({ session_config: { sessionId: 'sess-abc', subjectName: 42 } }),
    )
    expect(draft.sessionId).toBe('')
    expect(draft.subjectName).toBeUndefined()
    expect(consoleSpy).toHaveBeenCalledWith(
      '[rowToDraftData] Malformed session_config on draft',
      'draft-1',
    )
    consoleSpy.mockRestore()
  })
})

describe('rowToDraftData — answers normalization', () => {
  it('preserves a well-formed answers record', () => {
    const answers = { q1: { selectedOptionId: 'a', responseTimeMs: 4000 } }
    const draft = rowToDraftData(buildRow({ answers }))
    expect(draft.answers).toEqual(answers)
  })

  it('returns an empty answers object and logs when the answers column is not an object', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const draft = rowToDraftData(buildRow({ answers: 'not-an-object' }))
    expect(draft.answers).toEqual({})
    expect(consoleSpy).toHaveBeenCalledWith(
      '[toDraftAnswerRecord] Malformed answers value on draft',
      'draft-1',
    )
    consoleSpy.mockRestore()
  })

  it('returns an empty answers object and logs when the answers column is null', () => {
    // typeof null === 'object', so the null check is a distinct branch from the
    // non-object check — realistic: the JSONB column can be null in the DB.
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const draft = rowToDraftData(buildRow({ answers: null }))
    expect(draft.answers).toEqual({})
    expect(consoleSpy).toHaveBeenCalledWith(
      '[toDraftAnswerRecord] Malformed answers value on draft',
      'draft-1',
    )
    consoleSpy.mockRestore()
  })

  it('returns an empty answers object and logs when the answers column is an array', () => {
    // Array.isArray is a distinct branch: typeof [] === 'object', so it passes the
    // non-object check; only the isArray guard catches it.
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const draft = rowToDraftData(buildRow({ answers: ['a'] }))
    expect(draft.answers).toEqual({})
    expect(consoleSpy).toHaveBeenCalledWith(
      '[toDraftAnswerRecord] Malformed answers value on draft',
      'draft-1',
    )
    consoleSpy.mockRestore()
  })

  it('skips a malformed entry and preserves the valid sibling answers', () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const draft = rowToDraftData(
      buildRow({
        answers: {
          q1: { selectedOptionId: 'a', responseTimeMs: 4000 },
          q2: { responseTimeMs: 4000 }, // missing an answer payload — malformed
        },
      }),
    )
    // The valid answer survives; only the corrupt entry is dropped — a single bad
    // row must not wipe the student's saved work on resume.
    expect(draft.answers).toEqual({ q1: { selectedOptionId: 'a', responseTimeMs: 4000 } })
    expect(consoleSpy).toHaveBeenCalledWith(
      '[toDraftAnswerRecord] Skipping malformed answer entry on draft',
      'draft-1',
      'q2',
    )
    consoleSpy.mockRestore()
  })
})
