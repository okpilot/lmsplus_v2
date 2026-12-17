import { createServerSupabaseClient } from '@repo/db/server'
import { ClipboardList } from 'lucide-react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { buttonVariants } from '@/components/ui/button-variants'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { requireAuthUser } from '@/lib/auth/require-auth-user'
import { getLiveInternalExamId } from '@/lib/queries/live-internal-exam'
import { isSessionOverdue } from '@/lib/session-deadline'
import { SignOutButton } from '../_components/sign-out-button'
import { SettleForm } from './_components/settle-form'

type SupabaseClient = Awaited<ReturnType<typeof createServerSupabaseClient>>

/** True when the live attempt is past its deadline. A missing row, limit or start is not overdue. */
async function isAttemptOverdue(
  supabase: SupabaseClient,
  sessionId: string,
  signal: AbortSignal,
): Promise<boolean> {
  const { data, error } = await supabase
    .from('quiz_sessions')
    .select('started_at, time_limit_seconds, extra_seconds')
    .eq('id', sessionId)
    .abortSignal(signal)
    .maybeSingle()
  if (error) {
    console.error('[ExamRunningPage] Session read failed:', error.message)
    return false
  }
  if (!data || typeof data.started_at !== 'string' || typeof data.time_limit_seconds !== 'number') {
    return false
  }
  return isSessionOverdue(data.started_at, data.time_limit_seconds, data.extra_seconds ?? 0)
}

export default async function ExamRunningPage() {
  await requireAuthUser()
  const supabase = await createServerSupabaseClient()
  const sessionId = await getLiveInternalExamId(supabase, AbortSignal.timeout(10_000))
  if (!sessionId) redirect('/app/dashboard')
  const overdue = await isAttemptOverdue(supabase, sessionId, AbortSignal.timeout(10_000))

  return (
    <main className="grid min-h-screen place-items-center px-gutter py-section">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClipboardList aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle as="h1">
            {overdue ? 'Your exam time is over.' : 'You have an exam running.'}
          </EmptyTitle>
          {overdue ? null : (
            <EmptyDescription>
              If the exam does not open, contact your invigilator.
            </EmptyDescription>
          )}
        </EmptyHeader>
        <EmptyContent>
          {overdue ? (
            <SettleForm sessionId={sessionId} />
          ) : (
            <Link href={`/app/quiz/session/${sessionId}`} className={buttonVariants()}>
              Return to exam
            </Link>
          )}
          <SignOutButton />
        </EmptyContent>
      </Empty>
    </main>
  )
}
