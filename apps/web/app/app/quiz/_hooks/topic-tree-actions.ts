import * as Sentry from '@sentry/nextjs'
import type { RefObject } from 'react'
import { z } from 'zod'
import type { TopicWithSubtopics } from '@/lib/queries/quiz-query-types'
import {
  collectSubtopicIds,
  computeSelectAll,
  computeToggleSubtopic,
  computeToggleTopic,
} from './topic-tree-helpers'

const TopicsResponseSchema = z.object({
  topics: z.array(
    z.object({
      id: z.string(),
      code: z.string(),
      name: z.string(),
      questionCount: z.number(),
      subtopics: z.array(
        z.object({
          id: z.string(),
          code: z.string(),
          name: z.string(),
          questionCount: z.number(),
        }),
      ),
    }),
  ),
})

const ServerErrorSchema = z.object({ error: z.literal('server_error') })

/** Session-recovery state of one mounted tree: a 401 or 403 reloads the page at most once. */
export type TopicsRecovery = { reloaded: boolean }

type Fetched = { kind: 'ok'; topics: TopicWithSubtopics[] } | { kind: 'status'; status: number }

async function isRouteServerError(res: Response): Promise<boolean> {
  try {
    return ServerErrorSchema.safeParse(await res.json()).success
  } catch {
    return false
  }
}

async function fetchTopics(subjectId: string): Promise<Fetched> {
  const res = await fetch(`/api/quiz/topics?subjectId=${encodeURIComponent(subjectId)}`, {
    cache: 'no-store',
  })
  if (res.status === 401 || res.status === 403) return { kind: 'status', status: res.status }
  if (res.status === 500 && (await isRouteServerError(res))) return { kind: 'status', status: 500 }
  if (res.status !== 200) throw new Error(`topics route answered ${res.status}`)
  const parsed = TopicsResponseSchema.safeParse(await res.json())
  if (!parsed.success) throw new Error('topics route answered 200 with an unexpected body')
  return { kind: 'ok', topics: parsed.data.topics }
}

/** Reloads the page once per mount on a 401 or 403. Returns true when it reloaded (the load stays pending until the page is replaced). */
function recoverSession(result: Fetched, recovery: TopicsRecovery): boolean {
  if (result.kind === 'ok' || recovery.reloaded) return false
  if (result.status !== 401 && result.status !== 403) return false
  recovery.reloaded = true
  window.location.reload()
  return true
}

type TopicTreeActionDeps = {
  topics: TopicWithSubtopics[]
  checkedTopics: Set<string>
  checkedSubtopics: Set<string>
  allSelected: boolean
  setTopics: (t: TopicWithSubtopics[]) => void
  setCheckedTopics: (s: Set<string>) => void
  setCheckedSubtopics: (s: Set<string>) => void
  setLoading: (v: boolean) => void
  setTopicsFailed: (v: boolean) => void
  generation: RefObject<number>
  recovery?: TopicsRecovery
  startTransition: (callback: () => Promise<void> | void) => void
}

type SettleDeps = Pick<
  TopicTreeActionDeps,
  | 'setTopics'
  | 'setCheckedTopics'
  | 'setCheckedSubtopics'
  | 'setLoading'
  | 'setTopicsFailed'
  | 'generation'
  | 'recovery'
>

/** Fetches a subject's topics and applies the outcome unless a newer load or reset superseded it. Post-await updates are deliberately not nested in `startTransition` (a pending async transition holds back later transition updates). */
async function settleLoad(subjectId: string, gen: number, deps: SettleDeps) {
  const recovery = deps.recovery ?? { reloaded: false }
  let result: TopicWithSubtopics[] | null
  try {
    const fetched = await fetchTopics(subjectId)
    if (gen !== deps.generation.current) return
    if (recoverSession(fetched, recovery)) return
    result = fetched.kind === 'ok' ? fetched.topics : null
  } catch (error) {
    if (gen !== deps.generation.current) return
    console.error('[loadTopics] topics fetch rejected:', error)
    Sentry.captureException(error)
    result = null
  }
  if (gen !== deps.generation.current) return
  deps.setLoading(false)
  if (result === null) {
    deps.setTopicsFailed(true)
    deps.setTopics([])
    deps.setCheckedTopics(new Set())
    deps.setCheckedSubtopics(new Set())
    return
  }
  deps.setTopicsFailed(false)
  deps.setTopics(result)
  deps.setCheckedTopics(new Set(result.map((t) => t.id)))
  deps.setCheckedSubtopics(new Set(collectSubtopicIds(result)))
}

/** Runs the load inside the transition and hands back its promise (React runs the callback synchronously). */
function runLoad(subjectId: string, gen: number, deps: TopicTreeActionDeps) {
  let settled: Promise<void> | undefined
  deps.startTransition(() => {
    settled = settleLoad(subjectId, gen, deps)
    return settled
  })
  return settled
}

/** Check/uncheck actions over the loaded tree. */
function createSelectionActions(deps: TopicTreeActionDeps) {
  const {
    topics,
    checkedTopics,
    checkedSubtopics,
    allSelected,
    setCheckedTopics,
    setCheckedSubtopics,
  } = deps

  function applySelection(result: { topics: Set<string>; subtopics: Set<string> }) {
    setCheckedTopics(result.topics)
    setCheckedSubtopics(result.subtopics)
  }

  return {
    toggleTopic: (topicId: string) =>
      applySelection(computeToggleTopic(topicId, topics, checkedTopics, checkedSubtopics)),
    toggleSubtopic: (subtopicId: string, topicId: string) =>
      applySelection(
        computeToggleSubtopic(subtopicId, topicId, topics, checkedTopics, checkedSubtopics),
      ),
    selectAll: () => applySelection(computeSelectAll(allSelected, topics)),
  }
}

/**
 * Builds the imperative topic-tree action functions (load/toggle/select/reset).
 * Extracted from useTopicTree.
 */
export function createTopicTreeActions(deps: TopicTreeActionDeps) {
  const {
    setTopics,
    setCheckedTopics,
    setCheckedSubtopics,
    setLoading,
    setTopicsFailed,
    generation,
  } = deps
  function applyLoadedTopics(result: TopicWithSubtopics[]) {
    setTopics(result)
    setCheckedTopics(new Set(result.map((t) => t.id)))
    setCheckedSubtopics(new Set(collectSubtopicIds(result)))
  }

  /** Shows an already-fetched tree synchronously, cancelling any load still in flight. */
  function applyTopics(result: TopicWithSubtopics[]) {
    generation.current++
    setLoading(false)
    setTopicsFailed(false)
    applyLoadedTopics(result)
  }

  function loadTopics(subjectId: string) {
    generation.current++
    const gen = generation.current
    setLoading(true)
    setTopicsFailed(false)
    return runLoad(subjectId, gen, deps)
  }

  /** Reloads the subject's topics after a failed read; the failure alert stays mounted (pending) until the load settles. */
  function retry(subjectId: string) {
    generation.current++
    const gen = generation.current
    setLoading(true)
    return runLoad(subjectId, gen, deps)
  }

  function reset() {
    generation.current++
    setLoading(false)
    setTopicsFailed(false)
    setTopics([])
    setCheckedTopics(new Set())
    setCheckedSubtopics(new Set())
  }

  return { loadTopics, retry, applyTopics, ...createSelectionActions(deps), reset }
}
