// Pure row-mapping + validation for loadDrafts.
// Hoisted out of load-draft.ts. No `'use server'` — these are pure transforms.
import type { Database } from '@repo/db/types'
import { isValidDraftAnswer } from '@/app/app/quiz/session/_utils/quiz-session-validators'
import type { DraftAnswer, DraftData } from '../types'

type QuizDraftRow = Pick<
  Database['public']['Tables']['quiz_drafts']['Row'],
  'id' | 'session_config' | 'question_ids' | 'answers' | 'created_at'
>
type SessionConfig = { sessionId: string; subjectName?: string; subjectCode?: string }

function isSessionConfig(v: unknown): v is SessionConfig {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  if (typeof r.sessionId !== 'string') return false
  if (r.subjectName !== undefined && typeof r.subjectName !== 'string') return false
  if (r.subjectCode !== undefined && typeof r.subjectCode !== 'string') return false
  return true
}

// A malformed entry is skipped and the valid ones stay: answers are the student's saved work, so one
// corrupt or legacy entry must not wipe the rest. A value that is no record gives {}, so that the row
// still loads.
function toDraftAnswerRecord(raw: unknown, rowId: string): Record<string, DraftAnswer> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    console.error('[toDraftAnswerRecord] Malformed answers value on draft', rowId)
    return {}
  }
  const out: Record<string, DraftAnswer> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (!isValidDraftAnswer(v)) {
      console.error('[toDraftAnswerRecord] Skipping malformed answer entry on draft', rowId, k)
      continue
    }
    out[k] = v as DraftAnswer
  }
  return out
}

export function rowToDraftData(row: QuizDraftRow): DraftData {
  const raw = row.session_config
  if (!isSessionConfig(raw)) {
    console.error('[rowToDraftData] Malformed session_config on draft', row.id)
    return {
      id: row.id,
      sessionId: '',
      questionIds: row.question_ids,
      answers: toDraftAnswerRecord(row.answers, row.id),
      subjectName: undefined,
      subjectCode: undefined,
      createdAt: row.created_at,
    }
  }
  const config = raw
  return {
    id: row.id,
    sessionId: config.sessionId,
    questionIds: row.question_ids,
    answers: toDraftAnswerRecord(row.answers, row.id),
    subjectName: config.subjectName,
    subjectCode: config.subjectCode,
    createdAt: row.created_at,
  }
}
