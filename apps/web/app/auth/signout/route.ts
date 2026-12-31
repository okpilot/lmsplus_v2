import { createServerSupabaseClient } from '@repo/db/server'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { isPasswordSignIn } from '@/lib/auth/is-password-sign-in'
import { isRecoverySignIn } from '@/lib/auth/is-recovery-sign-in'
import { isSignInEnded } from '@/lib/auth/sign-in-ended'
import { readVerifiedClaims, verifySessionUser } from '@/lib/auth/verify-session-user'

function redirectTo(request: NextRequest, path: string, error?: string) {
  const url = new URL(path, request.url)
  if (error) url.searchParams.set('error', error)
  const response = NextResponse.redirect(url)
  response.headers.set('Cache-Control', 'no-store')
  return response
}

async function signOutThisDevice(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>) {
  const { error } = await supabase.auth.signOut({ scope: 'local' })
  if (error) console.error('[auth/signout] signOut failed:', error.message)
}

/**
 * Signs out, on this device, a caller with an ended sign-in, or with a sign-in that is
 * neither a password sign-in nor a recent code sign-in. No other caller is signed out.
 */
export async function GET(request: NextRequest) {
  const supabase = await createServerSupabaseClient()
  const sessionUser = await verifySessionUser(supabase)
  if (!sessionUser) {
    const claims = await readVerifiedClaims(supabase)
    if (!claims || isPasswordSignIn(claims) || isRecoverySignIn(claims)) {
      return redirectTo(request, '/')
    }
    await signOutThisDevice(supabase)
    return redirectTo(request, '/', 'reset_expired')
  }

  const { error } = await getCallerProfile(sessionUser.id)
  if (!error) return redirectTo(request, '/app/dashboard')
  if (!isSignInEnded(error)) {
    console.error('[auth/signout] profile lookup failed:', error.message)
    return redirectTo(request, '/', 'profile_lookup_failed')
  }

  await signOutThisDevice(supabase)
  return redirectTo(request, '/')
}
