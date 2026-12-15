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
import { SignOutButton } from '../_components/sign-out-button'

export default async function ExamRunningPage() {
  await requireAuthUser()
  const supabase = await createServerSupabaseClient()
  const { data, error } = await supabase.rpc('get_live_internal_exam')
  if (error) throw new Error(`Failed to check the live exam: ${error.message}`)
  const sessionId = Array.isArray(data) ? data[0]?.session_id : undefined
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
