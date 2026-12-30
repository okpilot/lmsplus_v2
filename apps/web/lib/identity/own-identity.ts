import { DATE_OF_BIRTH_RULE, DateOfBirthSchema, isDateOfBirth } from '@repo/db/schema'
import { z } from 'zod'
import { matchRpcError } from '@/lib/rpc-error-match'
import { SAVE_FAULT } from '@/lib/save-fault'

export const DATE_OF_BIRTH_REQUIRED = 'Enter your date of birth.'
export const NOT_SAVED = 'Your changes were not saved. Check them and try again.'

export const FullNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required')
  .max(200, 'Name is too long')

/** The changed fields of the own identity: at least one. */
const ownIdentity = (dateOfBirth: z.ZodType<string>) =>
  z
    .object({ fullName: FullNameSchema.optional(), dateOfBirth: dateOfBirth.optional() })
    .refine((own) => own.fullName !== undefined || own.dateOfBirth !== undefined, {
      message: NOT_SAVED,
    })

export const OwnIdentitySchema = ownIdentity(DateOfBirthSchema)

/** The same for the form; `today` is the day of the server, null while it is not known. */
export const ownIdentityFormSchema = (today: string | null) =>
  ownIdentity(z.string().refine((date) => isDateOfBirth(date, today), DATE_OF_BIRTH_RULE))

/** User text for a failed update of the own `users` row. `duringExam` names what waits for the exam. */
export function ownIdentityError(message: string, duringExam: string): string {
  const refusals = { live_exam_in_progress: duringExam, invalid_input: NOT_SAVED }
  return matchRpcError(message, refusals) ?? SAVE_FAULT
}
