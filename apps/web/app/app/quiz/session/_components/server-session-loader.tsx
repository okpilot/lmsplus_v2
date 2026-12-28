'use client'

import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useOnlineRetry } from '@/app/_hooks/use-online-retry'
import type { SessionQuestion } from '@/app/app/_types/session'
import type { ConfirmTimeOver } from '@/app/app/quiz/session-types'
import type { AnswerFeedback } from '@/app/app/quiz/types'
import type { SessionEntry } from '@/lib/queries/load-quiz-session-state'
import { useServerSessionBootstrap } from '../_hooks/use-server-session-bootstrap'
import { useSessionStatusPoll } from '../_hooks/use-session-status-poll'
import type { SessionRunnerData } from '../_loaders/load-session-entry'
import { restrictDraftToQuestions } from '../_utils/restrict-draft-to-questions'
import { toRunnerMode } from '../_utils/session-runner-mode'
import { QuizSession } from './quiz-session'
import { SessionLoadError } from './session-load-error'

const INVIGILATOR_HINT = 'If the exam does not open, contact your invigilator.'
const OFFLINE_MESSAGE = 'Failed to load questions. Check your connection and try again.'

function LoadError({ message, entry }: Readonly<{ message: string; entry: SessionEntry }>) {
  const router = useRouter()
  const { retry, pending, offline } = useOnlineRetry(() => router.refresh())
  return (
    <SessionLoadError
      message={offline ? OFFLINE_MESSAGE : message}
      hint={entry.mode === 'internal_exam' ? INVIGILATOR_HINT : undefined}
      pending={pending}
      onRetry={retry}
    />
  )
}

type LoadedData = Extract<SessionRunnerData, { questions: SessionQuestion[] }>

/** Mounts the runner for a session loaded by id, seeded with what the server holds. */
export function ServerSessionLoader({
  userId,
  entry,
  runner,
}: Readonly<{ userId: string; entry: SessionEntry; runner: SessionRunnerData }>) {
  // An RSC refresh re-runs the question read (re-shuffling ordering items, or failing): the first
  // successful load sticks; a failed load is replaced by every newer render.
  const [held, setHeld] = useState(runner)
  if ('error' in held && runner !== held) setHeld(runner)
  if ('error' in held) return <LoadError message={held.error} entry={entry} />
  return <ClaimedSession userId={userId} entry={entry} runner={held} />
}

function ClaimedSession({
  userId,
  entry,
  runner,
}: Readonly<{ userId: string; entry: SessionEntry; runner: LoadedData }>) {
  const { claimError } = useServerSessionBootstrap({ userId, sessionId: entry.sessionId })
  const { extraSeconds, confirmTimeOver } = useSessionStatusPoll({
    userId,
    sessionId: entry.sessionId,
    enabled: entry.mode === 'internal_exam',
    initialExtraSeconds: entry.extraSeconds ?? 0,
    startedAt: entry.startedAt,
    timeLimitSeconds: entry.timeLimitSeconds,
  })

  return (
    <RestoredRunner
      userId={userId}
      entry={entry}
      questions={runner.questions}
      flaggedIds={runner.flaggedIds}
      feedback={runner.feedback}
      claimError={claimError}
      extraSeconds={extraSeconds}
      confirmTimeOver={confirmTimeOver}
    />
  )
}

type RunnerProps = {
  userId: string
  entry: SessionEntry
  questions: SessionQuestion[]
  flaggedIds: string[]
  feedback: Record<string, AnswerFeedback>
  claimError: string | null
  extraSeconds: number
  confirmTimeOver?: ConfirmTimeOver
}

/** The runner seeded with the server's answers, restricted to the questions actually served. */
function RestoredRunner({
  userId,
  entry,
  questions,
  flaggedIds,
  feedback,
  claimError,
  extraSeconds,
  confirmTimeOver,
}: Readonly<RunnerProps>) {
  const { seed } = entry
  const restored = restrictDraftToQuestions(
    {
      draftAnswers: seed.answers,
      draftFeedback: feedback,
      draftCurrentIndex: seed.currentIndex,
    },
    questions,
  )

  return (
    <QuizSession
      userId={userId}
      sessionId={entry.sessionId}
      questions={questions}
      initialFlaggedIds={flaggedIds}
      initialAnswers={restored.answers}
      initialFeedback={restored.feedback}
      initialIndex={restored.index}
      initialPinnedIds={seed.pinnedQuestionIds}
      {...toRunnerMode(entry.mode)}
      timeLimitSeconds={entry.timeLimitSeconds}
      extraSeconds={extraSeconds}
      confirmTimeOver={confirmTimeOver}
      passMark={entry.passMark}
      startedAt={entry.startedAt}
      subjectName={entry.subjectName}
      subjectCode={entry.subjectCode}
      initialSaveError={claimError}
    />
  )
}
