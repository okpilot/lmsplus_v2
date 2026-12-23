import { TriangleAlert } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { admitContext } from '../_utils/admit'
import type { SittingView } from '../[sittingId]/load-sitting-view'
import { IncidentLog } from './incident-log'
import { LiveRefresh } from './live-refresh'
import { LiveUpdateNotice } from './live-update-notice'
import { RosterTable } from './roster-table'
import { SittingCounts } from './sitting-counts'
import { SittingPageHeader } from './sitting-page-header'

function BirthDatesProblem() {
  return (
    <Alert tone="caution" size="compact" role="alert">
      <TriangleAlert aria-hidden="true" />
      <AlertDescription>
        The dates of birth did not load. Reload the page to check an identity.
      </AlertDescription>
    </Alert>
  )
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
      {view.roster && view.birthDates === null && <BirthDatesProblem />}
      {view.roster && (
        <RosterTable
          rows={view.roster.rows}
          totalCount={view.roster.totalCount}
          admit={admitContext(view)}
          birthDates={view.birthDates}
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
