import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StudentRow } from '../types'
import {
  buildStudentPayload,
  canSubmitStudent,
  hasDateOfBirthField,
  submitHint,
} from './student-form-payload'

const COURSE_A = '00000000-0000-4000-a000-0000000000a1'
const COURSE_B = '00000000-0000-4000-a000-0000000000b2'
const DATE = '1990-05-04'

const STUDENT = {
  id: '00000000-0000-4000-a000-000000000001',
  email: 'alice@example.com',
  full_name: 'Alice',
  role: 'student',
  date_of_birth: DATE,
  course_ids: [COURSE_A, COURSE_B],
} as StudentRow
const NO_DATE = { ...STUDENT, date_of_birth: null }
const INSTRUCTOR = { ...NO_DATE, role: 'instructor' as const }

type Input = Parameters<typeof buildStudentPayload>[0]

const create = (over: Partial<Input> = {}) =>
  buildStudentPayload({
    student: undefined,
    email: 'new@example.com',
    fullName: 'New',
    role: 'student',
    courseIds: [COURSE_A],
    dateOfBirth: DATE,
    ...over,
  })
const edit = (over: Partial<Input> = {}) =>
  buildStudentPayload({
    student: STUDENT,
    email: STUDENT.email,
    fullName: 'Alice B',
    role: 'student',
    courseIds: [COURSE_B, COURSE_A],
    dateOfBirth: DATE,
    ...over,
  })

describe('buildStudentPayload', () => {
  it('builds the create payload from the form fields', () => {
    expect(create()).toEqual({
      email: 'new@example.com',
      full_name: 'New',
      role: 'student',
      date_of_birth: DATE,
      course_ids: [COURSE_A],
    })
  })

  it('sends no date for a new instructor, also when one was typed before the role changed', () => {
    expect(create({ role: 'instructor' }).date_of_birth).toBeUndefined()
  })

  it('builds the update payload with course_ids undefined when the course set is unchanged', () => {
    expect(edit()).toEqual({
      id: STUDENT.id,
      full_name: 'Alice B',
      role: 'student',
    })
    expect(edit().course_ids).toBeUndefined()
  })

  it('builds the update payload with course_ids when the course set changed', () => {
    expect(edit({ courseIds: [COURSE_A] }).course_ids).toEqual([COURSE_A])
  })

  it('sends no date for a student who has none and gets none', () => {
    expect(edit({ student: NO_DATE, dateOfBirth: '' }).date_of_birth).toBeUndefined()
  })

  it('sends no date when the edit changes the role', () => {
    expect(edit({ role: 'instructor' }).date_of_birth).toBeUndefined()
    expect(edit({ student: INSTRUCTOR }).date_of_birth).toBeUndefined()
  })
})

describe('hasDateOfBirthField', () => {
  it.each([
    ['a new student', undefined, 'student', true],
    ['a new instructor', undefined, 'instructor', false],
    ['a stored student', STUDENT, 'student', true],
    ['a student who becomes an instructor', STUDENT, 'instructor', false],
    ['an instructor who becomes a student', INSTRUCTOR, 'student', false],
  ])('answers for %s', (_who, student, role, expected) => {
    expect(hasDateOfBirthField(student, role)).toBe(expected)
  })
})

describe('canSubmitStudent', () => {
  // The day of the server. The browser's clock is one day ahead.
  const TODAY = '2026-10-01'
  const tomorrow = '2026-10-02'

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-10-02T12:00:00Z'), toFake: ['Date'] })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['an empty email', { email: '' }],
    ['an empty full name', { fullName: '' }],
    ['no date of birth', { dateOfBirth: '' }],
    ['a date before 1900', { dateOfBirth: '1899-12-31' }],
    ['a date after today', { dateOfBirth: tomorrow }],
  ])('rejects create with %s', (_what, over) => {
    expect(canSubmitStudent(create(over), false, TODAY)).toBe(false)
  })

  it("accepts the server's today", () => {
    expect(canSubmitStudent(create({ dateOfBirth: TODAY }), false, TODAY)).toBe(true)
  })

  it('leaves the upper limit to the server while its day is unknown', () => {
    expect(canSubmitStudent(create({ dateOfBirth: '2026-10-03' }), false, null)).toBe(true)
    expect(canSubmitStudent(create({ dateOfBirth: '1899-12-31' }), false, null)).toBe(false)
  })

  it('accepts create with an email, a name and a date', () => {
    expect(canSubmitStudent(create(), false, TODAY)).toBe(true)
  })

  it('accepts a new instructor without a date', () => {
    expect(canSubmitStudent(create({ role: 'instructor', dateOfBirth: '' }), false, TODAY)).toBe(
      true,
    )
  })

  it('rejects edit with a cleared full name', () => {
    expect(canSubmitStudent(edit({ fullName: '' }), true, TODAY)).toBe(false)
  })

  it('rejects edit with a cleared stored date', () => {
    expect(canSubmitStudent(edit({ dateOfBirth: '', dateOfBirthEdited: true }), true, TODAY)).toBe(
      false,
    )
  })

  it('accepts edit with a name, and with no date for a student who has none', () => {
    expect(canSubmitStudent(edit(), true, TODAY)).toBe(true)
    expect(canSubmitStudent(edit({ student: NO_DATE, dateOfBirth: '' }), true, TODAY)).toBe(true)
  })
})

describe('submitHint', () => {
  it('names the fields that the form needs', () => {
    expect(submitHint(false, true)).toBe(
      'Not available: fill in the email and the full name, and a date of birth from 1 January 1900 to today.',
    )
    expect(submitHint(true, false)).toBe('Not available: fill in the full name.')
  })
})

// An edit writes only what staff changed, so that a newer value of the row stays.
describe('an edit from the loaded row', () => {
  it('leaves an unchanged name out of the edit, and the edit can be saved', () => {
    const payload = edit({ fullName: 'Alice' })

    expect(payload.full_name).toBeUndefined()
    expect(canSubmitStudent(payload, true, null)).toBe(true)
  })

  it.each([
    ['typed in the form', 'Alice', 'Alice '],
    ['stored in the row', 'Alice ', 'Alice'],
  ])('counts one added space %s as no change of the name', (_where, storedName, typed) => {
    const student = { ...STUDENT, full_name: storedName }

    expect(edit({ student, fullName: typed }).full_name).toBeUndefined()
  })

  it.each([
    ['no name', null],
    ['a blank name', '   '],
  ])('sends the typed name for a row with %s, and blocks an empty one', (_what, storedName) => {
    const student = { ...STUDENT, full_name: storedName } as StudentRow

    expect(edit({ student, fullName: 'Typed' }).full_name).toBe('Typed')
    expect(canSubmitStudent(edit({ student, fullName: '' }), true, null)).toBe(false)
  })

  it('leaves out a date that was changed and then changed back', () => {
    const payload = edit({ dateOfBirth: DATE, dateOfBirthEdited: true })

    expect(payload.date_of_birth).toBeUndefined()
  })
})
