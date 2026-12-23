import { DateOfBirthSchema } from '@repo/db/schema'
import { z } from 'zod'
import { matchRpcError } from '@/lib/rpc-error-match'

export const FullNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(200, 'Name is too long')

export const OwnIdentitySchema = z.object({
  fullName: FullNameSchema,
  dateOfBirth: DateOfBirthSchema.optional(),
})

export const DATE_OF_BIRTH_REQUIRED = 'Enter your date of birth.'
export const NOT_SAVED = 'Your changes were not saved. Check them and try again.'

/** User text for a refused update of the own `users` row. `duringExam` names what waits for the exam. */
export function ownIdentityError(message: string, duringExam: string): string {
  return matchRpcError(message, { live_exam_in_progress: duringExam }) ?? NOT_SAVED
}
