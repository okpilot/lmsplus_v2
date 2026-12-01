import { admitContext } from '../_utils/admit'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import { IncidentLog } from './incident-log'
import { LiveRefresh } from './live-refresh'
import { LiveUpdateNotice } from './live-update-notice'
import { RosterTable } from './roster-table'
import { SittingCounts } from './sitting-counts'
import { SittingPageHeader } from './sitting-page-header'

export function SittingBody({ view }: Readonly<{ view: SittingView }>) {
  const s = view.sitting
  return (
    <>
      <SittingPageHeader view={view} />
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
      {view.roster && (
        <RosterTable
          rows={view.roster.rows}
          totalCount={view.roster.totalCount}
          admit={admitContext(view)}
          viewer={view.viewer ?? null}
          sittingId={view.sitting?.id ?? ''}
        />
      )}
      {s && (
        <IncidentLog
          incidents={view.incidents ?? null}
          viewer={view.degraded ? null : (view.viewer ?? null)}
          sittingId={s.id}
          status={s.status}
        />
      )}
    </>
  )
}
