// biome-ignore-all lint/suspicious/noConditionalExpect: place from before R-TEST-07 (#2282)
import { describe, expect, it } from 'vitest'
import {
  CreateStudentSchema,
  DeleteSyllabusItemSchema,
  StartQuizSessionSchema,
  ToggleExamConfigSchema,
  UpdateStudentSchema,
  UpsertExamConfigSchema,
  UpsertQuestionSchema,
  UpsertSubjectSchema,
  UpsertSubtopicSchema,
  UpsertTopicSchema,
} from './schema'

const VALID_UUID = '00000000-0000-4000-a000-000000000001'
const INVALID_UUID = 'not-a-uuid'

describe('StartQuizSessionSchema', () => {
  const valid = {
    mode: 'quick_quiz' as const,
    subjectId: VALID_UUID,
    topicId: VALID_UUID,
    questionIds: [VALID_UUID],
  }

  it('accepts a valid session with all fields', () => {
    expect(StartQuizSessionSchema.safeParse(valid).success).toBe(true)
  })

  it('accepts null subjectId and null topicId', () => {
    expect(
      StartQuizSessionSchema.safeParse({ ...valid, subjectId: null, topicId: null }).success,
    ).toBe(true)
  })

  it('refuses more than 500 question ids', () => {
    const result = StartQuizSessionSchema.safeParse({
      ...valid,
      questionIds: Array.from({ length: 501 }, () => VALID_UUID),
    })
    expect(result.error?.issues ?? []).toContainEqual(
      expect.objectContaining({ code: 'too_big', path: ['questionIds'] }),
    )
  })

  it('accepts 500 question ids', () => {
    const questionIds = Array.from({ length: 500 }, () => VALID_UUID)
    expect(StartQuizSessionSchema.safeParse({ ...valid, questionIds }).success).toBe(true)
  })

  it.each([
    ['empty questionIds', { ...valid, questionIds: [] }],
    ['non-UUID in questionIds', { ...valid, questionIds: [INVALID_UUID] }],
    ['unrecognised mode', { ...valid, mode: 'unknown_mode' }],
  ])('rejects %s', (_, payload) => {
    expect(StartQuizSessionSchema.safeParse(payload).success).toBe(false)
  })
})

describe('UpsertSubjectSchema', () => {
  const valid = { code: 'MET', name: 'Meteorology', short: 'MET', sort_order: 1 }

  it('accepts a valid subject without id (create)', () => {
    expect(UpsertSubjectSchema.safeParse(valid).success).toBe(true)
  })

  it('accepts a valid subject with UUID id (update)', () => {
    expect(UpsertSubjectSchema.safeParse({ ...valid, id: VALID_UUID }).success).toBe(true)
  })

  it.each([
    ['non-UUID id', { ...valid, id: INVALID_UUID }],
    ['empty code', { ...valid, code: '' }],
    ['code exceeding 10 chars', { ...valid, code: 'TOOLONGCODE' }],
  ])('rejects %s', (_, payload) => {
    expect(UpsertSubjectSchema.safeParse(payload).success).toBe(false)
  })
})

describe('UpsertTopicSchema', () => {
  const valid = { subject_id: VALID_UUID, code: '050', name: 'Meteorology' }

  it('accepts a valid topic', () => {
    expect(UpsertTopicSchema.safeParse(valid).success).toBe(true)
  })

  it.each([
    ['non-UUID subject_id', { ...valid, subject_id: INVALID_UUID }],
    ['empty name', { ...valid, name: '' }],
  ])('rejects %s', (_, payload) => {
    expect(UpsertTopicSchema.safeParse(payload).success).toBe(false)
  })
})

describe('UpsertSubtopicSchema', () => {
  const valid = { topic_id: VALID_UUID, code: '050-01', name: 'The Atmosphere' }

  it('accepts a valid subtopic', () => {
    expect(UpsertSubtopicSchema.safeParse(valid).success).toBe(true)
  })

  it.each([
    ['non-UUID topic_id', { ...valid, topic_id: INVALID_UUID }],
    ['code exceeding 30 chars', { ...valid, code: 'A'.repeat(31) }],
  ])('rejects %s', (_, payload) => {
    expect(UpsertSubtopicSchema.safeParse(payload).success).toBe(false)
  })
})

