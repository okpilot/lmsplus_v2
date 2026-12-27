import type {
  DialogFillBlankResult,
  QuizReportQuestion,
  QuizReportQuestionCommon,
} from './quiz-report'
import { buildDiagram } from './report-diagram-label-helpers'
import { buildOrdering } from './report-ordering-helpers'

export type AnswerRow = {
  question_id: string
  // Nullable since mig 095: VFR RT text-answer rows store response_text with selected_option_id NULL.
  selected_option_id: string | null
  is_correct: boolean
  response_time_ms: number
  // Non-MC fields (Phase 4). response_text carries the student's typed answer
  // (short_answer = the whole answer; dialog_fill = one blank's answer).
  response_text?: string | null
  // Per-blank index for dialog_fill rows; null/absent for MC and short_answer.
  blank_index?: number | null
}

export type QuestionRow = {
  id: string
  question_text: string
  question_number: string | null
  options: { id: string; text: string }[]
  explanation_text: string | null
  explanation_image_url: string | null
  question_image_url: string | null
  // Discriminator (mig 094, on `questions`). Optional here purely as a defensive
  // fallback — a feed that omits this column gets 'multiple_choice' rather than
  // an undiscriminated row.
  question_type?: string | null
}

// Per-question answer-key payload from get_report_answer_keys.
//  - short_answer: a single canonical string (canonical).
//  - dialog_fill:  a Map from blank index → canonical string.
//  - ordering:     a Map from slot position → canonical item text.
//  - diagram_label: a Map from zone (blank_index) → correct label text.
//  - MC questions are absent (their key comes from get_report_correct_options).
export type AnswerKeyEntry =
  | { type: 'short_answer'; canonical: string | null }
  | { type: 'dialog_fill'; canonicalByIndex: Map<number, string> }
  | { type: 'ordering'; canonicalBySlot: Map<number, string> }
  | { type: 'diagram_label'; correctLabelByZone: Map<number, string> }

// Group answer rows by question_id, preserving first-seen order. Returns the
// per-question row groups plus the first-seen order array.
function groupAnswersByQuestion(answers: AnswerRow[]): {
  grouped: Map<string, AnswerRow[]>
  order: string[]
} {
  const order: string[] = []
  const grouped = new Map<string, AnswerRow[]>()
  for (const answer of answers) {
    const existing = grouped.get(answer.question_id)
    if (existing) {
      existing.push(answer)
    } else {
      grouped.set(answer.question_id, [answer])
      order.push(answer.question_id)
    }
  }
  return { grouped, order }
}

function toCommon(
  questionId: string,
  rows: AnswerRow[],
  question: QuestionRow | undefined,
): QuizReportQuestionCommon {
  return {
    questionId,
    questionText: question?.question_text ?? '',
    questionNumber: question?.question_number ?? null,
    explanationText: question?.explanation_text ?? null,
    explanationImageUrl: question?.explanation_image_url ?? null,
    questionImageUrl: question?.question_image_url ?? null,
    // dialog_fill rows share one response time per blank; take the first row's.
    responseTimeMs: rows[0]?.response_time_ms ?? 0,
  }
}

/**
 * Builds ONE report entry per question. A question with one row per blank, slot or zone becomes one
 * entry with a list of results. A question that is not in `questionMap` is unavailable. A question
 * without a type counts as multiple choice. A question without answer rows has no entry; the Skipped
 * count of the summary shows it.
 */
export function buildReportQuestions({
  answers,
  questionMap,
  correctMap,
  answerKeyMap = new Map(),
}: {
  answers: AnswerRow[]
  questionMap: Map<string, QuestionRow>
  correctMap: Map<string, string>
  answerKeyMap?: Map<string, AnswerKeyEntry>
}): QuizReportQuestion[] {
  const { grouped, order } = groupAnswersByQuestion(answers)

  return order.map((questionId) => {
    const rows = grouped.get(questionId) ?? []
    const question = questionMap.get(questionId)
    const key = answerKeyMap.get(questionId)
    const common = toCommon(questionId, rows, question)

    if (!question) return buildUnavailable(common, rows, key)
    if (question.question_type === 'short_answer') return buildShortAnswer(common, rows, key)
    if (question.question_type === 'dialog_fill') return buildDialogFill(common, rows, key)
    if (question.question_type === 'ordering') return buildOrdering(common, rows, key)
    if (question.question_type === 'diagram_label') return buildDiagram(common, rows, key)

    return {
      ...common,
      questionType: 'multiple_choice',
      isCorrect: rows[0]?.is_correct ?? false,
      selectedOptionId: rows[0]?.selected_option_id ?? null,
      correctOptionId: correctMap.get(questionId) ?? '',
      options: question.options.map((o) => ({ id: o.id, text: o.text })),
    }
  })
}

