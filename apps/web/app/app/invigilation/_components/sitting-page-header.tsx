import Link from 'next/link'
import { formatTitleDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { SITTING_BASE } from '@/app/app/admin/internal-exams/sittings/types'
import { PageHeader } from '@/components/ui/heading'
import { hasSittingActions } from '../_utils/has-sitting-actions'
import { canLogIncident, canManageSitting } from '../_utils/notes'
import { startCounts } from '../_utils/start-counts'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import { sittingDescription } from '../[sittingId]/sitting-header'
import { LogIncidentButton } from './log-incident-button'
import { SittingActions } from './sitting-actions'

function headerActions(view: SittingView) {
  const manageLink = (className: string) =>
    canManageSitting(view.viewer) && view.sitting ? (
      <Link href={`${SITTING_BASE}/${view.sitting.id}`} className={className}>
        Manage in sitting admin
      </Link>
    ) : null
  const plain = 'text-body underline underline-offset-4'
  if (view.degraded) return manageLink(plain)
  const s = view.sitting
  const log = canLogIncident(s.status)
  const actions = hasSittingActions(s.status)
  const counts = startCounts(view.roster.rows)
  if (!log && !actions) return manageLink(plain)
  return (
    <div className="flex flex-wrap items-start gap-2">
      {manageLink(`flex h-(--control-h) items-center max-sm:w-full ${plain}`)}
      {log && <LogIncidentButton sittingId={s.id} />}
      {actions && (
        <SittingActions
          sittingId={s.id}
          status={s.status}
          notDue={s.notDue}
          running={Math.max(s.running, counts.running)}
          started={counts.started}
          notStarted={counts.notStarted}
          unstartedCodes={s.unstartedCodes}
        />
      )}
    </div>
  )
}

export function SittingPageHeader({ view }: Readonly<{ view: SittingView }>) {
  const s = view.sitting
  return (
    <PageHeader
      className="sm:max-lg:flex-col"
      title={s ? formatTitleDate(s.scheduledAt) : 'Sitting'}
      description={s ? sittingDescription(s) : undefined}
      actions={headerActions(view)}
    />
  )
}
