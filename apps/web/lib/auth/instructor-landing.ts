import { redirect } from 'next/navigation'
import { getCallerProfile } from '@/lib/auth/get-caller-profile'
import { requireAuthUser } from '@/lib/auth/require-auth-user'

/** Instructors land on the invigilation page; other roles fall through. Routing only, not a gate. */
export async function redirectInstructorToInvigilation(): Promise<void> {
  const user = await requireAuthUser()
  const { data: profile } = await getCallerProfile(user.id)
  if (profile?.role === 'instructor') redirect('/app/invigilation')
}
