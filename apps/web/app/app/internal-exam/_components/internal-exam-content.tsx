import { Alert, AlertDescription } from '@/components/ui/alert'
import { withTimeout } from '@/lib/utils/with-timeout'
import { getActiveInternalExamSession } from '../actions/get-active-internal-exam-session'
import { listAvailableInternalExams, listMyInternalExamHistory } from '../queries'
import { InternalExamTabs } from './internal-exam-tabs'
import { RecoveryBanner } from './recovery-banner'

// A query that hangs must not show the skeleton for ever: after this time the fallback counts as a
// failed load, and the error banner renders.
export const INTERNAL_EXAM_LOAD_TIMEOUT_MS = 10_000

export async function InternalExamContent() {
  const [availableResult, historyResult, activeResult] = await Promise.all([
    withTimeout(listAvailableInternalExams(), INTERNAL_EXAM_LOAD_TIMEOUT_MS, {
      success: false,
      data: [],
    }),
    withTimeout(listMyInternalExamHistory(), INTERNAL_EXAM_LOAD_TIMEOUT_MS, {
      success: false,
      data: [],
    }),
    withTimeout(getActiveInternalExamSession(), INTERNAL_EXAM_LOAD_TIMEOUT_MS, {
      success: false as const,
      error: 'timed out',
    }),
  ])

  const activeSessions = activeResult.success ? activeResult.sessions : []
  // A failed active-session fetch also degrades silently (no recovery banner shown),
  // so surface it in the error banner too — otherwise a mid-exam recovery failure
  // would leave the student with no signal at all.
  const loadFailed = !availableResult.success || !historyResult.success || !activeResult.success

  return (
    <div className="space-y-stack">
      {loadFailed && (
        <Alert role="alert" tone="danger">
          <AlertDescription>
            We couldn&apos;t load your internal exams right now. Please refresh — if the issue
            persists, contact support.
          </AlertDescription>
        </Alert>
      )}
      {activeSessions.map((session) => (
        <RecoveryBanner key={session.sessionId} session={session} />
      ))}
      <InternalExamTabs available={availableResult.data} history={historyResult.data} />
    </div>
  )
}
