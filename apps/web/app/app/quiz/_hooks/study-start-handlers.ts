import type { useRouter } from 'next/navigation'
import { endDiscovery } from '../actions/end-discovery'
import { type StartStudyResult, startStudy } from '../actions/study'
import { setDiscoveryPrefetch } from '../session/_utils/discovery-prefetch'
import { sessionHandoffKey } from '../session/_utils/quiz-session-handoff'
import type { UseStudyStartOpts } from '../session-types'
import { buildDiscoveryHandoff, type DiscoveryHandoff } from './build-discovery-handoff'
import { failStart } from './start-handler-shared'
import { toSessionQuestion } from './study-to-session-question'

type AppRouterInstance = ReturnType<typeof useRouter>

export type StudyStartDeps = UseStudyStartOpts & {
  router: AppRouterInstance
  loading: boolean
  setLoading: (v: boolean) => void
  setError: (e: string | null) => void
  inFlight: React.RefObject<boolean>
}

function buildStartStudyPayload(deps: StudyStartDeps) {
  const topicIds = deps.topicTree.getSelectedTopicIds()
  const subtopicIds = deps.topicTree.getSelectedSubtopicIds()
  return {
    subjectId: deps.subjectId,
    topicIds: topicIds.length > 0 ? topicIds : undefined,
    subtopicIds: subtopicIds.length > 0 ? subtopicIds : undefined,
    count: Math.min(deps.count, deps.maxQuestions || 1),
    filters: deps.filters,
    calcMode: deps.calcMode,
    imageMode: deps.imageMode,
  }
}

/** Returns null when the browser refuses the storage (private mode, quota). */
function writeDiscoveryHandoff(
  deps: StudyStartDeps,
  questions: Parameters<typeof buildDiscoveryHandoff>[0],
): DiscoveryHandoff | null {
  const subject = deps.subjects.find((s) => s.id === deps.subjectId)
  try {
    const handoff = buildDiscoveryHandoff(questions, {
      userId: deps.userId,
      subjectName: subject?.name,
      subjectCode: subject?.short,
    })
    sessionStorage.setItem(sessionHandoffKey(deps.userId), JSON.stringify(handoff))
    return handoff
  } catch (err) {
    console.warn('[use-study-start] sessionStorage handoff failed:', err)
    return null
  }
}

/**
 * Ends only the discovery row of this request: a clear of all rows could end a newer row that
 * another tab created. Best effort, because the next start ends an old discovery row itself.
 */
async function endOrphanDiscovery(sessionId: string | undefined): Promise<void> {
  if (!sessionId) {
    console.error('[use-study-start] orphan cleanup skipped: no sessionId in startStudy result')
    return
  }
  try {
    const cleanup = await endDiscovery({ sessionId })
    if (!cleanup.success) {
      console.error('[use-study-start] orphan cleanup failed for session', sessionId, cleanup.error)
    }
  } catch (cleanupErr) {
    console.error('[use-study-start] orphan cleanup threw for session', sessionId, cleanupErr)
  }
}

function publishDiscoveryPrefetch(
  deps: StudyStartDeps,
  handoff: DiscoveryHandoff,
  result: Extract<StartStudyResult, { success: true }>,
) {
  setDiscoveryPrefetch({
    userId: deps.userId,
    sessionId: handoff.sessionId,
    questions: result.questions.map((q) => toSessionQuestion(q)),
    flaggedIds: result.flaggedIds,
  })
}

export function buildStudyStartHandler(deps: StudyStartDeps) {
  return async function handleStart() {
    if (deps.inFlight.current || deps.loading || !deps.subjectId) return
    // Locked before the first await, so a second call in the same tick stops above.
    deps.inFlight.current = true
    deps.setLoading(true)
    deps.setError(null)
    try {
      const result = await startStudy(buildStartStudyPayload(deps))
      if (!result.success) return failStart(deps, result.error)
      if (result.questions.length === 0) {
        return failStart(deps, 'No questions match these filters.')
      }
      const handoff = writeDiscoveryHandoff(deps, result.questions)
      if (!handoff) {
        await endOrphanDiscovery(result.sessionId)
        return failStart(deps, 'Unable to start discovery right now. Please try again.')
      }
      publishDiscoveryPrefetch(deps, handoff, result)
      // Terminal success: the lock stays engaged while router.push unmounts the form.
      deps.router.push('/app/quiz/session')
    } catch {
      failStart(deps, 'Something went wrong. Please try again.')
    }
  }
}
