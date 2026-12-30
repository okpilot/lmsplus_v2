import { describe, expect, it, vi } from 'vitest'
import * as schema from './schema'
import { CreateStudentSchema, UpdateStudentSchema } from './schema'

// #2319: the date of birth of a new student.

const student = {
  email: 'new@example.com',
  full_name: 'New Student',
  role: 'student',
  date_of_birth: '1990-05-04',
}

const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)

describe('date of birth on create', () => {
  it.each([
    ['a date after today', tomorrow],
    ['a date before 1900', '1899-12-31'],
    ['an empty date', null],
    ['an empty text', ''],
    ['a date that is no calendar day', '1990-02-30'],
  ])('refuses %s', (_label, date) => {
    const permitted = CreateStudentSchema.safeParse(student)
    expect(permitted.data).toMatchObject({ date_of_birth: '1990-05-04' })

    const result = CreateStudentSchema.safeParse({ ...student, date_of_birth: date })

    expect(result.error?.issues.map((issue) => issue.path[0])).toContain('date_of_birth')
  })

  it('refuses a date for an instructor', () => {
    const instructor = { ...student, role: 'instructor' }
    const permitted = CreateStudentSchema.safeParse({ ...instructor, date_of_birth: undefined })
    expect(permitted.success).toBe(true)

    const result = CreateStudentSchema.safeParse(instructor)

    expect(result.error?.issues.map((issue) => issue.path[0])).toContain('date_of_birth')
  })

  it('accepts the first day of 1900', () => {
    const result = CreateStudentSchema.safeParse({ ...student, date_of_birth: '1900-01-01' })

    expect(result.data).toMatchObject({ date_of_birth: '1900-01-01' })
  })

  it('accepts today in UTC', () => {
    vi.useFakeTimers({ now: new Date('2026-12-23T23:30:00Z') })

    const result = CreateStudentSchema.safeParse({ ...student, date_of_birth: '2026-12-23' })
    vi.useRealTimers()

    expect(result.data).toMatchObject({ date_of_birth: '2026-12-23' })
  })
})

describe('date of birth on edit', () => {
  const edit = { id: '00000000-0000-4000-a000-000000000001', date_of_birth: '1990-05-04' }

  it('accepts a date for a student and refuses it for staff', () => {
    expect(UpdateStudentSchema.safeParse({ ...edit, role: 'student' }).success).toBe(true)
    const late = { ...edit, role: 'student', date_of_birth: tomorrow }
    expect(UpdateStudentSchema.safeParse(late).success).toBe(false)

    for (const role of ['instructor', 'admin']) {
      const staff = { ...edit, role, date_of_birth: undefined }
      expect(UpdateStudentSchema.safeParse(staff).success).toBe(true)
      const result = UpdateStudentSchema.safeParse({ ...edit, role })
      expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(['date_of_birth'])
    }
  })
})

describe('the rule for a date of birth against a given day', () => {
  it.each([
    ['the first day of 1900', '1900-01-01', '2026-10-01', true],
    ['the last day of 1899', '1899-12-31', '2026-10-01', false],
    ['the given day', '2026-10-01', '2026-10-01', true],
    ['the day after the given day', '2026-10-02', '2026-10-01', false],
    ['a late date while the day is unknown', '2999-01-01', null, true],
    ['a date before 1900 while the day is unknown', '1899-12-31', null, false],
    ['an empty text while the day is unknown', '', null, false],
    ['a text that is no date while the day is unknown', 'yesterday', null, false],
    ['no calendar day while the day is unknown', '1990-02-30', null, false],
  ])('judges %s', (_what, date, today, expected) => {
    expect(schema.isDateOfBirth).toBeTypeOf('function')
    expect(schema.isDateOfBirth(date, today)).toBe(expected)
  })
})
