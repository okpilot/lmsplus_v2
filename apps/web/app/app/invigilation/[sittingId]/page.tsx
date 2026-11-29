import Link from 'next/link'
import { formatTitleDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { PageHeader } from '@/components/ui/heading'
import { requireStaff } from '@/lib/auth/require-staff'
import { LiveRefresh } from '../_components/live-refresh'
import { RosterTable } from '../_components/roster-table'
import { SittingCounts } from '../_components/sitting-counts'
import { backHref } from '../list-query'
import { getRoster, getSitting } from '../queries'
import { parseSittingId } from './parse-sitting-id'
import { shouldPoll } from './should-poll'
import { permittedMaterialsText, sittingDescription } from './sitting-header'

type PageProps = {
  params: Promise<{ sittingId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function SittingPage({ params, searchParams }: Readonly<PageProps>) {
  await requireStaff()
  const sittingId = parseSittingId((await params).sittingId)
  const [s, roster] = await Promise.all([getSitting(sittingId), getRoster(sittingId)])
  const materials = permittedMaterialsText(s)
  return (
    <main className="space-y-section">
      <nav className="text-caption text-muted-foreground">
        <Link href={backHref(await searchParams)} className="hover:text-foreground hover:underline">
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
      <LiveRefresh enabled={shouldPoll(s, Date.now())} />
      <RosterTable rows={roster.rows} totalCount={roster.totalCount} />
    </main>
  )
}