// The answer key still has the type of a question that the reader cannot read. Without a key, the
// question is correct only when each of its rows is correct.
function buildUnavailable(
  common: QuizReportQuestionCommon,
  rows: AnswerRow[],
  key: AnswerKeyEntry | undefined,
): QuizReportQuestion {
  const withParts = buildFromKeyType(common, rows, key)
  return {
    ...common,
    questionType: 'unavailable',
    isCorrect: withParts?.isCorrect ?? (rows.length > 0 && rows.every((r) => r.is_correct)),
    parts: withParts && countParts(withParts),
  }
}

function buildFromKeyType(
  common: QuizReportQuestionCommon,
  rows: AnswerRow[],
  key: AnswerKeyEntry | undefined,
): QuizReportQuestion | null {
  if (key?.type === 'dialog_fill') return buildDialogFill(common, rows, key)
  if (key?.type === 'ordering') return buildOrdering(common, rows, key)
  if (key?.type === 'diagram_label') return buildDiagram(common, rows, key)
  return null
}

function countParts(question: QuizReportQuestion): { correct: number; total: number } | null {
  if (question.questionType === 'dialog_fill') {
    return { correct: question.correctCount, total: question.totalBlanks }
  }
  if (question.questionType === 'ordering') {
    return { correct: question.correctCount, total: question.totalItems }
  }
  if (question.questionType === 'diagram_label') {
    return { correct: question.correctCount, total: question.totalZones }
  }
  return null
}

function buildShortAnswer(
  common: QuizReportQuestionCommon,
  rows: AnswerRow[],
  key: AnswerKeyEntry | undefined,
): QuizReportQuestion {
  return {
    ...common,
    questionType: 'short_answer',
    isCorrect: rows[0]?.is_correct ?? false,
    responseText: rows[0]?.response_text ?? null,
    canonicalAnswer: key?.type === 'short_answer' ? key.canonical : null,
  }
}

function buildDialogFill(
  common: QuizReportQuestionCommon,
  rows: AnswerRow[],
  key: AnswerKeyEntry | undefined,
): QuizReportQuestion {
  const canonicalByIndex =
    key?.type === 'dialog_fill' ? key.canonicalByIndex : new Map<number, string>()
  const rowByIndex = new Map(rows.map((r) => [r.blank_index ?? 0, r]))
  // The blanks come from the answer keys, which hold every blank of the question. A blank without
  // an answer then shows as unanswered and wrong. From the rows alone, 2 answers in a dialog with 3
  // blanks would show "2/2" and correct, but _score_graded_session scores against all blanks. The
  // submitted rows are used only when there are no keys.
  // The keys follow the CURRENT question, and the stored score follows the question at the finish
  // of the session: an answer to a blank that was removed later does not show here.
  const indices =
    canonicalByIndex.size > 0
      ? [...canonicalByIndex.keys()].sort((a, b) => a - b)
      : [...rowByIndex.keys()].sort((a, b) => a - b)
  const blanks: DialogFillBlankResult[] = indices.map((index) => {
    const row = rowByIndex.get(index)
    return {
      index,
      responseText: row?.response_text ?? null,
      canonical: canonicalByIndex.get(index) ?? null,
      isCorrect: row?.is_correct ?? false,
    }
  })

  const correctCount = blanks.filter((b) => b.isCorrect).length
  return {
    ...common,
    questionType: 'dialog_fill',
    isCorrect: blanks.length > 0 && correctCount === blanks.length,
    blanks,
    correctCount,
    totalBlanks: blanks.length,
  }
}
