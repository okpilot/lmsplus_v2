import type { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { PRACTICE_MODES } from '@/lib/constants/exam-modes'
import { hasLiveInternalExam } from '@/lib/queries/live-internal-exam'
import { LIVE_EXAM_IN_PROGRESS } from './progress-error-messages'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

export type ResumeContext = {
  oldSessionId: string
  questionIds: string[]
  mode: string
  subjectId: string | null
  topicId: string | null
  subjectName?: string
  subjectCode?: string
  // Client-written JSONB; seedSessionFromDraft re-validates every entry.
  answers: unknown
  currentIndex: number
}

type ContextResult = { ok: true; ctx: ResumeContext } | { ok: false; error: string }

function validateSessionForResume(session: {
  mode: string
  subject_id: string | null
}): string | null {
  if (!(PRACTICE_MODES as readonly string[]).includes(session.mode)) {
    return 'This saved quiz can’t be resumed.'
  }
  // A smart_review can have no subject; start_quiz_session accepts that.
  if (session.mode === 'quick_quiz' && !session.subject_id) {
    return 'The original session for this saved quiz is missing its subject.'
  }
  return null
}

type DraftForResume = {
  questionIds: string[]
  sessionId: string
  answers: unknown
  currentIndex: number
  subjectName?: string
  subjectCode?: string
}
type DraftLoadResult = { ok: true; draft: DraftForResume } | { ok: false; error: string }

// Untrusted shape of quiz_drafts.session_config (client-written JSONB) — every field
// is re-narrowed at the read site below before use.
type RawDraftConfig = { sessionId?: unknown; subjectName?: unknown; subjectCode?: unknown }

function toResumeDraft(
  draft: { question_ids: string[]; answers: unknown; current_index: number },
  config: RawDraftConfig,
  sessionId: string,
): DraftForResume {
  return {
    questionIds: draft.question_ids,
    sessionId,
    answers: draft.answers,
    currentIndex: draft.current_index,
    subjectName: typeof config.subjectName === 'string' ? config.subjectName : undefined,
    subjectCode: typeof config.subjectCode === 'string' ? config.subjectCode : undefined,
  }
}

/** The session id is from the draft: the caller checks it against the session row. */
async function loadDraftForResume(
  supabase: SupabaseClient,
  draftId: string,
  userId: string,
): Promise<DraftLoadResult> {
  const { data: draft, error: draftErr } = await supabase
    .from('quiz_drafts')
    .select('question_ids, session_config, answers, current_index')
    .eq('id', draftId)
    .eq('student_id', userId)
    .maybeSingle()
  if (draftErr) {
    console.error('[resumeQuizSession] Draft lookup error:', draftErr.message)
    return { ok: false, error: 'Failed to resume this saved quiz.' }
  }
  if (!draft) {
    // A live internal exam hides the draft.
    if (await hasLiveInternalExam(supabase)) {
      return { ok: false, error: LIVE_EXAM_IN_PROGRESS }
    }
    return { ok: false, error: 'Saved quiz not found.' }
  }
  if (!draft.question_ids || draft.question_ids.length === 0) {
    return { ok: false, error: 'This saved quiz has no questions.' }
  }
  const config = (draft.session_config ?? {}) as RawDraftConfig
  const sessionId = z.uuid().safeParse(config.sessionId)
  if (!sessionId.success) {
    return { ok: false, error: 'This saved quiz is missing its session reference.' }
  }
  return { ok: true, draft: toResumeDraft(draft, config, sessionId.data) }
}

type OriginalSession = { mode: string; subject_id: string | null; topic_id: string | null }
type SessionLoadResult = { ok: true; session: OriginalSession } | { ok: false; error: string }

/**
 * No `deleted_at` filter: the owner resumes a soft-deleted session (docs/security.md §15
 * exception (l)).
 */
async function loadOriginalSession(
  supabase: SupabaseClient,
  sessionId: string,
  userId: string,
): Promise<SessionLoadResult> {
  const { data: session, error: sErr } = await supabase
    .from('quiz_sessions')
    .select('mode, subject_id, topic_id')
    .eq('id', sessionId)
    .eq('student_id', userId)
    .maybeSingle()
  if (sErr) {
    console.error('[resumeQuizSession] Session lookup error:', sErr.message)
    return { ok: false, error: 'Failed to resume this saved quiz.' }
  }
  if (!session) {
    return { ok: false, error: 'The original session for this saved quiz is unavailable.' }
  }
  const invalid = validateSessionForResume(session)
  if (invalid) return { ok: false, error: invalid }
  return { ok: true, session }
}

/** Mode, subject and topic come from the session row, because the student wrote the draft. */
export async function loadResumeContext(
  supabase: SupabaseClient,
  draftId: string,
  userId: string,
): Promise<ContextResult> {
  const draftResult = await loadDraftForResume(supabase, draftId, userId)
  if (!draftResult.ok) return draftResult
  const { questionIds, sessionId, subjectName, subjectCode, answers, currentIndex } =
    draftResult.draft

  const sessionResult = await loadOriginalSession(supabase, sessionId, userId)
  if (!sessionResult.ok) return sessionResult
  const { session } = sessionResult

  return {
    ok: true,
    ctx: {
      oldSessionId: sessionId,
      questionIds,
      mode: session.mode,
      subjectId: session.subject_id,
      topicId: session.topic_id,
      subjectName,
      subjectCode,
      answers,
      currentIndex,
    },
  }
}
