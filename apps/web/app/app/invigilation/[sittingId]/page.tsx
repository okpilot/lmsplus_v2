import Link from 'next/link'
import { formatTitleDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { PageHeader } from '@/components/ui/heading'
import { requireStaff } from '@/lib/auth/require-staff'
import { SittingCounts } from '../_components/sitting-counts'
import { getSitting } from '../queries'
import { parseSittingId } from './parse-sitting-id'
import { permittedMaterialsText, sittingDescription } from './sitting-header'

type PageProps = { params: Promise<{ sittingId: string }> }

export default async function SittingPage({ params }: Readonly<PageProps>) {
  await requireStaff()
  const s = await getSitting(parseSittingId((await params).sittingId))
  const materials = permittedMaterialsText(s)
  return (
    <main className="space-y-section">
      <nav className="text-caption text-muted-foreground">
        <Link href="/app/invigilation" className="hover:text-foreground hover:underline">
          Exam invigilation
        </Link>
        <span className="mx-1.5">/</span>
        <span className="text-foreground">Sitting</span>
      </nav>
      <PageHeader title={formatTitleDate(s.scheduledAt)} description={sittingDescription(s)} />
      {materials ? <p className="text-body text-muted-foreground">{materials}</p> : null}
      <SittingCounts
        candidates={s.candidates}
        unstartedCodes={s.unstartedCodes}
        running={s.running}
        finished={s.finished}
      />
    </main>
  )
}