describe('UpsertQuestionSchema', () => {
  const validOptions = [
    { id: 'a', text: 'Opt A' },
    { id: 'b', text: 'Opt B' },
    { id: 'c', text: 'Opt C' },
    { id: 'd', text: 'Opt D' },
  ]

  const valid = {
    subject_id: VALID_UUID,
    topic_id: VALID_UUID,
    subtopic_id: null,
    question_text: 'What is QNH?',
    options: validOptions,
    correct_option_id: 'a',
    explanation_text: 'QNH is the altimeter subscale setting.',
    difficulty: 'medium',
    status: 'active',
  }

  it('accepts a valid question with all required fields', () => {
    expect(UpsertQuestionSchema.safeParse(valid).success).toBe(true)
  })

  it('rejects when correct_option_id is missing', () => {
    const { correct_option_id, ...withoutKey } = valid
    expect(UpsertQuestionSchema.safeParse(withoutKey).success).toBe(false)
  })

  it('rejects when correct_option_id is not a valid option letter', () => {
    expect(UpsertQuestionSchema.safeParse({ ...valid, correct_option_id: 'z' }).success).toBe(false)
  })

  it('rejects when correct_option_id does not match any option id', () => {
    // All option ids are 'a', so a correct_option_id of 'b' matches none.
    const options = validOptions.map((o) => ({ ...o, id: 'a' }))
    expect(
      UpsertQuestionSchema.safeParse({ ...valid, options, correct_option_id: 'b' }).success,
    ).toBe(false)
  })

  it('rejects when duplicate option IDs are supplied', () => {
    const options = [
      { id: 'a', text: 'Opt A' },
      { id: 'a', text: 'Opt B' },
      { id: 'a', text: 'Opt C' },
      { id: 'a', text: 'Opt D' },
    ]
    expect(UpsertQuestionSchema.safeParse({ ...valid, options }).success).toBe(false)
  })

  it('rejects whitespace-only question_text', () => {
    expect(UpsertQuestionSchema.safeParse({ ...valid, question_text: '   ' }).success).toBe(false)
  })

  it('rejects whitespace-only explanation_text', () => {
    expect(UpsertQuestionSchema.safeParse({ ...valid, explanation_text: '   ' }).success).toBe(
      false,
    )
  })

  it('rejects whitespace-only option text', () => {
    const options = validOptions.map((o, i) => (i === 0 ? { ...o, text: '  ' } : o))
    expect(UpsertQuestionSchema.safeParse({ ...valid, options }).success).toBe(false)
  })

  it('trims leading/trailing whitespace from question_text', () => {
    const result = UpsertQuestionSchema.safeParse({ ...valid, question_text: '  QNH  ' })
    expect(result.success).toBe(true)
    if (result.success) expect(result.data.question_text).toBe('QNH')
  })
})

describe('DeleteSyllabusItemSchema', () => {
  it.each(['easa_subjects', 'easa_topics', 'easa_subtopics'] as const)(
    'accepts table %s',
    (table) => {
      expect(DeleteSyllabusItemSchema.safeParse({ id: VALID_UUID, table }).success).toBe(true)
    },
  )

  it.each([
    ['non-UUID id', { id: INVALID_UUID, table: 'easa_subjects' }],
    ['unrecognised table', { id: VALID_UUID, table: 'easa_questions' }],
  ])('rejects %s', (_, payload) => {
    expect(DeleteSyllabusItemSchema.safeParse(payload).success).toBe(false)
  })
})

const VALID_UUID_2 = '00000000-0000-4000-a000-000000000002'

