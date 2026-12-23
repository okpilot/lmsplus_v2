'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { revalidatePath } from 'next/cache'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import type { ActionResult } from '@/lib/action-result'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import {
  DATE_OF_BIRTH_REQUIRED,
  NOT_SAVED,
  OwnIdentitySchema,
  ownIdentityError,
} from '@/lib/identity/own-identity'

/** Changes the own name, and for a student the own date of birth. */
export async function updateOwnIdentity(raw: unknown): Promise<ActionResult> {
  const parsed = OwnIdentitySchema.safeParse(raw)
  if (!parsed.success)
    return { success: false, error: parsed.error.issues[0]?.message ?? NOT_SAVED }
  const { fullName, dateOfBirth } = parsed.data

  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: false, error: SIGN_IN }

  const { data: profile, error: profileError } = await getCallerProfile(user.id)
  if (profileError || !profile) {
    console.error('[updateOwnIdentity] Profile error:', profileError?.message ?? 'no live profile')
    return { success: false, error: NOT_SAVED }
  }
  const isStudent = profile.role === 'student'
  if (isStudent && !dateOfBirth) return { success: false, error: DATE_OF_BIRTH_REQUIRED }

  const { data, error } = await supabase
    .from('users')
    .update({ full_name: fullName, ...(isStudent ? { date_of_birth: dateOfBirth } : {}) })
    .eq('id', user.id)
    .select('id')

  if (error) {
    console.error('[updateOwnIdentity] Update error:', error.message)
    return {
      success: false,
      error: ownIdentityError(error.message, 'You can change this after your exam.'),
    }
  }
  if (!data?.length) {
    console.error('[updateOwnIdentity] Zero rows updated for user:', user.id)
    return { success: false, error: NOT_SAVED }
  }

  revalidatePath('/app')
  return { success: true }
}
