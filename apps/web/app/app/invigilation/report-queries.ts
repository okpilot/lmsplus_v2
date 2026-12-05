import type { Database } from '@repo/db/database'
import { cache } from 'react'
import { requireStaff } from '@/lib/auth/require-staff'
import { sliceQuestionPage, toAdminSummary } from '@/lib/queries/admin-quiz-report'
import type { QuizReportQuestionsResult } from '@/lib/queries/quiz-report'
import { buildAnswerKeyMap, buildDistinctQuestionOrder } from '@/lib/queries/quiz-report-helpers'
import type { AdminQuizReportSummary } from '@/lib/queries/quiz-report-types'
import { fetchReportExtensions, type ReportExtension } from '@/lib/queries/report-extensions'
import {
  type AnswerRow,
  buildReportQuestions,
  type QuestionRow,
} from '@/lib/queries/report-question-builder'
import { fetchAllRpcRows } from '@/lib/supabase-rpc'
import { loadFailure } from './queries'

type Fns = Database['public']['Functions']
type Supabase = Awaited<ReturnType<typeof requireStaff>>['supabase']
type AnswerRpcRow = Fns['list_invigilation_report_answers']['Returns'][number]

export type InvigilationReportSummary = AdminQuizReportSummary & { sittingId: string }

// Loaded once per request for both the summary and the question page.
const loadAnswers = cache(async (sessionId: string): Promise<AnswerRpcRow[]> => {
  const { supabase } = await requireStaff()
  const { data, error } = await fetchAllRpcRows({
    supabase,
    fn: 'list_invigilation_report_answers',
    args: { p_session_id: sessionId },
    orderColumns: ['answered_at', 'id'],
  })
  if (error) loadFailure('invigilation report answers', error.message)
  return data
})

type InvigilationReportRow =
  Database['public']['Functions']['get_invigilation_report_session']['Returns'][number]

function toInvigilationSummary(
  row: InvigilationReportRow,
  answers: { question_id: string }[],
): InvigilationReportSummary {
  const summary = toAdminSummary({
    session: {
      id: row.session_id,
      mode: row.mode,
      subject_id: row.subject_id,
      started_at: row.started_at,
      ended_at: row.ended_at,
      total_questions: row.total_questions,
      // A voided attempt has no score: the shared builder maps NULL to its existing voided shape.
      correct_count: row.correct_count ?? 0,
      score_percentage: row.score_percentage,
      student_id: row.student_id,
      passed: row.passed,
      voided_at: row.voided_at,
      time_limit_seconds: row.time_limit_seconds,
      end_reason: row.end_reason,
      end_actor: row.end_actor,
    },
    endedAt: row.ended_at,
    counts: {
      answeredItems: answers.length,
      answeredQuestions: new Set(answers.map((a) => a.question_id)).size,
    },
    subject: { subjectName: row.subject_name, subjectCode: row.subject_code },
    studentName: row.student_name,
  })
  return { ...summary, sittingId: row.sitting_id }
}

export const getInvigilationReportSummary = cache(
  async (sessionId: string): Promise<InvigilationReportSummary | null> => {
    const { supabase } = await requireStaff()
    const { data, error } = await supabase.rpc('get_invigilation_report_session', {
      p_session_id: sessionId,
    })
    if (error) loadFailure('invigilation report', error.message)
    const row = data?.[0]
    if (!row?.ended_at) return null
    return toInvigilationSummary(row, await loadAnswers(sessionId))
  },
)

export async function getInvigilationReportExtensions(
  sessionId: string,
): Promise<ReportExtension[]> {
  const { supabase } = await requireStaff()
  const { data, error } = await fetchReportExtensions(supabase, sessionId)
  if (error) {
    console.error('[getInvigilationReportExtensions] RPC error:', error.message)
    return []
  }
  return data
}

async function fetchKeyMaps(supabase: Supabase, sessionId: string) {
  const { data, error } = await fetchAllRpcRows({
    supabase,
    fn: 'get_invigilation_report_answer_keys',
    args: { p_session_id: sessionId },
    orderColumns: ['question_id', 'blank_index'],
  })
  if (error) loadFailure('invigilation report keys', error.message)
  const correctMap = new Map<string, string>()
  for (const r of data) {
    if (r.correct_option_id !== null) correctMap.set(r.question_id, r.correct_option_id)
  }
  const answerKeyMap = buildAnswerKeyMap(data.filter((r) => r.correct_option_id === null))
  return { correctMap, answerKeyMap }
}

function toAnswerRow(a: AnswerRpcRow): AnswerRow {
  return {
    question_id: a.question_id,
    selected_option_id: a.selected_option_id,
    is_correct: a.is_correct ?? false,
    response_time_ms: a.response_time_ms,
    response_text: a.response_text,
    blank_index: a.blank_index,
  }
}

export async function getInvigilationReportQuestions(opts: {
  sessionId: string
  page: number
}): Promise<QuizReportQuestionsResult> {
  const { sessionId, page } = opts
  const { supabase } = await requireStaff()
  const answers = await loadAnswers(sessionId)
  const order = buildDistinctQuestionOrder(answers)
  const pageIds = sliceQuestionPage(order, page)
  if (!pageIds) return { ok: true, questions: [], totalCount: order.length }

  const [questionsResult, keys] = await Promise.all([
    supabase.rpc('list_invigilation_report_questions', {
      p_session_id: sessionId,
      p_question_ids: pageIds,
    }),
    fetchKeyMaps(supabase, sessionId),
  ])
  if (questionsResult.error) {
    loadFailure('invigilation report questions', questionsResult.error.message)
  }
  const onPage = new Set(pageIds)
  const pageAnswers = answers.filter((a) => onPage.has(a.question_id)).map(toAnswerRow)
  const questionMap = new Map(
    ((questionsResult.data ?? []) as unknown as QuestionRow[]).map((q) => [q.id, q]),
  )
  const questions = buildReportQuestions(
    pageAnswers,
    questionMap,
    keys.correctMap,
    keys.answerKeyMap,
  )
  return { ok: true, questions, totalCount: order.length }
}
