import { z } from 'zod'

// Note: z.uuid() returns ZodUUID (not ZodString) in Zod v4.
// Inferred TS type is still `string`. Do not instanceof-check against ZodString.

export const StartQuizSessionSchema = z.object({
  mode: z.enum(['smart_review', 'quick_quiz', 'mock_exam']),
  subjectId: z.uuid().nullable(),
  topicId: z.uuid().nullable(),
  questionIds: z.array(z.uuid()).min(1).max(500),
})

export type StartQuizSessionInput = z.infer<typeof StartQuizSessionSchema>

// --- Admin: Syllabus CRUD schemas ---

export const UpsertSubjectSchema = z.object({
  id: z.uuid().optional(),
  code: z.string().min(1).max(10),
  name: z.string().min(1).max(200),
  short: z.string().min(1).max(50),
  sort_order: z.number().int().min(0).optional(),
})

export type UpsertSubjectInput = z.infer<typeof UpsertSubjectSchema>

export const UpsertTopicSchema = z.object({
  id: z.uuid().optional(),
  subject_id: z.uuid(),
  code: z.string().min(1).max(20),
  name: z.string().min(1).max(200),
  sort_order: z.number().int().min(0).optional(),
})

export type UpsertTopicInput = z.infer<typeof UpsertTopicSchema>

export const UpsertSubtopicSchema = z.object({
  id: z.uuid().optional(),
  topic_id: z.uuid(),
  code: z.string().min(1).max(30),
  name: z.string().min(1).max(200),
  sort_order: z.number().int().min(0).optional(),
})

export type UpsertSubtopicInput = z.infer<typeof UpsertSubtopicSchema>

export const DeleteSyllabusItemSchema = z.object({
  id: z.uuid(),
  table: z.enum(['easa_subjects', 'easa_topics', 'easa_subtopics']),
})

// --- Admin: Question CRUD schemas ---

const OptionInputSchema = z.object({
  id: z.enum(['a', 'b', 'c', 'd']),
  text: z.string().trim().min(1),
})

export const UpsertQuestionSchema = z
  .object({
    id: z.uuid().optional(),
    subject_id: z.uuid(),
    topic_id: z.uuid(),
    subtopic_id: z.uuid().nullable(),
    question_number: z.string().max(50).nullable().optional(),
    lo_reference: z.string().max(100).nullable().optional(),
    question_text: z.string().trim().min(1).max(10000),
    question_image_url: z.url().nullable().optional(),
    options: z.array(OptionInputSchema).length(4),
    // The MC answer key has its own column, which students cannot read; never put it in options[].
    // A database trigger removes every option key other than id and text.
    correct_option_id: z.enum(['a', 'b', 'c', 'd']),
    explanation_text: z.string().trim().min(1).max(10000),
    explanation_image_url: z.url().nullable().optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']),
    status: z.enum(['active', 'draft']),
    has_calculations: z.boolean().default(false),
  })
  .refine((q) => new Set(q.options.map((o) => o.id)).size === 4, {
    message: 'Option IDs must be unique',
  })
  .refine((q) => q.options.some((o) => o.id === q.correct_option_id), {
    message: 'correct_option_id must match an option id',
  })

export type UpsertQuestionInput = z.infer<typeof UpsertQuestionSchema>

export const SoftDeleteQuestionSchema = z.object({
  id: z.uuid(),
})

export const BulkUpdateStatusSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100),
  status: z.enum(['active', 'draft']),
})

export const BulkUpdateCalculationsSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(100),
  has_calculations: z.boolean(),
})

// --- Admin: Student Management schemas ---

export const MIN_DATE_OF_BIRTH = '1900-01-01'

/** Today in UTC as an ISO date, the latest date of birth that the database accepts. */
function maxDateOfBirth(): string {
  return new Date().toISOString().slice(0, 10)
}

export const DATE_OF_BIRTH_RULE = 'Enter a date from 1 January 1900 to today.'

const IsoDateSchema = z.iso.date()

/**
 * `today` is the day of the server in UTC; null while a form does not know it, and then there is no
 * upper limit. ISO dates compare as text.
 */
export function isDateOfBirth(date: string, today: string | null): boolean {
  if (!IsoDateSchema.safeParse(date).success || date < MIN_DATE_OF_BIRTH) return false
  return today === null || date <= today
}

/** Only for the server: the upper limit is the day of the machine that runs it. */
export const DateOfBirthSchema = z
  .string(DATE_OF_BIRTH_RULE)
  .refine((date) => isDateOfBirth(date, maxDateOfBirth()), DATE_OF_BIRTH_RULE)

export const CreateStudentSchema = z
  .object({
    email: z.email().max(254),
    full_name: z.string().trim().min(1).max(200),
    role: z.enum(['student', 'instructor']),
    course_ids: z.array(z.uuid()).max(20).default([]),
    date_of_birth: DateOfBirthSchema.optional(),
  })
  .refine((user) => (user.role === 'student') === (user.date_of_birth !== undefined), {
    path: ['date_of_birth'],
    message: 'A student needs a date of birth. Staff accounts are created without one.',
  })

