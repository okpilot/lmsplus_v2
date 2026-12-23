import type { Database } from '@repo/db/types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// ---- Subject under test ---------------------------------------------------

import { collectUserData } from './collect-user-data'

// ---- Helpers ---------------------------------------------------------------

const USER_ID = 'aaaaaaaa-0000-4000-a000-000000000001'

const MOCK_USER = {
  id: USER_ID,
  email: 'student@example.com',
  full_name: 'Jane Smith',
  role: 'student',
  created_at: '2026-01-01T00:00:00Z',
  last_active_at: '2026-03-01T00:00:00Z',
}

const MOCK_SESSION = {
  id: 'sess-1',
  mode: 'study',
  subject_id: 'subj-1',
  topic_id: null,
  total_questions: 10,
  correct_count: 8,
  score_percentage: 80,
  started_at: '2026-03-01T10:00:00Z',
  ended_at: '2026-03-01T10:30:00Z',
}

const MOCK_ANSWER = {
  session_id: 'sess-1',
  question_id: 'q-1',
  selected_option_id: 'opt-1',
  is_correct: true,
  response_time_ms: 4000,
  answered_at: '2026-03-01T10:05:00Z',
}

/**
 * Count/range-aware chain proxy.
 * - `.select('*', { head: true })` → resolves `{ count, error }` (count call)
 * - `.range(from, to)` → resolves `{ data: rows.slice(from, to+1), error }` (page call)
 * - `.single()` → resolves `{ data: rows, error }` (used for the user row)
 * - awaited directly → resolves `{ data: rows, error }` (legacy / non-paginated path)
 */
