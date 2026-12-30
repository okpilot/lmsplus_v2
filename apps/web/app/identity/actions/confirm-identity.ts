'use server'

import { DateOfBirthSchema } from '@repo/db/schema'
import { createServerSupabaseClient } from '@repo/db/server'
import { z } from 'zod'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import type { TimedSaveResult } from '@/lib/action-result'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { checkConsentStatus } from '@/lib/consent/check-consent'
import { FullNameSchema, NOT_SAVED, ownIdentityError } from '@/lib/identity/own-identity'
import { SAVE_FAULT } from '@/lib/save-fault'

const ConfirmIdentitySchema = z.object({
  dateOfBirth: DateOfBirthSchema,
  fullName: FullNameSchema.optional(),
})

const CONSENT_FIRST =
  'Accept the terms and the privacy notice first. Reload this page to open them.'

type NameUpdate = { ok: true; update: { full_name?: string } } | { ok: false; error: string }

/** A typed name is always written. Without one, a stored name is needed. */
async function nameUpdate(userId: string, typed: string | undefined): Promise<NameUpdate> {
  if (typed) return { ok: true, update: { full_name: typed } }
  const { data, error } = await getCallerProfile(userId)
  if (error || !data) {
    console.error('[confirmIdentity] Profile error:', error?.message ?? 'no live profile')
    return { ok: false, error: SAVE_FAULT }
  }
  return data.full_name?.trim()
    ? { ok: true, update: {} }
    : { ok: false, error: 'Name is required' }
}

/**
 * Stores the date of birth that the student typed; the database stamps the confirmation.
 * No `revalidatePath`: it renders `/identity` again, which redirects before the form can compare.
 */
export async function confirmIdentity(raw: unknown): Promise<TimedSaveResult> {
  const parsed = ConfirmIdentitySchema.safeParse(raw)
  if (!parsed.success)
    return { success: false, error: parsed.error.issues[0]?.message ?? NOT_SAVED }

  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: false, error: SIGN_IN }
  if ((await checkConsentStatus(supabase)) === 'required') {
    return { success: false, error: CONSENT_FIRST }
  }
  const name = await nameUpdate(user.id, parsed.data.fullName)
  if (!name.ok) return { success: false, error: name.error }

  const { data, error } = await supabase
    .from('users')
    .update({ ...name.update, date_of_birth: parsed.data.dateOfBirth })
    .eq('id', user.id)
    .select('id')
  if (error) {
    console.error('[confirmIdentity] Update error:', error.message)
    return {
      success: false,
      error: ownIdentityError(error.message, 'You can do this after your exam.'),
    }
  }
  if (!data?.length) {
    console.error('[confirmIdentity] Zero rows updated for user:', user.id)
    return { success: false, error: SAVE_FAULT }
  }

  return { success: true, savedAt: Date.now() }
}
