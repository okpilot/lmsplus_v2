import { isDateOfBirth } from '@repo/db/schema'
import { sameIdSet } from '../_utils/same-id-set'
import type { StudentRow } from '../types'

export type StudentFormValues = {
  email: string
  fullName: string
  role: string
  courseIds: string[]
  dateOfBirth: string
  /** True after a change in the date field. An edit sends the date only then. */
  dateOfBirthEdited?: boolean
}

/**
 * The last known values in the database. A sent value is not known until a success answer: a failed
 * save can have stored it. Each later save then sends it again.
 */
export type StudentBaseline = {
  fullName: string | undefined
  dateOfBirth: string | undefined
  courseIds: readonly string[] | undefined
}

type PayloadInput = StudentFormValues & {
  student: StudentRow | undefined
  /** Default: the values of the row. */
  baseline?: StudentBaseline
}

type ResolvedInput = PayloadInput & { baseline: StudentBaseline }

export function baselineOf(student: StudentRow | undefined): StudentBaseline {
  return {
    fullName: student?.full_name?.trim() || undefined,
    dateOfBirth: student?.date_of_birth ?? '',
    courseIds: student?.course_ids,
  }
}

/** The baseline after a send: the values in the payload are not known any more. */
export function baselineAfterSend(
  known: StudentBaseline,
  payload: ReturnType<typeof buildStudentPayload>,
): StudentBaseline {
  return {
    fullName: payload.full_name === undefined ? known.fullName : undefined,
    dateOfBirth: payload.date_of_birth === undefined ? known.dateOfBirth : undefined,
    courseIds: payload.course_ids === undefined ? known.courseIds : undefined,
  }
}

/**
 * The date is entered for a student only. A person who becomes a student in this edit types it at the
 * next login: the database takes a date only for a stored student.
 */
export function hasDateOfBirthField(student: StudentRow | undefined, role: string): boolean {
  return role === 'student' && (!student || student.role === 'student')
}

/** An empty date is left out only where none is needed; elsewhere it stays and blocks the submit. */
function dateOfBirthPayload(input: ResolvedInput): string | undefined {
  const { student, role, dateOfBirth, dateOfBirthEdited, baseline } = input
  if (!hasDateOfBirthField(student, role)) return undefined
  if (student && !dateOfBirthEdited) return undefined
  if (student && dateOfBirth === baseline.dateOfBirth) return undefined
  return dateOfBirth
}

/** An edit without a change of the name sends none, so that a newer name in the database stays. */
function fullNamePayload({ fullName, baseline }: ResolvedInput): string | undefined {
  return fullName.trim() === baseline.fullName ? undefined : fullName
}

export function buildStudentPayload(input: PayloadInput) {
  const { student, email, role, courseIds, baseline = baselineOf(student) } = input
  const resolved = { ...input, baseline }
  const shared = {
    full_name: fullNamePayload(resolved),
    role,
    date_of_birth: dateOfBirthPayload(resolved),
  }
  if (student) {
    const sameCourses = baseline.courseIds && sameIdSet(courseIds, baseline.courseIds)
    return { ...shared, id: student.id, course_ids: sameCourses ? undefined : courseIds }
  }
  return { ...shared, email, course_ids: courseIds }
}

/** `today` is the day of the server; null while it is not known. */
export function canSubmitStudent(
  payload: ReturnType<typeof buildStudentPayload>,
  isEdit: boolean,
  today: string | null,
): boolean {
  if (payload.full_name?.trim() === '') return false
  const date = payload.date_of_birth
  if (date !== undefined && !isDateOfBirth(date, today)) return false
  if (isEdit) return true
  return 'email' in payload && payload.email.trim() !== ''
}

/** Why the submit button is not available. */
export function submitHint(isEdit: boolean, needsDate: boolean): string {
  const fields = isEdit ? 'the full name' : 'the email and the full name'
  const date = needsDate ? ', and a date of birth from 1 January 1900 to today' : ''
  return `Not available: fill in ${fields}${date}.`
}
