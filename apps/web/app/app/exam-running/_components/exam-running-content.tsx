import { ClipboardList } from 'lucide-react'
import Link from 'next/link'
import { buttonVariants } from '@/components/ui/button-variants'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { SignOutButton } from '../../_components/sign-out-button'
import { SettleForm } from './settle-form'

export function ExamRunningContent({
  sessionId,
  overdue,
}: Readonly<{ sessionId: string; overdue: boolean }>) {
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
