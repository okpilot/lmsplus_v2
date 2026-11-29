import { redirect } from 'next/navigation'
import { redirectInstructorToInvigilation } from '@/lib/auth/instructor-landing'

/**
 * `/app` has no UI of its own: instructors go to `/app/invigilation`, everyone else to the
 * dashboard (#1170). Routing only, not a gate: `proxy.ts` bounces unauthenticated traffic.
 */
export default async function AppIndexPage() {
  await redirectInstructorToInvigilation()
  redirect('/app/dashboard')
}
