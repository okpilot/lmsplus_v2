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
import { SignOutButton } from '../_components/sign-out-button'

export default async function ExamRunningPage() {
  await requireAuthUser()
  const supabase = await createServerSupabaseClient()
  const sessionId = await getLiveInternalExamId(supabase, AbortSignal.timeout(10_000))
  if (!sessionId) redirect('/app/dashboard')

  return (
    <main className="grid min-h-screen place-items-center px-gutter py-section">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <ClipboardList aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle as="h1">You have an exam running.</EmptyTitle>
          <EmptyDescription>If the exam does not open, contact your invigilator.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Link href={`/app/quiz/session/${sessionId}`} className={buttonVariants()}>
            Return to exam
          </Link>
          <SignOutButton />
        </EmptyContent>
      </Empty>
    </main>
  )
}
