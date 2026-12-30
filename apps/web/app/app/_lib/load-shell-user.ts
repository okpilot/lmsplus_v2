import { headers } from 'next/headers'
import { redirect, unstable_rethrow } from 'next/navigation'
import { type CallerProfile, getCallerProfile } from '@/lib/auth/get-caller-profile'
import { readIdentityStep } from '@/lib/auth/identity-step'
import { pathWithNext, safeNextPath } from '@/lib/auth/safe-next-path'
import { redirectIfSignInEnded } from '@/lib/auth/sign-in-ended'
import type { SessionUser } from '@/lib/auth/verify-session-user'
import { isLiveSessionPath, REQUEST_PATH_HEADER } from '@/lib/live-session-path'
import { getMyCourses } from '@/lib/queries/my-courses'
import type { ShellUser } from './shell-user'

/**
 * Name/role for the app shell. Never resolves null. A missing profile row (deactivated caller)
 * or an ended sign-in redirects to /auth/signout; a student who has to confirm name and date of birth goes to
 * /identity with the requested path in `next`, but not from the page of a running quiz or exam. Rejects only with a Next control-flow error: any other failure logs and resolves a fallback (session email or 'Student', role 'student'). Role is UI-only — access
 * control lives in the admin layout and requireAdmin().
 */
export async function loadShellUser(user: SessionUser): Promise<ShellUser> {
  const fallback: ShellUser = { displayName: user.email ?? 'Student', userRole: 'student' }
  try {
    const { data: profile, error: profileError } = await getCallerProfile(user.id)
    redirectIfSignInEnded(profileError)
    if (profileError) console.error('[loadShellUser] profile lookup error:', profileError.message)
    if (!profileError && !profile) redirect('/auth/signout?reason=inactive')

    if (profile && (await needsIdentityStep(profile))) {
      redirect(pathWithNext('/identity', safeNextPath(await requestPath())))
    }

    const userRole = profile?.role ?? fallback.userRole
    return {
      displayName: profile?.full_name ?? profile?.email ?? fallback.displayName,
      userRole,
      courseCodes: await loadCourseCodes(userRole),
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('[loadShellUser] read failed:', error instanceof Error ? error.message : error)
    return fallback
  }
}

async function requestPath(): Promise<string> {
  return (await headers()).get(REQUEST_PATH_HEADER) ?? ''
}

/** Asks the database only for a student with something missing. A failed call opens the app. */
async function needsIdentityStep(profile: CallerProfile): Promise<boolean> {
  if (profile.role !== 'student') return false
  if (profile.date_of_birth_confirmed_at && profile.full_name?.trim()) return false
  try {
    if (isLiveSessionPath(await requestPath())) return false
    return (await readIdentityStep()) === 'step'
  } catch (error) {
    unstable_rethrow(error)
    console.error(
      '[loadShellUser] identity step failed:',
      error instanceof Error ? error.message : error,
    )
    return false
  }
}

/** Students only; null (show everything) for staff and on a read error. RLS still gates access. */
async function loadCourseCodes(userRole: string): Promise<string[] | null> {
  if (userRole !== 'student') return null
  try {
    return (await getMyCourses()).map((c) => c.code)
  } catch (error) {
    unstable_rethrow(error)
    console.error(
      '[loadShellUser] enrolments read failed:',
      error instanceof Error ? error.message : error,
    )
    return null
  }
}
