import Link from 'next/link'
import { statusLabel } from '@/app/app/admin/internal-exams/sittings/_components/sitting-labels'
import { formatTitleDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { PageHeader } from '@/components/ui/heading'
import { requireStaff } from '@/lib/auth/require-staff'
import { sittingModeLabel } from '@/lib/utils/sitting-mode-label'
import { SittingCounts } from '../_components/sitting-counts'
import { getSitting } from '../queries'
import { parseSittingId } from './parse-sitting-id'

type PageProps = { params: Promise<{ sittingId: string }> }

export default async function SittingPage({ params }: Readonly<PageProps>) {
  await requireStaff()
  const s = await getSitting(parseSittingId((await params).sittingId))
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