describe('UpsertExamConfigSchema', () => {
  const validDistributions = [
    { topicId: VALID_UUID, subtopicId: null, questionCount: 10 },
    { topicId: VALID_UUID_2, subtopicId: null, questionCount: 10 },
  ]

  const valid = {
    subjectId: VALID_UUID,
    enabled: true,
    totalQuestions: 20,
    timeLimitSeconds: 3600,
    passMark: 75,
    distributions: validDistributions,
  }

  it('accepts a valid exam config where distribution sums equal totalQuestions', () => {
    expect(UpsertExamConfigSchema.safeParse(valid).success).toBe(true)
  })

  it('accepts a single-distribution config where its count equals totalQuestions', () => {
    const payload = {
      ...valid,
      totalQuestions: 15,
      distributions: [{ topicId: VALID_UUID, subtopicId: null, questionCount: 15 }],
    }
    expect(UpsertExamConfigSchema.safeParse(payload).success).toBe(true)
  })

  it('accepts a distribution entry without subtopicId (optional field)', () => {
    const payload = {
      ...valid,
      totalQuestions: 5,
      distributions: [{ topicId: VALID_UUID, questionCount: 5 }],
    }
    expect(UpsertExamConfigSchema.safeParse(payload).success).toBe(true)
  })

  it('accepts enabled set to false', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, enabled: false }).success).toBe(true)
  })

  it('accepts totalQuestions at the boundary value of 200', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 200 }]
    expect(
      UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 200, distributions }).success,
    ).toBe(true)
  })

  it('accepts timeLimitSeconds at the boundary value of 14400', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, timeLimitSeconds: 14400 }).success).toBe(
      true,
    )
  })

  it('accepts passMark at the boundary value of 100', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, passMark: 100 }).success).toBe(true)
  })

  it('rejects when distribution counts sum to less than totalQuestions', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 5 }]
    const result = UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 10, distributions })
    expect(result.success).toBe(false)
  })

  it('rejects when distribution counts sum to more than totalQuestions', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 25 }]
    const result = UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 20, distributions })
    expect(result.success).toBe(false)
  })

  it('rejects an empty distributions array', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, distributions: [] }).success).toBe(false)
  })

  const oneQuestionRows = (count: number) =>
    Array.from({ length: count }, () => ({
      topicId: VALID_UUID,
      subtopicId: null,
      questionCount: 1,
    }))

  it('refuses more than 200 distributions', () => {
    const result = UpsertExamConfigSchema.safeParse({
      ...valid,
      totalQuestions: 200,
      distributions: oneQuestionRows(201),
    })
    expect(result.error?.issues ?? []).toContainEqual(
      expect.objectContaining({ code: 'too_big', path: ['distributions'] }),
    )
  })

  it('accepts 200 distributions', () => {
    const payload = { ...valid, totalQuestions: 200, distributions: oneQuestionRows(200) }
    expect(UpsertExamConfigSchema.safeParse(payload).success).toBe(true)
  })

  it('rejects totalQuestions above 200', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 201 }]
    expect(
      UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 201, distributions }).success,
    ).toBe(false)
  })

  it('rejects totalQuestions of zero', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 0 }]
    expect(
      UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 0, distributions }).success,
    ).toBe(false)
  })

  it('rejects timeLimitSeconds above 14400', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, timeLimitSeconds: 14401 }).success).toBe(
      false,
    )
  })

  it('rejects timeLimitSeconds of zero', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, timeLimitSeconds: 0 }).success).toBe(false)
  })

  it('rejects passMark above 100', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, passMark: 101 }).success).toBe(false)
  })

  it('rejects passMark of zero', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, passMark: 0 }).success).toBe(false)
  })

  it('rejects a non-integer questionCount in a distribution entry', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 10.5 }]
    expect(
      UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 10, distributions }).success,
    ).toBe(false)
  })

  it('rejects a distribution entry with a non-UUID topicId', () => {
    const distributions = [{ topicId: INVALID_UUID, subtopicId: null, questionCount: 20 }]
    expect(UpsertExamConfigSchema.safeParse({ ...valid, distributions }).success).toBe(false)
  })

  it('rejects a non-UUID subjectId', () => {
    expect(UpsertExamConfigSchema.safeParse({ ...valid, subjectId: INVALID_UUID }).success).toBe(
      false,
    )
  })

  it('rejects when totalQuestions is a fractional number', () => {
    const distributions = [{ topicId: VALID_UUID, subtopicId: null, questionCount: 10 }]
    expect(
      UpsertExamConfigSchema.safeParse({ ...valid, totalQuestions: 10.5, distributions }).success,
    ).toBe(false)
  })
})