export type CreateStudentInput = z.infer<typeof CreateStudentSchema>

export const UpdateStudentSchema = z
  .object({
    id: z.uuid(),
    full_name: z.string().trim().min(1).max(200).optional(),
    role: z.enum(['admin', 'instructor', 'student']),
    course_ids: z.array(z.uuid()).max(20).optional(),
    date_of_birth: DateOfBirthSchema.optional(),
  })
  .refine((user) => user.role === 'student' || user.date_of_birth === undefined, {
    path: ['date_of_birth'],
    message: 'A date of birth is accepted for a student only.',
  })

export type UpdateStudentInput = z.infer<typeof UpdateStudentSchema>

export const ToggleStudentStatusSchema = z.object({
  id: z.uuid(),
  deactivate: z.boolean(),
})

// --- Admin: Student Groups schemas ---

export const CreateStudentGroupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).optional(),
})

export type CreateStudentGroupInput = z.infer<typeof CreateStudentGroupSchema>

export const UpdateStudentGroupSchema = CreateStudentGroupSchema.extend({
  groupId: z.uuid(),
})

export type UpdateStudentGroupInput = z.infer<typeof UpdateStudentGroupSchema>

export const DeleteStudentGroupSchema = z.object({
  groupId: z.uuid(),
})

export const StudentGroupMembersSchema = z.object({
  groupId: z.uuid(),
  userIds: z
    .array(z.uuid())
    .min(1)
    .max(500)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
      'Duplicate student ids',
    ),
})

export type StudentGroupMembersInput = z.infer<typeof StudentGroupMembersSchema>

// --- Exam sitting schemas ---

const uuidList = (max: number) =>
  z
    .array(z.uuid())
    .max(max)
    .refine(
      (ids) => new Set(ids.map((id) => id.toLowerCase())).size === ids.length,
      'Duplicate ids',
    )

const SittingTimeSchema = z.iso.datetime({ offset: true })
const SittingModeSchema = z.enum(['remote', 'in_person'])

export const CreateExamSittingSchema = z.object({
  scheduledAt: SittingTimeSchema,
  mode: SittingModeSchema,
  invigilatorId: z.uuid(),
})

export const UpdateExamSittingSchema = z.object({
  sittingId: z.uuid(),
  scheduledAt: SittingTimeSchema.optional(),
  mode: SittingModeSchema.optional(),
  invigilatorId: z.uuid().optional(),
})

export const ExamSittingIdSchema = z.object({ sittingId: z.uuid() })

export const ExamSittingEntryAdmitSchema = z.object({ entryId: z.uuid() }).strict()

export const NOTE_MAX_CHARS = 1000

const noteText = z.string().trim().min(1).max(NOTE_MAX_CHARS)

export const AttemptNoteSchema = z
  .object({ sessionId: z.uuid(), sittingId: z.uuid(), text: noteText })
  .strict()

export const EditAttemptNoteSchema = z
  .object({ noteId: z.uuid(), sittingId: z.uuid(), text: noteText })
  .strict()

export const DeleteAttemptNoteSchema = z.object({ noteId: z.uuid(), sittingId: z.uuid() }).strict()

export const INCIDENT_CATEGORIES = [
  'disturbance',
  'technical',
  'suspected_misconduct',
  'other',
] as const

export type IncidentCategory = (typeof INCIDENT_CATEGORIES)[number]

export const SittingIncidentSchema = z
  .object({ sittingId: z.uuid(), category: z.enum(INCIDENT_CATEGORIES), text: noteText })
  .strict()

export const EditSittingIncidentSchema = z
  .object({
    incidentId: z.uuid(),
    sittingId: z.uuid(),
    category: z.enum(INCIDENT_CATEGORIES),
    text: noteText,
  })
  .strict()

export const DeleteSittingIncidentSchema = z
  .object({ incidentId: z.uuid(), sittingId: z.uuid() })
  .strict()

export const AddSittingCandidatesSchema = z
  .object({
    sittingId: z.uuid(),
    userIds: uuidList(500).default([]),
    groupIds: uuidList(50).default([]),
  })
  .refine((v) => v.userIds.length + v.groupIds.length > 0, 'Select at least one student or group')

export const RemoveSittingCandidatesSchema = z.object({
  sittingId: z.uuid(),
  userIds: uuidList(500).min(1),
})

export const RemoveSittingEntriesSchema = z.object({
  sittingId: z.uuid(),
  entryIds: uuidList(2000).min(1),
})

