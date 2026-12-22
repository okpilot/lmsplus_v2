import { createServerSupabaseClient } from '@repo/db/server'
import { redirect } from 'next/navigation'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import { getLiveInternalExamState } from '@/lib/queries/live-internal-exam'
import { ExamRunningContent } from './_components/exam-running-content'

export default async function ExamRunningPage() {
  const user = await requireAuthUser()
  const supabase = await createServerSupabaseClient()
  const state = await getLiveInternalExamState(supabase, AbortSignal.timeout(10_000), user.id)
  if (!state) redirect('/app/dashboard')
  return <ExamRunningContent sessionId={state.sessionId} overdue={state.overdue} />
}
