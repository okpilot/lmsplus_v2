import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { getCallerProfile } from './get-caller-profile'

export type StaffRole = 'admin' | 'instructor'

type StaffAuth = {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>
  userId: string
  organizationId: string
  role: StaffRole
}

function isStaffRole(role: string | undefined): role is StaffRole {
  return role === 'admin' || role === 'instructor'
}

/**
 * Resolve the calling admin or instructor, or redirect. UI redirect only: the
 * invigilation RPCs enforce staff access themselves (`sitting_staff_guard`).
 * `cache()` memoizes per RSC render; Server Actions must not rely on it.
 * `require-staff-cache.test.ts` pins the wrap.
 */
export const requireStaff = cache(async (): Promise<StaffAuth> => {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) redirect('/')

  const { data: profile, error: profileError } = await getCallerProfile(user.id)

  if (profileError) {
    console.error('[requireStaff] Profile query error:', profileError.message)
    throw new Error('Service error: could not verify staff role')
  }

  if (!isStaffRole(profile?.role)) redirect('/app/dashboard')

  return {
    supabase,
    userId: user.id,
    organizationId: profile.organization_id,
    role: profile.role,
  }
})