function makeChain(rows: unknown, error: unknown) {
  const state = { head: false, from: 0, to: Number.MAX_SAFE_INTEGER }
  const resolveValue = () => {
    if (error) return state.head ? { count: null, error } : { data: null, error }
    if (state.head) return { count: Array.isArray(rows) ? rows.length : 0, error: null }
    if (Array.isArray(rows)) return { data: rows.slice(state.from, state.to + 1), error: null }
    return { data: rows, error: null } // non-array (e.g. user object) or null
  }
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, prop) {
      if (prop === 'then') return (resolve: (v: unknown) => void) => resolve(resolveValue())
      if (prop === 'single') return vi.fn().mockResolvedValue({ data: rows, error })
      if (prop === 'select') {
        return (_col: unknown, opts?: { head?: boolean; count?: string }) => {
          if (opts?.head) state.head = true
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

/**
 * Chain where the count (head) call succeeds with a non-zero total but the page (range)
 * call errors — the fetchAllRows "page error after count success" path. fetchAllRows then
 * discards partial pages and returns { data: [], error }, so the caller sees an errored read.
 * NB: `state` is per-`from()`-call; each logical fetchAllRows chain must originate from a fresh
 * `from()` so the head/page flag doesn't carry over (one count + one page call per invocation).
 */
function makePageErrorChain(count: number, pageError: { message: string }) {
  const state = { head: false }
  const handler: ProxyHandler<Record<string, unknown>> = {
    get(target, prop) {
      if (prop === 'then') {
        return (resolve: (v: unknown) => void) =>
          resolve(state.head ? { count, error: null } : { data: null, error: pageError })
      }
      if (prop === 'select') {
        return (_col: unknown, opts?: { head?: boolean; count?: string }) => {
          state.head = Boolean(opts?.head) // reset per select: count select is head, page select is not
          return new Proxy(target, handler)
        }
      }
      return () => new Proxy(target, handler)
    },
  }
  return new Proxy({} as Record<string, unknown>, handler)
}

/**
 * Build a fake Supabase client that returns pre-configured data for each table.
 * Each call to `.from(tableName)` returns a chain that resolves to the supplied value.
 */
function buildSupabaseClient(
  overrides: {
    userError?: { message: string } | null
    userData?: object | null
    sessionsData?: object[]
    responsesData?: object[]
    fsrsData?: object[]
    flagsData?: object[]
    commentsData?: object[]
    consentsData?: object[]
    auditData?: object[]
    answersData?: object[]
  } = {},
): SupabaseClient<Database> {
  const {
    userError = null,
    userData = MOCK_USER,
    sessionsData = [MOCK_SESSION],
    responsesData = [],
    fsrsData = [],
    flagsData = [],
    commentsData = [],
    consentsData = [],
    auditData = [],
    answersData = [MOCK_ANSWER],
  } = overrides

  const tableData: Record<string, { data: unknown; error: unknown }> = {
    users: { data: userData, error: userError },
    quiz_sessions: { data: sessionsData, error: null },
    student_responses: { data: responsesData, error: null },
    fsrs_cards: { data: fsrsData, error: null },
    active_flagged_questions: { data: flagsData, error: null },
    question_comments: { data: commentsData, error: null },
    user_consents: { data: consentsData, error: null },
    audit_events: { data: auditData, error: null },
    quiz_session_answers: { data: answersData, error: null },
  }

  return {
    from: (table: string) =>
      makeChain(
        (tableData[table] ?? { data: [], error: null }).data,
        (tableData[table] ?? { data: [], error: null }).error,
      ),
  } as unknown as SupabaseClient<Database>
}

/**
 * Variant that injects errors for specific tables while keeping user data valid.
 */
function buildSupabaseClientWithErrors(
  errors: {
    sessionsError?: { message: string }
    responsesError?: { message: string }
    fsrsError?: { message: string }
    flagsError?: { message: string }
    commentsError?: { message: string }
    consentsError?: { message: string }
    auditError?: { message: string }
    answersError?: { message: string }
  } = {},
): SupabaseClient<Database> {
  const tableData: Record<string, { data: unknown; error: unknown }> = {
    users: { data: MOCK_USER, error: null },
    quiz_sessions: {
      data: errors.sessionsError ? null : [MOCK_SESSION],
      error: errors.sessionsError ?? null,
    },
    student_responses: {
      data: errors.responsesError ? null : [],
      error: errors.responsesError ?? null,
    },
    fsrs_cards: { data: errors.fsrsError ? null : [], error: errors.fsrsError ?? null },
    active_flagged_questions: {
      data: errors.flagsError ? null : [],
      error: errors.flagsError ?? null,
    },
    question_comments: {
      data: errors.commentsError ? null : [],
      error: errors.commentsError ?? null,
    },
    user_consents: { data: errors.consentsError ? null : [], error: errors.consentsError ?? null },
    audit_events: { data: errors.auditError ? null : [], error: errors.auditError ?? null },
    quiz_session_answers: {
      data: errors.answersError ? null : [],
      error: errors.answersError ?? null,
    },
  }

  return {
    from: (table: string) =>
      makeChain(
        (tableData[table] ?? { data: [], error: null }).data,
        (tableData[table] ?? { data: [], error: null }).error,
      ),
  } as unknown as SupabaseClient<Database>
}

/**
 * Variant that returns null data for all non-user tables to exercise ?? [] fallbacks.
 */
function buildSupabaseClientWithNulls(): SupabaseClient<Database> {
  const tableData: Record<string, { data: unknown; error: unknown }> = {
    users: { data: MOCK_USER, error: null },
    quiz_sessions: { data: null, error: null },
    student_responses: { data: null, error: null },
    fsrs_cards: { data: null, error: null },
    active_flagged_questions: { data: null, error: null },
    question_comments: { data: null, error: null },
    user_consents: { data: null, error: null },
    audit_events: { data: null, error: null },
    quiz_session_answers: { data: null, error: null },
  }

  return {
    from: (table: string) =>
      makeChain(
        (tableData[table] ?? { data: [], error: null }).data,
        (tableData[table] ?? { data: [], error: null }).error,
      ),
  } as unknown as SupabaseClient<Database>
}

// ---- Tests ----------------------------------------------------------------

beforeEach(() => {
  vi.resetAllMocks()
})

describe('collectUserData', () => {
  describe('happy path', () => {
    it('returns a payload with user profile data', async () => {
      const supabase = buildSupabaseClient()
      const result = await collectUserData(supabase, USER_ID)

      expect(result.user.id).toBe(USER_ID)
      expect(result.user.email).toBe('student@example.com')
      expect(result.user.full_name).toBe('Jane Smith')
    })

    it('includes an exported_at ISO timestamp in the payload', async () => {
      const supabase = buildSupabaseClient()
      const result = await collectUserData(supabase, USER_ID)

      expect(result.exported_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
    })

    it('includes quiz sessions when they exist', async () => {
      const supabase = buildSupabaseClient()
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_sessions).toHaveLength(1)
      // Test data guarantees at least one session
      expect(result.quiz_sessions[0]!.id).toBe('sess-1')
    })

    it('includes quiz answers when sessions exist', async () => {
      const supabase = buildSupabaseClient()
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_answers).toHaveLength(1)
      // Test data guarantees at least one answer
      expect(result.quiz_answers[0]!.session_id).toBe('sess-1')
    })

    it('returns empty arrays for all collections when user has no activity', async () => {
      const supabase = buildSupabaseClient({ sessionsData: [] })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_sessions).toHaveLength(0)
      expect(result.quiz_answers).toHaveLength(0)
      expect(result.student_responses).toHaveLength(0)
      expect(result.fsrs_cards).toHaveLength(0)
      expect(result.flagged_questions).toHaveLength(0)
      expect(result.question_comments).toHaveLength(0)
      expect(result.user_consents).toHaveLength(0)
      expect(result.audit_events).toHaveLength(0)
    })
  })

  describe('session answers phase 2', () => {
    it('skips the quiz_session_answers query when there are no sessions', async () => {
      const supabase = buildSupabaseClient({ sessionsData: [] })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_answers).toHaveLength(0)
    })

    it('fetches quiz_session_answers only for sessions that belong to the user', async () => {
      const supabase = buildSupabaseClient({
        sessionsData: [MOCK_SESSION],
        answersData: [MOCK_ANSWER],
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_answers).toHaveLength(1)
    })
  })

  describe('VFR RT answer fields — response_text / blank_index / nullable selected_option_id', () => {
    // mig 095 made selected_option_id nullable on both answer tables and added
    // response_text + blank_index. collectUserData must pass these fields through
    // unchanged (no transformation, no accidental drop).

    it('preserves response_text and blank_index fields in quiz_answers when they are non-null', async () => {
      const supabase = buildSupabaseClient({
        answersData: [
          {
            session_id: 'sess-1',
            question_id: 'q-df-1',
            selected_option_id: null,
            response_text: 'S5-ABC',
            blank_index: 0,
            is_correct: true,
            response_time_ms: 3000,
            answered_at: '2026-06-10T10:00:00Z',
          },
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_answers).toHaveLength(1)
      expect(result.quiz_answers[0]!.selected_option_id).toBeNull()
      expect(result.quiz_answers[0]!.response_text).toBe('S5-ABC')
      expect(result.quiz_answers[0]!.blank_index).toBe(0)
    })

    it('preserves null response_text and blank_index in quiz_answers for MC-type answers', async () => {
      const supabase = buildSupabaseClient({
        answersData: [
          {
            session_id: 'sess-1',
            question_id: 'q-mc-1',
            selected_option_id: 'b',
            response_text: null,
            blank_index: null,
            is_correct: true,
            response_time_ms: 2000,
            answered_at: '2026-06-10T10:01:00Z',
          },
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_answers[0]!.selected_option_id).toBe('b')
      expect(result.quiz_answers[0]!.response_text).toBeNull()
      expect(result.quiz_answers[0]!.blank_index).toBeNull()
    })

    it('preserves response_text and blank_index fields in student_responses when they are non-null', async () => {
      const supabase = buildSupabaseClient({
        responsesData: [
          {
            question_id: 'q-df-2',
            selected_option_id: null,
            response_text: 'descending to 2500 feet',
            blank_index: 1,
            is_correct: false,
            response_time_ms: 5000,
            session_id: 'sess-1',
            created_at: '2026-06-10T10:02:00Z',
          },
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.student_responses).toHaveLength(1)
      expect(result.student_responses[0]!.selected_option_id).toBeNull()
      expect(result.student_responses[0]!.response_text).toBe('descending to 2500 feet')
      expect(result.student_responses[0]!.blank_index).toBe(1)
    })
  })

  describe('ip_address normalisation', () => {
    it('keeps ip_address as a string when it is a string', async () => {
      const supabase = buildSupabaseClient({
        auditData: [
          {
            event_type: 'auth.login',
            resource_type: 'user',
            resource_id: null,
            ip_address: '192.168.1.1',
            created_at: '2026-03-01T10:00:00Z',
          },
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      // Test data guarantees at least one audit event
      expect(result.audit_events[0]!.ip_address).toBe('192.168.1.1')
    })

    it('coerces non-string ip_address values to null', async () => {
      const supabase = buildSupabaseClient({
        auditData: [
          {
            event_type: 'auth.login',
            resource_type: 'user',
            resource_id: null,
            ip_address: { raw: '10.0.0.1' }, // object, not a string
            created_at: '2026-03-01T10:00:00Z',
          },
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      // Test data guarantees at least one audit event
      expect(result.audit_events[0]!.ip_address).toBeNull()
    })
  })

  describe('error handling', () => {
    it('throws when the user record is not found', async () => {
      const supabase = buildSupabaseClient({
        userData: null,
        userError: { message: 'PGRST116' },
      })

      await expect(collectUserData(supabase, USER_ID)).rejects.toThrow('User not found')
    })

    it('throws when user query returns data null even without an error', async () => {
      const supabase = buildSupabaseClient({ userData: null, userError: null })

      await expect(collectUserData(supabase, USER_ID)).rejects.toThrow('User not found')
    })
  })

  describe('table query error logging', () => {
    it('logs errors for failing non-user table queries but still returns data', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        sessionsError: { message: 'timeout' },
        flagsError: { message: 'connection lost' },
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(consoleSpy).toHaveBeenCalledWith(
        '[collectUserData] quiz_sessions query failed:',
        'timeout',
      )
      expect(consoleSpy).toHaveBeenCalledWith(
        '[collectUserData] flagged_questions query failed:',
        'connection lost',
      )
      // Returns empty arrays for failed tables
      expect(result.quiz_sessions).toHaveLength(0)
      expect(result.flagged_questions).toHaveLength(0)
      // Non-failed tables still return data
      expect(result.user.id).toBe(USER_ID)
      consoleSpy.mockRestore()
    })

    it('logs error when quiz_session_answers query fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        answersError: { message: 'answers timeout' },
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(consoleSpy).toHaveBeenCalledWith(
        '[collectUserData] quiz_session_answers query failed:',
        'answers timeout',
      )
      expect(result.quiz_answers).toHaveLength(0)
      consoleSpy.mockRestore()
    })
  })

  describe('null data fallbacks', () => {
    it('falls back to empty arrays when table data is null', async () => {
      const supabase = buildSupabaseClientWithNulls()
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_sessions).toEqual([])
      expect(result.student_responses).toEqual([])
      expect(result.fsrs_cards).toEqual([])
      expect(result.flagged_questions).toEqual([])
      expect(result.question_comments).toEqual([])
      expect(result.user_consents).toEqual([])
      expect(result.audit_events).toEqual([])
      expect(result.quiz_answers).toEqual([])
    })

    it('returns empty quiz_answers when the phase-2 answers query fails', async () => {
      // Sessions exist (so phase-2 fires), but the answers query errors.
      const supabase = buildSupabaseClientWithErrors({ answersError: { message: 'timeout' } })
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const result = await collectUserData(supabase, USER_ID)

      // fetchUserSessionAnswers returns { data: [], error } on failure (never null) — empty + logged.
      expect(result.quiz_answers).toEqual([])
      expect(result.quiz_sessions).toHaveLength(1) // sessions exist, phase-2 fired
      consoleSpy.mockRestore()
    })
  })

  describe('flagged_questions runtime filter', () => {
    it('drops flagged rows where question_id or flagged_at is null and logs the drop', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClient({
        flagsData: [
          { question_id: 'q-valid', flagged_at: '2026-03-01T10:00:00Z' }, // valid — kept
          { question_id: null, flagged_at: '2026-03-01T10:00:00Z' }, // null question_id — dropped
          { question_id: 'q-no-date', flagged_at: null }, // null flagged_at — dropped
          { question_id: null, flagged_at: null }, // both null — dropped
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.flagged_questions).toHaveLength(1)
      expect(result.flagged_questions[0]!.question_id).toBe('q-valid')
      expect(result.flagged_questions[0]!.flagged_at).toBe('2026-03-01T10:00:00Z')
      // A silently shortened legal export is the #668 failure mode — the drop must be logged.
      expect(consoleSpy).toHaveBeenCalledWith(expect.stringContaining('dropped 3 row(s)'))
      consoleSpy.mockRestore()
    })

    it('keeps all flagged rows when every row has non-null question_id and flagged_at', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClient({
        flagsData: [
          { question_id: 'q-1', flagged_at: '2026-03-01T10:00:00Z' },
          { question_id: 'q-2', flagged_at: '2026-03-02T10:00:00Z' },
        ],
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.flagged_questions).toHaveLength(2)
      // No rows dropped → no drop log (guards against a `<` → `>=` regression).
      expect(consoleSpy).not.toHaveBeenCalled()
      consoleSpy.mockRestore()
    })
  })

  describe('warnings (machine-readable incompleteness)', () => {
    it('returns an empty warnings array when every section exports cleanly', async () => {
      const supabase = buildSupabaseClient()
      const result = await collectUserData(supabase, USER_ID)

      expect(result.warnings).toEqual([])
    })

    it('records a warning for each failed sub-read, keyed by section', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        sessionsError: { message: 'timeout' },
        flagsError: { message: 'connection lost' },
      })
      const result = await collectUserData(supabase, USER_ID)

      const sections = result.warnings.map((w) => w.section)
      expect(sections).toContain('quiz_sessions')
      expect(sections).toContain('flagged_questions')
      expect(sections).toHaveLength(2)
      // Message is the user-safe constant — never the raw DB error string.
      for (const warning of result.warnings) {
        expect(warning.message).not.toContain('timeout')
        expect(warning.message).not.toContain('connection lost')
        expect(warning.message.length).toBeGreaterThan(0)
      }
      consoleSpy.mockRestore()
    })

    it('records a quiz_answers warning when the phase-2 answers read fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      // Sessions succeed (phase-2 fires), but the answers read errors.
      const supabase = buildSupabaseClientWithErrors({
        answersError: { message: 'answers timeout' },
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.warnings.map((w) => w.section)).toContain('quiz_answers')
      consoleSpy.mockRestore()
    })

    it('skips phase-2 and leaves quiz_answers empty when the sessions read fails', async () => {
      // Sessions errored → fetchAllRows returns { data: [], error }; phase-2 must not run
      // (and the explicit error guard protects .map if a future refactor returns null data).
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        sessionsError: { message: 'sessions down' },
      })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_answers).toEqual([])
      expect(result.warnings.map((w) => w.section)).toContain('quiz_sessions')
      // sessions failed, so the answers section is not separately warned (phase-2 skipped)
      expect(result.warnings.map((w) => w.section)).not.toContain('quiz_answers')
      consoleSpy.mockRestore()
    })

    it('records a warning when a page fetch fails after the count succeeds', async () => {
      // fetchAllRows page-error path: count returns a non-zero total, then the page read
      // errors and fetchAllRows discards partial pages, yielding { data: [], error }. The
      // export must surface this — a silently truncated legal export is the #668 failure mode.
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const base = buildSupabaseClient()
      const supabase = {
        from: (table: string) =>
          table === 'quiz_sessions'
            ? makePageErrorChain(5, { message: 'page fetch failed' })
            : (base as unknown as { from: (t: string) => unknown }).from(table),
      } as unknown as SupabaseClient<Database>

      const result = await collectUserData(supabase, USER_ID)

      expect(result.quiz_sessions).toHaveLength(0) // partial pages discarded
      expect(result.warnings.map((w) => w.section)).toContain('quiz_sessions')
      consoleSpy.mockRestore()
    })

    it('records exactly one warning per failed section — no duplicates', async () => {
      // Regression guard: collectSectionWarnings must push exactly one entry per failing
      // section, not two (e.g. if the loop iterated the same result twice).
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        responsesError: { message: 'db error' },
        commentsError: { message: 'db error' },
      })
      const result = await collectUserData(supabase, USER_ID)

      const failedSections = result.warnings.map((w) => w.section)
      // Exactly two sections failed — no duplicates.
      expect(failedSections).toHaveLength(2)
      expect(new Set(failedSections).size).toBe(2)
      consoleSpy.mockRestore()
    })

    it('omits successful sections from warnings even when other sections fail', async () => {
      // Guards against an unconditional push regression: a section that exported cleanly
      // must never appear in warnings regardless of how many other sections fail.
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        sessionsError: { message: 'timeout' },
        fsrsError: { message: 'timeout' },
      })
      const result = await collectUserData(supabase, USER_ID)

      const warnedSections = new Set(result.warnings.map((w) => w.section))
      // Failed sections must be present.
      expect(warnedSections.has('quiz_sessions')).toBe(true)
      expect(warnedSections.has('fsrs_cards')).toBe(true)
      // Successful phase-1 sections must be absent.
      for (const ok of [
        'student_responses',
        'flagged_questions',
        'question_comments',
        'user_consents',
        'audit_events',
      ]) {
        expect(warnedSections.has(ok)).toBe(false)
      }
      // Phase-2 succeeded (sessions errored, so no sessionIds → no phase-2 call → no answers warning).
      expect(warnedSections.has('quiz_answers')).toBe(false)
      consoleSpy.mockRestore()
    })

    it('produces warnings in section-iteration order when all phase-1 sections fail', async () => {
      // collectSectionWarnings iterates queryResults in declaration order. The warnings array
      // must reflect that stable order — downstream consumers (e.g. UI rendering) rely on it.
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const supabase = buildSupabaseClientWithErrors({
        sessionsError: { message: 'e' },
        responsesError: { message: 'e' },
        fsrsError: { message: 'e' },
        flagsError: { message: 'e' },
        commentsError: { message: 'e' },
        consentsError: { message: 'e' },
        auditError: { message: 'e' },
      })
      const result = await collectUserData(supabase, USER_ID)

      // All 7 phase-1 sections fail → 7 warnings (no quiz_answers warning because sessions
      // returned empty data, so phase-2 never fires).
      expect(result.warnings).toHaveLength(7)

      // Verify stable declaration order (see `queryResults` array in collect-user-data.ts).
      const expectedOrder = [
        'quiz_sessions',
        'student_responses',
        'fsrs_cards',
        'flagged_questions',
        'question_comments',
        'user_consents',
        'audit_events',
      ]
      expect(result.warnings.map((w) => w.section)).toEqual(expectedOrder)

      // Every warning carries the user-safe message, not any raw error string.
      for (const warning of result.warnings) {
        expect(warning.message).not.toBe('e')
        expect(warning.message.length).toBeGreaterThan(0)
      }
      consoleSpy.mockRestore()
    })
  })

  describe('course_enrolments', () => {
    const ENROLMENTS = [
      {
        course_id: 'c0a5e000-0000-4000-8000-000000000002',
        enrolled_at: '2026-02-01T00:00:00Z',
        enrolled_by: 'admin-1',
        deleted_at: null,
        deleted_by: null,
      },
      {
        course_id: 'c0a5e000-0000-4000-8000-000000000001',
        enrolled_at: '2026-01-01T00:00:00Z',
        enrolled_by: 'admin-1',
        deleted_at: '2026-03-01T00:00:00Z',
        deleted_by: 'admin-1',
      },
    ]

    function clientWithEnrolments(rows: unknown[] | null, error: { message: string } | null) {
      const base = buildSupabaseClient()
      return {
        from: (table: string) =>
          table === 'course_enrolments' ? makeChain(rows, error) : base.from(table as never),
      } as unknown as SupabaseClient<Database>
    }

    it('includes active and removed course_enrolments rows in the payload', async () => {
      const result = await collectUserData(clientWithEnrolments(ENROLMENTS, null), USER_ID)

      expect(result.course_enrolments).toEqual(ENROLMENTS)
    })

    it('returns an empty course_enrolments array when the student has none', async () => {
      const result = await collectUserData(clientWithEnrolments([], null), USER_ID)

      expect(result.course_enrolments).toEqual([])
    })

    it('adds a course_enrolments warning when the read fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const result = await collectUserData(
        clientWithEnrolments(null, { message: 'db down' }),
        USER_ID,
      )

      expect(result.warnings.map((w) => w.section)).toContain('course_enrolments')
      consoleSpy.mockRestore()
    })
  })

  describe('identity_changes', () => {
    const CHANGES = [
      {
        created_at: '2026-12-23T09:05:00Z',
        field: 'date_of_birth',
        old_value: '1990-05-04',
        new_value: '1991-06-07',
        changed_by: 'admin-1',
      },
    ]

    function clientWithChanges(rows: unknown[] | null, error: { message: string } | null) {
      const base = buildSupabaseClient()
      return {
        from: (table: string) =>
          table === 'user_identity_changes' ? makeChain(rows, error) : base.from(table as never),
      } as unknown as SupabaseClient<Database>
    }

    it('includes the changes of name and date of birth in the payload', async () => {
      const result = await collectUserData(clientWithChanges(CHANGES, null), USER_ID)
      expect(result.identity_changes).toEqual(CHANGES)
    })

    it('names the section in the warnings when the read fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const result = await collectUserData(clientWithChanges(null, { message: 'db down' }), USER_ID)
      expect(result.warnings.map((w) => w.section)).toContain('identity_changes')
      consoleSpy.mockRestore()
    })

    it('names the section in the warnings when a page fails after a good count', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const base = buildSupabaseClient()
      const client = {
        from: (table: string) =>
          table === 'user_identity_changes'
            ? makePageErrorChain(1, { message: 'page down' })
            : base.from(table as never),
      } as unknown as SupabaseClient<Database>

      const result = await collectUserData(client, USER_ID)

      expect(result.identity_changes).toEqual([])
      expect(result.warnings.map((w) => w.section)).toContain('identity_changes')
    })
  })

  describe('student_group_memberships', () => {
    const MEMBERSHIPS = [
      {
        group_id: 'g0000000-0000-4000-8000-000000000001',
        added_at: '2026-02-01T00:00:00Z',
        added_by: 'admin-1',
        deleted_at: null,
        deleted_by: null,
        student_groups: { name: 'Cohort A' },
      },
    ]

    function clientWithMemberships(rows: unknown[] | null, error: { message: string } | null) {
      const base = buildSupabaseClient()
      return {
        from: (table: string) =>
          table === 'student_group_members' ? makeChain(rows, error) : base.from(table as never),
      } as unknown as SupabaseClient<Database>
    }

    it('includes student_group_memberships with the group name in the payload', async () => {
      const result = await collectUserData(clientWithMemberships(MEMBERSHIPS, null), USER_ID)

      expect(result.student_group_memberships).toEqual([
        {
          group_id: 'g0000000-0000-4000-8000-000000000001',
          group_name: 'Cohort A',
          added_at: '2026-02-01T00:00:00Z',
          added_by: 'admin-1',
          deleted_at: null,
          deleted_by: null,
        },
      ])
    })

    it('returns group_name null when the embedded group is not readable', async () => {
      const rows = [{ ...MEMBERSHIPS[0], student_groups: null }]
      const result = await collectUserData(clientWithMemberships(rows, null), USER_ID)

      expect(result.student_group_memberships[0]?.group_name).toBeNull()
    })

    it('adds a student_group_memberships warning when the read fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const result = await collectUserData(
        clientWithMemberships(null, { message: 'db down' }),
        USER_ID,
      )

      expect(result.warnings.map((w) => w.section)).toContain('student_group_memberships')
      consoleSpy.mockRestore()
    })
  })

  describe('exam_sitting_candidacies', () => {
    const CANDIDACIES = [
      {
        id: 'c0000000-0000-4000-8000-000000000001',
        sitting_id: 's0000000-0000-4000-8000-000000000001',
        added_at: '2026-11-01T00:00:00Z',
        deleted_at: null,
        exam_sittings: {
          scheduled_at: '2026-12-01T09:00:00Z',
          mode: 'remote',
          status: 'scheduled',
        },
      },
    ]

    function clientWithCandidacies(rows: unknown[] | null, error: { message: string } | null) {
      const base = buildSupabaseClient()
      return {
        from: (table: string) =>
          table === 'exam_sitting_candidates' ? makeChain(rows, error) : base.from(table as never),
      } as unknown as SupabaseClient<Database>
    }

    it('includes exam_sitting_candidacies with the sitting date, mode and status in the payload', async () => {
      const result = await collectUserData(clientWithCandidacies(CANDIDACIES, null), USER_ID)

      expect(result.exam_sitting_candidacies).toEqual([
        {
          id: 'c0000000-0000-4000-8000-000000000001',
          sitting_id: 's0000000-0000-4000-8000-000000000001',
          sitting_scheduled_at: '2026-12-01T09:00:00Z',
          sitting_mode: 'remote',
          sitting_status: 'scheduled',
          added_at: '2026-11-01T00:00:00Z',
          deleted_at: null,
        },
      ])
    })

    it('returns sitting_scheduled_at, sitting_mode and sitting_status null when the embedded sitting is not readable', async () => {
      const rows = [{ ...CANDIDACIES[0], exam_sittings: null }]
      const result = await collectUserData(clientWithCandidacies(rows, null), USER_ID)

      expect(result.exam_sitting_candidacies[0]).toMatchObject({
        sitting_scheduled_at: null,
        sitting_mode: null,
        sitting_status: null,
      })
    })

    it('adds an exam_sitting_candidacies warning and an empty section when the read fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const result = await collectUserData(
        clientWithCandidacies(null, { message: 'db down' }),
        USER_ID,
      )

      expect(result.warnings.map((w) => w.section)).toContain('exam_sitting_candidacies')
      expect(result.exam_sitting_candidacies).toEqual([])
      consoleSpy.mockRestore()
    })
  })

  describe('exam_sitting_entries', () => {
    const ENTRIES = [
      {
        id: 'e0000000-0000-4000-8000-000000000001',
        sitting_id: 's0000000-0000-4000-8000-000000000001',
        subject_id: 'sub00000-0000-4000-8000-000000000001',
        added_at: '2026-11-01T00:00:00Z',
        deleted_at: '2026-11-02T00:00:00Z',
        id_checked_at: '2026-11-01T09:00:00Z',
        admitted_at: '2026-11-01T09:05:00Z',
      },
    ]

    function clientWithEntries(rows: unknown[] | null, error: { message: string } | null) {
      const base = buildSupabaseClient()
      return {
        from: (table: string) =>
          table === 'exam_sitting_entries' ? makeChain(rows, error) : base.from(table as never),
      } as unknown as SupabaseClient<Database>
    }

    it('includes exam_sitting_entries in the payload', async () => {
      const result = await collectUserData(clientWithEntries(ENTRIES, null), USER_ID)

      expect(result.exam_sitting_entries).toEqual(ENTRIES)
    })

    it('adds an exam_sitting_entries warning and an empty section when the read fails', async () => {
      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const result = await collectUserData(clientWithEntries(null, { message: 'db down' }), USER_ID)

      expect(result.warnings.map((w) => w.section)).toContain('exam_sitting_entries')
      expect(result.exam_sitting_entries).toEqual([])
      consoleSpy.mockRestore()
    })
  })

  describe('pagination', () => {
    it('fetches all rows when a table exceeds one page', async () => {
      const responsesData = Array.from({ length: 2500 }, (_, i) => ({
        question_id: `q-${i}`,
        selected_option_id: null,
        is_correct: i % 2 === 0,
        response_time_ms: 1000,
        session_id: 'sess-1',
        created_at: '2026-03-01T10:00:00Z',
      }))
      const supabase = buildSupabaseClient({ responsesData })
      const result = await collectUserData(supabase, USER_ID)

      expect(result.student_responses).toHaveLength(2500)
    })
  })
})
