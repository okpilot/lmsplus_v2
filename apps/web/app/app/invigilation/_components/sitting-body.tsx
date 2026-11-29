import { formatTitleDate } from '@/app/app/admin/internal-exams/sittings/_utils/format-dates'
import { PageHeader } from '@/components/ui/heading'
import { hasSittingActions } from '../_utils/has-sitting-actions'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import { sittingDescription } from '../[sittingId]/sitting-header'
import { LiveRefresh } from './live-refresh'
import { LiveUpdateNotice } from './live-update-notice'
import { RosterTable } from './roster-table'
import { SittingActions } from './sitting-actions'
import { SittingCounts } from './sitting-counts'

export function SittingBody({ view }: Readonly<{ view: SittingView }>) {
  const s = view.sitting
  return (
    <>
      <PageHeader
        className="sm:max-lg:flex-col"
        title={s ? formatTitleDate(s.scheduledAt) : 'Sitting'}
        description={s ? sittingDescription(s) : undefined}
        actions={
          !view.degraded &&
          hasSittingActions(view.sitting.status) && (
            <SittingActions
              sittingId={view.sitting.id}
              status={view.sitting.status}
              notDue={view.sitting.notDue}
              running={view.sitting.running}
              unstartedCodes={view.sitting.unstartedCodes}
            />
          )
        }
      />
      {s && (
        <SittingCounts
          candidates={s.candidates}
          unstartedCodes={s.unstartedCodes}
          running={s.running}
          finished={s.finished}
        />
      )}
      {view.degraded && <LiveUpdateNotice />}
      <LiveRefresh enabled={view.poll} />
      {view.roster && <RosterTable rows={view.roster.rows} totalCount={view.roster.totalCount} />}
    </>
  )
}
