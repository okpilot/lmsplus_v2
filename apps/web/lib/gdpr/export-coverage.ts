import type { Database } from '@repo/db/types'
import type { GdprExportPayload } from './types'

type PublicTables = Database['public']['Tables']

/** The columns of a table that link to `users`. */
type UserLink<T extends keyof PublicTables> = Extract<
  PublicTables[T]['Relationships'][number],
  { referencedRelation: 'users' }
>['columns'][number]

/** `<table>.<column>` for each link to `users`. */
type LinkKey = { [T in keyof PublicTables]: `${T}.${UserLink<T>}` }[keyof PublicTables]

/** `<table>` for each table whose links to `users` all end in `_by`. */
type TableKey = {
  [T in keyof PublicTables]: [Exclude<UserLink<T>, `${string}_by`>] extends [never] ? T : never
}[keyof PublicTables]

const NO_PERSON_DATA = 'holds no data of a person'

/** How a reason starts that names a decision or a rule. */
type Source = `Decision ${string}` | `R-${string}`

/**
 * - `file`: the part of the own export with the rows that the user can see.
 * - `notInFile`: why the rows are not in it.
 * - `open`: nothing is decided; the value is the issue.
 */
type Coverage<Reason extends string> =
  { file: keyof GdprExportPayload } | { notInFile: Reason } | { open: 2311 }

/** Only a `<table>` entry can say `NO_PERSON_DATA`. */
type CoverageList = Record<LinkKey, Coverage<Source>> &
  Record<TableKey, Coverage<Source | typeof NO_PERSON_DATA>>

/** Where the own data export stands on each link from a table to a person. */
export const EXPORT_COVERAGE = {
  'audit_events.actor_id': { file: 'audit_events' },
  'course_enrolments.deleted_by': { open: 2311 },
  'course_enrolments.enrolled_by': { open: 2311 },
  'course_enrolments.user_id': { file: 'course_enrolments' },
  courses: { notInFile: NO_PERSON_DATA },
  easa_subjects: { notInFile: NO_PERSON_DATA },
  'easa_subjects.deleted_by': { open: 2311 },
  easa_subtopics: { notInFile: NO_PERSON_DATA },
  'easa_subtopics.deleted_by': { open: 2311 },
  easa_topics: { notInFile: NO_PERSON_DATA },
  'easa_topics.deleted_by': { open: 2311 },
  'exam_attempt_notes.author_id': { notInFile: 'Decision 283: only in the admin file' },
  'exam_attempt_notes.deleted_by': { open: 2311 },
  'exam_attempt_notes.edited_by': { open: 2311 },
  'exam_attempt_notes.student_id': { notInFile: 'R-PRIV-04: only in the admin file' },
  exam_config_distributions: { notInFile: NO_PERSON_DATA },
  exam_configs: { notInFile: NO_PERSON_DATA },
  'exam_sitting_candidates.deleted_by': { open: 2311 },
  'exam_sitting_candidates.user_id': { file: 'exam_sitting_candidacies' },
  'exam_sitting_entries.admitted_by': { open: 2311 },
  'exam_sitting_entries.deleted_by': { open: 2311 },
  'exam_sitting_entries.id_checked_by': { open: 2311 },
  'exam_sitting_entries.user_id': { file: 'exam_sitting_entries' },
  'exam_sitting_incidents.author_id': { notInFile: 'Decision 283: only in the admin file' },
  'exam_sitting_incidents.deleted_by': { open: 2311 },
  'exam_sitting_incidents.edited_by': { open: 2311 },
  'exam_sittings.closed_by': { open: 2311 },
  'exam_sittings.created_by': { open: 2311 },
  'exam_sittings.deleted_by': { open: 2311 },
  'exam_sittings.invigilator_id': { open: 2311 },
  'exam_sittings.started_by': { open: 2311 },
  'flagged_questions.student_id': { file: 'flagged_questions' },
  'fsrs_cards.student_id': { file: 'fsrs_cards' },
  'internal_exam_codes.issued_by': { open: 2311 },
  'internal_exam_codes.student_id': { open: 2311 },
  'internal_exam_codes.voided_by': { open: 2311 },
  organizations: { notInFile: NO_PERSON_DATA },
  'organizations.deleted_by': { open: 2311 },
  question_banks: { notInFile: NO_PERSON_DATA },
  'question_banks.created_by': { open: 2311 },
  'question_banks.deleted_by': { open: 2311 },
  'question_comments.user_id': { file: 'question_comments' },
  questions: { notInFile: NO_PERSON_DATA },
  'questions.created_by': { open: 2311 },
  'questions.deleted_by': { open: 2311 },
  'quiz_drafts.student_id': { open: 2311 },
  quiz_session_answers: { file: 'quiz_answers' },
  'quiz_session_progress.student_id': { file: 'quiz_progress' },
  'quiz_sessions.student_id': { file: 'quiz_sessions' },
  'student_group_members.added_by': { open: 2311 },
  'student_group_members.deleted_by': { open: 2311 },
  'student_group_members.user_id': { file: 'student_group_memberships' },
  student_groups: { notInFile: NO_PERSON_DATA },
  'student_groups.created_by': { open: 2311 },
  'student_groups.deleted_by': { open: 2311 },
  'student_responses.student_id': { file: 'student_responses' },
  'user_consents.user_id': { file: 'user_consents' },
  'user_identity_changes.changed_by': { open: 2311 },
  'user_identity_changes.deleted_by': { open: 2311 },
  'user_identity_changes.user_id': { file: 'identity_changes' },
  users: { file: 'user' },
  'users.deleted_by': { open: 2311 },
} satisfies CoverageList
