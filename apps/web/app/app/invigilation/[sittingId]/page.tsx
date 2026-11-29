import Link from 'next/link'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { statusLabel } from '@/app/app/admin/internal-exams/sittings/_components/sitting-labels'
import { formatTitleDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { PageHeader } from '@/components/ui/heading'
import { requireStaff } from '@/lib/auth/require-staff'
import { sittingModeLabel } from '@/lib/utils/sitting-mode-label'
import { SittingCounts } from '../_components/sitting-counts'
import { getSitting } from '../queries'

type PageProps = { params: Promise<{ sittingId: string }> }

export default async function SittingPage({ params }: Readonly<PageProps>) {
  await requireStaff()
  const parsed = z.uuid().safeParse((await params).sittingId)
  if (!parsed.success) notFound()
  const s = await getSitting(parsed.data)
  return (
    <main className="space-y-section">
      <nav className="text-caption text-muted-foreground">
        <Link href="/app/invigilation" className="hover:text-foreground hover:underline">
          Exam invigilation
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">Sitting</span>
      </nav>
      <PageHeader
        title={formatTitleDate(s.scheduledAt)}
        description={`${statusLabel(s.status)} · ${sittingModeLabel(s.mode)} · Invigilator ${s.invigilatorName}`}
      />
      {s.permittedMaterials ? (
        <p className="text-body text-muted-foreground">
          Permitted materials: {s.permittedMaterials}
        </p>
      ) : null}
      <SittingCounts
        candidates={s.candidates}
        unstartedCodes={s.unstartedCodes}
        running={s.running}
        finished={s.finished}
      />
    </main>
  )
}
