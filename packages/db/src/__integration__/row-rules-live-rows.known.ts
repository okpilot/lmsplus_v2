/**
 * The permitting read rules on a table with `deleted_at` that do not filter it. Each is a history
 * read, or its direct readers filter. The check does not see a filter under an `OR` or a negated
 * filter.
 */
export const UNFILTERED_READS = [
  // docs/security.md §15 (l) and (n).
  'quiz_sessions.students_select_sessions',
  // docs/security.md §15 (d).
  'easa_subjects.authenticated_read',
  'easa_topics.authenticated_read',
  'easa_subtopics.authenticated_read',
  // Reads go through the view active_flagged_questions.
  'flagged_questions.flagged_questions_student_select',
  // docs/security.md §15 (g): cancelled sittings.
  'exam_sittings.admin_read_org_exam_sittings',
  // Each direct app read filters deleted_at itself.
  'exam_configs.admin_select_exam_configs',
  'organizations.tenant_isolation',
  // As above. An embedded read in attempts-queries.ts has no filter: #2303 decides it.
  'internal_exam_codes.admin_read_org_codes',
]
