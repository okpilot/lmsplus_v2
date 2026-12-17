import type { QuestionFilters } from '../types'

const ALL = '__all__'

/** `shown` with one picked filter applied; a subject or topic pick clears the levels below, any pick resets the page. */
export function nextShownFilters(
  shown: QuestionFilters,
  key: string,
  value: string | null | undefined,
): QuestionFilters {
  const v = !value || value === ALL ? undefined : value
  const next: QuestionFilters = { ...shown, page: undefined }
  if (key === 'subjectId')
    return { ...next, subjectId: v, topicId: undefined, subtopicId: undefined }
  if (key === 'topicId') return { ...next, topicId: v, subtopicId: undefined }
  if (key === 'subtopicId') return { ...next, subtopicId: v }
  if (key === 'status') return { ...next, status: v === 'active' || v === 'draft' ? v : undefined }
  if (key === 'hasCalculations')
    return { ...next, hasCalculations: v === undefined ? undefined : v === 'true' }
  if (key === 'search') return { ...next, search: v }
  return next
}
