import { DateOfBirthSchema } from '@repo/db/schema'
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

type PayloadInput = StudentFormValues & { student: StudentRow | undefined }

/**
 * The date is entered for a student only. A person who becomes a student in this edit types it at the
 * next login: the database takes a date only for a stored student.
 */
export function hasDateOfBirthField(student: StudentRow | undefined, role: string): boolean {
  return role === 'student' && (!student || student.role === 'student')
}

/** An empty date is left out only where none is needed; elsewhere it stays and blocks the submit. */
function dateOfBirthPayload(input: PayloadInput): string | undefined {
  const { student, role, dateOfBirth, dateOfBirthEdited } = input
  if (!hasDateOfBirthField(student, role)) return undefined
  if (student && !dateOfBirthEdited) return undefined
  if (student && !student.date_of_birth && dateOfBirth === '') return undefined
  return dateOfBirth
}

export function buildStudentPayload(input: PayloadInput) {
  const { student, email, fullName, role, courseIds } = input
  const shared = { full_name: fullName, role, date_of_birth: dateOfBirthPayload(input) }
  if (student) {
    return {
      ...shared,
      id: student.id,
      course_ids: sameIdSet(courseIds, student.course_ids) ? undefined : courseIds,
    }
  }
  return { ...shared, email, course_ids: courseIds }
}

export function canSubmitStudent(
  payload: ReturnType<typeof buildStudentPayload>,
  isEdit: boolean,
): boolean {
  if (payload.full_name.trim() === '') return false
  const date = payload.date_of_birth
  if (date !== undefined && !DateOfBirthSchema.safeParse(date).success) return false
  if (isEdit) return true
  return 'email' in payload && payload.email.trim() !== ''
}

/** Why the submit button is not available. */
export function submitHint(isEdit: boolean, needsDate: boolean): string {
  const fields = isEdit ? 'the full name' : 'the email and the full name'
  const date = needsDate ? ', and a date of birth from 1 January 1900 to today' : ''
  return `Not available: fill in ${fields}${date}.`
}
