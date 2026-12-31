import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { getCallerProfile } from './get-caller-profile'
import { redirectIfSignInEnded } from './sign-in-ended'
import { verifySessionUser } from './verify-session-user'

type AdminAuth = {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>
  userId: string
  organizationId: string
}

/**
 * The calling admin's identity, organisation and Supabase client, or a redirect.
 *
 * `cache()` runs the body once per render, for the layout, the page and their children. It saves
 * repeated work, not requests: Next.js already merges equal GET requests in one render. React
 * clears the memo for each server request (https://react.dev/reference/react/cache).
 * A Server Action must not rely on it: each admin action calls `requireAdmin()` itself.
 * `require-admin-cache.test.ts` pins the `cache()` wrap.
 */
export const requireAdmin = cache(async (): Promise<AdminAuth> => {
  const supabase = await createServerSupabaseClient()
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user || !(await verifySessionUser(supabase))) {
    // `/` is the login page.
    redirect('/')
  }

  const { data: profile, error: profileError } = await getCallerProfile(user.id)

  redirectIfSignInEnded(profileError)
  if (profileError) {
    console.error('[requireAdmin] Profile query error:', profileError.message)
    throw new Error('Service error: could not verify admin role')
  }

  if (profile?.role !== 'admin') {
    redirect('/app/dashboard')
  }

  return { supabase, userId: user.id, organizationId: profile.organization_id }
})
