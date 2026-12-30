'use server'

import { createServerSupabaseClient } from '@repo/db/server'
import { revalidatePath } from 'next/cache'
import type { z } from 'zod'
import { SIGN_IN } from '@/app/app/quiz/actions/progress-error-messages'
import type { TimedSaveResult } from '@/lib/action-result'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { isSignInEnded } from '@/lib/auth/sign-in-ended'
import { verifySessionUser } from '@/lib/auth/verify-session-user'
import { NOT_SAVED, OwnIdentitySchema, ownIdentityError } from '@/lib/identity/own-identity'
import { SAVE_FAULT } from '@/lib/save-fault'

/** The columns to write. Only a student writes the own date of birth. */
function ownColumns({ fullName, dateOfBirth }: z.infer<typeof OwnIdentitySchema>, role: string) {
  return {
    ...(fullName === undefined ? {} : { full_name: fullName }),
    ...(role === 'student' && dateOfBirth !== undefined ? { date_of_birth: dateOfBirth } : {}),
  }
}

/** Changes the sent fields of the own identity: the name, and for a student the date of birth. */
export async function updateOwnIdentity(raw: unknown): Promise<TimedSaveResult> {
  const parsed = OwnIdentitySchema.safeParse(raw)
  if (!parsed.success)
    return { success: false, error: parsed.error.issues[0]?.message ?? NOT_SAVED }

  const supabase = await createServerSupabaseClient()
  const user = await verifySessionUser(supabase)
  if (!user) return { success: false, error: SIGN_IN }

  const { data: profile, error: profileError } = await getCallerProfile(user.id)
  if (profileError || !profile) {
    console.error('[updateOwnIdentity] Profile error:', profileError?.message ?? 'no live profile')
    return { success: false, error: isSignInEnded(profileError) ? SIGN_IN : SAVE_FAULT }
  }
  const columns = ownColumns(parsed.data, profile.role)
  if (Object.keys(columns).length === 0) return { success: false, error: NOT_SAVED }

  const { data, error } = await supabase
    .from('users')
    .update(columns)
    .eq('id', user.id)
    .select('id')

  if (error) {
    console.error('[updateOwnIdentity] Update error:', error.message)
    return {
      success: false,
      error: isSignInEnded(error)
        ? SIGN_IN
        : ownIdentityError(error.message, 'You can change this after your exam.'),
    }
  }
  if (!data?.length) {
    console.error('[updateOwnIdentity] Zero rows updated for user:', user.id)
    return { success: false, error: SAVE_FAULT }
  }

  revalidatePath('/app')
  return { success: true, savedAt: Date.now() }
}
