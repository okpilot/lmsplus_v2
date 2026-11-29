import type { AdmitContext } from '../_utils/admit'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import { LiveRefresh } from './live-refresh'
import { LiveUpdateNotice } from './live-update-notice'
import { RosterTable } from './roster-table'
import { SittingCounts } from './sitting-counts'
import { SittingPageHeader } from './sitting-page-header'

function admitContext(view: SittingView): AdmitContext | null {
  if (view.degraded || !view.sitting) return null
  return { sittingId: view.sitting.id, status: view.sitting.status, mode: view.sitting.mode }
}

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
        />
      )}
    </>
  )
}
