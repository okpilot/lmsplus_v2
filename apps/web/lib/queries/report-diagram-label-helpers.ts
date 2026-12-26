import type { QuizReportQuestion, QuizReportQuestionCommon } from './quiz-report'
import type { DiagramZoneResult } from './quiz-report-diagram-types'
import type { AnswerKeyEntry, AnswerRow } from './report-question-builder'

// The zones come from the answer keys, which hold every zone of the question. A zone without an
// answer then shows as not placed and wrong, and the result agrees with _score_graded_session,
// which scores against all zones. The submitted rows are used only when there are no keys.
function resolveZoneIndices(
  correctLabelByZone: Map<number, string>,
  rowByZone: Map<number, AnswerRow>,
): number[] {
  return correctLabelByZone.size > 0
    ? [...correctLabelByZone.keys()].sort((a, b) => a - b)
    : [...rowByZone.keys()].sort((a, b) => a - b)
}

export function buildDiagram(
  common: QuizReportQuestionCommon,
  rows: AnswerRow[],
  key: AnswerKeyEntry | undefined,
): QuizReportQuestion {
  const correctLabelByZone =
    key?.type === 'diagram_label' ? key.correctLabelByZone : new Map<number, string>()
  // blank_index is the position of the zone, the same as in the answer keys. Leave a row without it
  // out: as zone 0 it would replace the real first zone.
  const rowByZone = new Map(
    rows
      .filter((r): r is AnswerRow & { blank_index: number } => r.blank_index != null)
      .map((r) => [r.blank_index, r]),
  )
  const zoneIndices = resolveZoneIndices(correctLabelByZone, rowByZone)
  const zones: DiagramZoneResult[] = zoneIndices.map((blankIndex) => {
    const row = rowByZone.get(blankIndex)
    return {
      blankIndex,
      // response_text holds the placed LABEL TEXT, not a zone or label id.
      placedLabel: row?.response_text ?? null,
      correctLabel: correctLabelByZone.get(blankIndex) ?? '',
      isCorrect: row?.is_correct ?? false,
    }
  })

  const correctCount = zones.filter((z) => z.isCorrect).length
  return {
    ...common,
    questionType: 'diagram_label',
    isCorrect: zones.length > 0 && correctCount === zones.length,
    zones,
    correctCount,
    totalZones: zones.length,
  }
}
