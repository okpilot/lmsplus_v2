import * as Sentry from '@sentry/nextjs'
import { unstable_rethrow } from 'next/navigation'
import { getMockExamSubjects } from '@/lib/queries/exam-subjects'
import { loadQuizSetupPreload } from '@/lib/queries/quiz-setup-preload'
import { getSubjectsWithCounts } from '@/lib/queries/quiz-subject-queries'
import { QuizConfigForm } from './quiz-config-form'

export async function SubjectsSection({ userId }: Readonly<{ userId: string }>) {
  const [subjects, examSubjects] = await Promise.all([
    getSubjectsWithCounts().catch((error: unknown) => {
      unstable_rethrow(error)
      console.error('[SubjectsSection] subject list or question counts read failed:', error)
      Sentry.captureException(error)
      return null
    }),
    getMockExamSubjects().catch((error: unknown) => {
      unstable_rethrow(error)
      console.error('[SubjectsSection] exam subjects read failed:', error)
      Sentry.captureException(error)
      return []
    }),
  ])
  // Unawaited on purpose: the form renders on the subjects alone and the preload streams in.
  const preload = loadQuizSetupPreload()
  return (
    <QuizConfigForm
      userId={userId}
      subjects={subjects ?? []}
      subjectsFailed={subjects === null}
      examSubjects={examSubjects}
      preload={preload}
    />
  )
}
