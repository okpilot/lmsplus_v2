import { createServerSupabaseClient } from '@repo/db/server'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { isSignInEnded } from '@/lib/auth/sign-in-ended'

// biome-ignore lint/complexity/noExcessiveLinesPerFunction: pre-existing; split when next edited (#1619)
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const redirectTo = new URL('/', request.url)

  if (!code) {
    redirectTo.searchParams.set('error', 'missing_code')
    return NextResponse.redirect(redirectTo)
  }

  const supabase = await createServerSupabaseClient()
  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    redirectTo.searchParams.set('error', 'invalid_code')
    return NextResponse.redirect(redirectTo)
  }

  // Verify this user has a record in our users table (pre-created by admin)
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser()

  if (authError || !user) {
    await supabase.auth.signOut()
    redirectTo.searchParams.set('error', 'auth_failed')
    return NextResponse.redirect(redirectTo)
  }

  const { error: profileError } = await supabase
    .from('users')
    .select('id')
    .eq('id', user.id)
    .single()

  if (isSignInEnded(profileError)) {
    // Not /auth/signout: that address needs a password sign-in.
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' })
    if (signOutError) console.error('[auth/callback] Sign-out failed:', signOutError.message)
    return NextResponse.redirect(redirectTo)
  }
  if (profileError) {
    console.error('[auth/callback] Profile lookup failed:', profileError.message)
    await supabase.auth.signOut()
    redirectTo.searchParams.set('error', 'profile_lookup_failed')
    return NextResponse.redirect(redirectTo)
  }

  // Support recovery flow: if `next` points to an allowed path, redirect there
  const ALLOWED_NEXT_PATHS = ['/auth/reset-password']
  const rawNext = searchParams.get('next') ?? ''
  let extractedNext = rawNext
  if (rawNext.startsWith('http')) {
    try {
      extractedNext = new URL(rawNext).pathname
    } catch {
      extractedNext = ''
    }
  }
  const isSafePath = extractedNext.startsWith('/') && !extractedNext.startsWith('//')
  const isRecoveryRedirect = isSafePath && ALLOWED_NEXT_PATHS.includes(extractedNext)

  if (isRecoveryRedirect) {
    redirectTo.pathname = extractedNext
  } else {
    redirectTo.pathname = '/app/dashboard'
  }

  return NextResponse.redirect(redirectTo)
}