export const SittingPeopleQuerySchema = z.object({
  sittingId: z.uuid(),
  q: z.string().trim().max(100).optional(),
  groupId: z.uuid().optional(),
  courseId: z.uuid().optional(),
  status: z.enum(['active', 'inactive']).optional(),
  page: z.number().int().min(1).optional(),
})

const SittingPairsRefine = (v: { userIds: string[]; subjectIds: string[] }) =>
  new Set(v.userIds.map((u, i) => `${u.toLowerCase()}:${v.subjectIds[i]?.toLowerCase()}`)).size ===
  v.userIds.length

export const AddSittingEntriesSchema = z
  .object({
    sittingId: z.uuid(),
    userIds: z.array(z.uuid()).min(1).max(1000),
    subjectIds: z.array(z.uuid()).min(1).max(1000),
  })
  .refine((v) => v.userIds.length === v.subjectIds.length, 'Arrays must have equal length')
  .refine(SittingPairsRefine, 'Duplicate pairs')

export const AddSittingExamsSchema = z
  .object({
    sittingId: z.uuid(),
    subjectIds: uuidList(200).min(1),
    userIds: uuidList(500).min(1).optional(),
    all: z.literal(true).optional(),
  })
  .refine((v) => (v.userIds === undefined) !== (v.all === undefined), 'Pick userIds or all')

export const IssueSittingCodesSchema = z.object({
  sittingId: z.uuid(),
  userIds: uuidList(500).min(1).optional(),
  entryIds: uuidList(500).min(1).optional(),
})

/**
 * Reasons that the database itself writes to `internal_exam_codes.void_reason`. Other functions
 * read them (`pending_notice_rows` looks for `sitting_cancelled`), so a reason that a person types
 * must not equal one. `void_sitting_code` and `void_internal_exam_code` hold the same list and
 * refuse these with `invalid_input`; `checkSittingCode` checks first in the app.
 */
export const RESERVED_VOID_REASONS = [
  'sitting_closed',
  'sitting_cancelled',
  'entry_removed',
  'reissued_after_expiry',
  'passed_elsewhere',
  'attempt_ended_technical',
] as const

export const VoidSittingCodeSchema = z.object({
  sittingId: z.uuid(),
  codeId: z.uuid(),
  reason: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .refine((r) => !(RESERVED_VOID_REASONS as readonly string[]).includes(r), {
      message: 'reason must not be a system void reason',
    }),
})

export const SubjectEligibilityQuerySchema = z.object({
  sittingId: z.uuid(),
  userIds: uuidList(100).min(1).optional(),
})

export const RosterQuerySchema = z.object({
  sittingId: z.uuid(),
  q: z.string().trim().max(100).optional(),
  page: z.number().int().min(1).optional(),
  show: z.enum(['all', 'needs_code', 'not_emailed', 'has_attempts']).optional(),
})

// --- Admin: Exam Config schemas ---

const ExamConfigDistributionSchema = z.object({
  topicId: z.uuid(),
  subtopicId: z.uuid().nullable().optional(),
  questionCount: z.number().int().positive(),
})

export type ExamConfigDistributionInput = z.infer<typeof ExamConfigDistributionSchema>

export const UpsertExamConfigSchema = z
  .object({
    subjectId: z.uuid(),
    enabled: z.boolean(),
    totalQuestions: z.number().int().positive().max(200),
    timeLimitSeconds: z.number().int().positive().max(14400), // max 4 hours
    passMark: z.number().int().positive().max(100),
    distributions: z.array(ExamConfigDistributionSchema).min(1).max(200),
  })
  .refine(
    (c) => {
      const sum = c.distributions.reduce((acc, d) => acc + d.questionCount, 0)
      return sum === c.totalQuestions
    },
    { message: 'Distribution question counts must sum to total questions' },
  )

export type UpsertExamConfigInput = z.infer<typeof UpsertExamConfigSchema>

export const ToggleExamConfigSchema = z.object({
  subjectId: z.uuid(),
  enabled: z.boolean(),
})

/** Mirrors the `quiz_sessions_end_reason_chk` / `quiz_sessions_end_reason_text_chk` CHECKs (migration 20261130000600). */
export const END_REASONS = ['misconduct', 'technical'] as const
export const END_REASON_TEXT_MAX = 500

export const EndAttemptSchema = z
  .object({
    sessionId: z.uuid(),
    sittingId: z.uuid(),
    reason: z.enum(END_REASONS),
    text: z.string().trim().min(1).max(END_REASON_TEXT_MAX),
  })
  .strict()

export const EXTEND_PRESETS = [300, 600, 900] as const
export const EXTEND_CAP_SECONDS = 1800
export const EXTEND_REASON_MAX = 500

export const ExtendAttemptSchema = z
  .object({
    sessionId: z.uuid(),
    sittingId: z.uuid(),
    seconds: z.literal(EXTEND_PRESETS),
    reason: z.string().trim().min(1).max(EXTEND_REASON_MAX),
  })
  .strict()