describe('ToggleExamConfigSchema', () => {
  it('accepts a valid subjectId with enabled true', () => {
    expect(ToggleExamConfigSchema.safeParse({ subjectId: VALID_UUID, enabled: true }).success).toBe(
      true,
    )
  })

  it('accepts a valid subjectId with enabled false', () => {
    expect(
      ToggleExamConfigSchema.safeParse({ subjectId: VALID_UUID, enabled: false }).success,
    ).toBe(true)
  })

  it('rejects a non-UUID subjectId', () => {
    expect(
      ToggleExamConfigSchema.safeParse({ subjectId: INVALID_UUID, enabled: true }).success,
    ).toBe(false)
  })

  it('rejects a missing subjectId', () => {
    expect(ToggleExamConfigSchema.safeParse({ enabled: true }).success).toBe(false)
  })

  it('rejects a missing enabled field', () => {
    expect(ToggleExamConfigSchema.safeParse({ subjectId: VALID_UUID }).success).toBe(false)
  })

  it('rejects a non-boolean enabled value', () => {
    expect(ToggleExamConfigSchema.safeParse({ subjectId: VALID_UUID, enabled: 1 }).success).toBe(
      false,
    )
  })
})

describe('CreateStudentSchema course_ids', () => {
  const base = {
    email: 'a@example.com',
    full_name: 'Jane',
    role: 'student' as const,
    date_of_birth: '1990-05-04',
  }

  it('defaults course_ids to an empty array when omitted', () => {
    const r = CreateStudentSchema.safeParse(base)
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.course_ids).toEqual([])
  })

  it('accepts an array of UUIDs', () => {
    expect(CreateStudentSchema.safeParse({ ...base, course_ids: [VALID_UUID] }).success).toBe(true)
  })

  it('rejects a non-UUID course id', () => {
    expect(CreateStudentSchema.safeParse({ ...base, course_ids: [INVALID_UUID] }).success).toBe(
      false,
    )
  })

  it('rejects more than 20 course ids', () => {
    const ids = Array.from({ length: 21 }, () => VALID_UUID)
    expect(CreateStudentSchema.safeParse({ ...base, course_ids: ids }).success).toBe(false)
  })
})

describe('UpdateStudentSchema course_ids', () => {
  const base = { id: VALID_UUID, full_name: 'Jane', role: 'student' as const }

  it('leaves course_ids undefined when omitted (no default)', () => {
    const r = UpdateStudentSchema.safeParse(base)
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.course_ids).toBeUndefined()
  })

  it('accepts an empty course_ids array', () => {
    const r = UpdateStudentSchema.safeParse({ ...base, course_ids: [] })
    expect(r.success).toBe(true)
    if (r.success) expect(r.data.course_ids).toEqual([])
  })

  it('rejects a non-UUID course id', () => {
    expect(UpdateStudentSchema.safeParse({ ...base, course_ids: [INVALID_UUID] }).success).toBe(
      false,
    )
  })

  it('rejects more than 20 course ids', () => {
    const ids = Array.from({ length: 21 }, () => VALID_UUID)
    expect(UpdateStudentSchema.safeParse({ ...base, course_ids: ids }).success).toBe(false)
  })
})

describe('the name in a student form', () => {
  const update = { id: VALID_UUID, role: 'student' as const }

  it('accepts an update without a name', () => {
    expect(UpdateStudentSchema.safeParse(update).success).toBe(true)
  })

  it.each([
    ['a blank name', '   '],
    ['a name of 201 characters', 'a'.repeat(201)],
  ])('refuses an update with %s', (_what, fullName) => {
    const permitted = UpdateStudentSchema.safeParse({ ...update, full_name: 'a'.repeat(200) })
    expect(permitted.success).toBe(true)

    expect(UpdateStudentSchema.safeParse({ ...update, full_name: fullName }).success).toBe(false)
  })

  it('refuses a new student without a name', () => {
    const create = { email: 'a@example.com', role: 'student', date_of_birth: '1990-05-04' }
    expect(CreateStudentSchema.safeParse({ ...create, full_name: 'Jane' }).success).toBe(true)

    expect(CreateStudentSchema.safeParse(create).success).toBe(false)
  })
})

describe('the e-mail address of a new student', () => {
  const create = { full_name: 'Jane', role: 'student' as const, date_of_birth: '1990-05-04' }
  // '@example.com' is 12 characters.
  const addressOf254 = `${'a'.repeat(242)}@example.com`
  const addressOf255 = `${'a'.repeat(243)}@example.com`

  it('accepts 254 characters and refuses 255', () => {
    expect(CreateStudentSchema.safeParse({ ...create, email: addressOf254 }).success).toBe(true)

    const result = CreateStudentSchema.safeParse({ ...create, email: addressOf255 })

    expect(result.error?.issues ?? []).toContainEqual(
      expect.objectContaining({ code: 'too_big', path: ['email'] }),
    )
  })
})
