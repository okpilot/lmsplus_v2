export type QuestionOption = {
  id: 'a' | 'b' | 'c' | 'd'
  text: string
}

// Admin-only type: never use it in student-facing queries, use the get_quiz_questions() RPC.
// `options` holds only {id, text}. The list query does not return the MC answer key or the
// explanation columns; get_question_authoring_fields() returns them when the edit dialog opens.
export type QuestionRow = {
  id: string
  question_number: string | null
  question_text: string
  difficulty: 'easy' | 'medium' | 'hard'
  status: 'active' | 'draft'
  subject_id: string
  topic_id: string
  subtopic_id: string | null
  subject: { code: string; name: string } | null
  topic: { name: string } | null
  subtopic: { name: string } | null
  options: QuestionOption[]
  // Not in the rows of the list query: `authenticated` has no SELECT right on this column.
  correct_option_id: 'a' | 'b' | 'c' | 'd' | null
  question_image_url: string | null
  lo_reference: string | null
  has_calculations: boolean
  created_at: string
  updated_at: string
}

export type QuestionFilters = {
  subjectId?: string
  topicId?: string
  subtopicId?: string
  status?: 'active' | 'draft'
  hasCalculations?: boolean
  search?: string
  page?: number
}

export type QuestionsListResult =
  { ok: true; questions: QuestionRow[]; totalCount: number } | { ok: false; error: string }
